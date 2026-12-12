import base64
import binascii
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import (
    APIRouter,
    Depends,
    File,
    Header,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import and_, or_, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, joinedload, selectinload
from starlette.responses import FileResponse, Response

from app.api.deps import get_current_user, require_roles
from app.core.config import get_settings
from app.db.session import get_db
from app.models import (
    Category,
    PhotoReport,
    Request,
    RequestEvent,
    RequestStatus,
    Role,
    Tenant,
    User,
    utc_now,
)
from app.schemas.requests import (
    AssignRequest,
    RequestCreate,
    RequestDetailRead,
    RequestPage,
    RequestRead,
)
from app.services.requests import get_request

router = APIRouter(prefix="/requests")


def _encode_cursor(created_at: datetime, request_id: UUID) -> str:
    value = f"{created_at.isoformat()}|{request_id}".encode("utf-8")
    return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")


def _decode_cursor(cursor: str) -> tuple[datetime, UUID]:
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode("utf-8")
        created_at, request_id = raw.split("|", maxsplit=1)
        timestamp = datetime.fromisoformat(created_at)
        if timestamp.tzinfo is None:
            timestamp = timestamp.replace(tzinfo=timezone.utc)
        return timestamp, UUID(request_id)
    except (ValueError, UnicodeDecodeError, binascii.Error) as error:
        raise HTTPException(status_code=400, detail="Invalid request cursor") from error


def _request_query(user: User):
    statement = (
        select(Request)
        .options(
            joinedload(Request.tenant),
            joinedload(Request.category),
            selectinload(Request.photo_reports),
            selectinload(Request.events),
        )
        .where(Request.organization_id == user.organization_id)
    )
    if user.role == Role.TENANT:
        statement = statement.where(Request.tenant_id == user.tenant_id)
    elif user.role == Role.MASTER:
        statement = statement.where(
            or_(
                Request.status == RequestStatus.NEW,
                Request.assigned_to == user.id,
            )
        )
    return statement


@router.post("", response_model=RequestRead, status_code=status.HTTP_201_CREATED)
def create_request(
    payload: RequestCreate,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=16, max_length=128),
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.TENANT)),
) -> Request:
    if user.tenant_id is None or user.tenant_id != payload.tenant_id:
        raise HTTPException(status_code=403, detail="You can only create requests for your tenant")

    normalized_comment = payload.comment.strip() if payload.comment else None
    existing = db.scalar(
        select(Request).where(
            Request.created_by == user.id,
            or_(
                Request.client_request_id == payload.client_request_id,
                Request.idempotency_key == idempotency_key,
            ),
        )
    )
    if existing is not None:
        if (
            existing.tenant_id != payload.tenant_id
            or existing.category_id != payload.category_id
            or existing.comment != normalized_comment
            or existing.client_request_id != payload.client_request_id
            or existing.idempotency_key != idempotency_key
        ):
            raise HTTPException(status_code=409, detail="Idempotency key was already used")
        return get_request(db, existing.id, user)

    tenant = db.scalar(
        select(Tenant).where(
            Tenant.id == payload.tenant_id,
            Tenant.organization_id == user.organization_id,
            Tenant.is_active.is_(True),
        )
    )
    category = db.scalar(
        select(Category).where(
            Category.id == payload.category_id,
            Category.organization_id == user.organization_id,
            Category.is_active.is_(True),
        )
    )
    if tenant is None:
        raise HTTPException(status_code=422, detail="Tenant is unavailable")
    if category is None:
        raise HTTPException(status_code=422, detail="Category is unavailable")

    request = Request(
        organization_id=user.organization_id,
        tenant_id=tenant.id,
        category_id=category.id,
        floor_snapshot=tenant.floor,
        comment=normalized_comment,
        created_by=user.id,
        client_request_id=payload.client_request_id,
        idempotency_key=idempotency_key,
    )
    request.events.append(
        RequestEvent(
            event_type="request.created",
            actor_id=user.id,
            details={"status": RequestStatus.NEW.value},
        )
    )
    db.add(request)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        existing = db.scalar(
            select(Request).where(
                Request.created_by == user.id,
                or_(
                    Request.client_request_id == payload.client_request_id,
                    Request.idempotency_key == idempotency_key,
                ),
            )
        )
        if (
            existing is not None
            and existing.tenant_id == payload.tenant_id
            and existing.category_id == payload.category_id
            and existing.comment == normalized_comment
            and existing.client_request_id == payload.client_request_id
            and existing.idempotency_key == idempotency_key
        ):
            return get_request(db, existing.id, user)
        raise HTTPException(status_code=409, detail="Idempotency key was already used") from error
    return get_request(db, request.id, user)


@router.get("", response_model=RequestPage)
def list_requests(
    status_filter: list[RequestStatus] | None = Query(default=None, alias="status"),
    tenant_id: UUID | None = Query(default=None, alias="tenantId"),
    assigned_to: UUID | None = Query(default=None, alias="assignedTo"),
    created_after: datetime | None = Query(default=None, alias="createdAfter"),
    created_before: datetime | None = Query(default=None, alias="createdBefore"),
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> RequestPage:
    statement = _request_query(user)
    if status_filter:
        statement = statement.where(Request.status.in_(status_filter))
    if tenant_id is not None:
        statement = statement.where(Request.tenant_id == tenant_id)
    if assigned_to is not None:
        statement = statement.where(Request.assigned_to == assigned_to)
    if created_after is not None:
        statement = statement.where(Request.created_at >= created_after)
    if created_before is not None:
        statement = statement.where(Request.created_at <= created_before)
    if cursor:
        cursor_time, cursor_id = _decode_cursor(cursor)
        statement = statement.where(
            or_(
                Request.created_at < cursor_time,
                and_(Request.created_at == cursor_time, Request.id < cursor_id),
            )
        )

    statement = statement.order_by(Request.created_at.desc(), Request.id.desc()).limit(limit + 1)
    rows = list(db.execute(statement).unique().scalars())
    has_more = len(rows) > limit
    items = rows[:limit]
    next_cursor = _encode_cursor(items[-1].created_at, items[-1].id) if has_more else None
    return RequestPage(items=items, next_cursor=next_cursor)


@router.get("/{request_id}", response_model=RequestDetailRead)
def read_request(
    request_id: UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Request:
    return get_request(db, request_id, user)


@router.delete("/{request_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_request(
    request_id: UUID,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.TENANT)),
) -> Response:
    request = db.scalar(
        select(Request)
        .where(
            Request.id == request_id,
            Request.organization_id == user.organization_id,
            Request.tenant_id == user.tenant_id,
        )
        .with_for_update(of=Request)
    )
    if request is None:
        raise HTTPException(status_code=404, detail="Request not found")
    if request.status != RequestStatus.NEW or request.assigned_to is not None:
        raise HTTPException(
            status_code=409,
            detail="Only new, unassigned requests can be deleted",
        )
    db.delete(request)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{request_id}/assign", response_model=RequestRead)
def assign_request(
    request_id: UUID,
    payload: AssignRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.MASTER, Role.ADMIN)),
) -> Request:
    request = get_request(db, request_id, user, for_update=True)
    if payload.expected_version is not None and payload.expected_version != request.version:
        raise HTTPException(status_code=409, detail="Request version conflict")

    if user.role == Role.MASTER:
        assignee = user
    else:
        if payload.master_id is None:
            raise HTTPException(status_code=422, detail="masterId is required for an admin")
        assignee = db.scalar(
            select(User).where(
                User.id == payload.master_id,
                User.organization_id == user.organization_id,
                User.role == Role.MASTER,
                User.is_active.is_(True),
            )
        )
        if assignee is None:
            raise HTTPException(status_code=404, detail="Active master not found")

    if request.status == RequestStatus.IN_PROGRESS and request.assigned_to == assignee.id:
        return request
    if request.status != RequestStatus.NEW:
        raise HTTPException(status_code=409, detail="Only new requests can be assigned")

    request.status = RequestStatus.IN_PROGRESS
    request.assigned_to = assignee.id
    request.version += 1
    request.events.append(
        RequestEvent(
            event_type="request.assigned",
            actor_id=user.id,
            details={"assignedTo": str(assignee.id)},
        )
    )
    db.commit()
    return get_request(db, request.id, user)


MAX_STORED_IMAGE_BYTES = 600 * 1024
MAX_IMAGE_DIMENSION = 1920
THUMBNAIL_MAX_DIMENSION = 320


def _encode_full_image(image: Image.Image) -> bytes:
    for max_dimension in (MAX_IMAGE_DIMENSION, 1600, 1280, 1024, 800):
        candidate = image.copy()
        candidate.thumbnail(
            (max_dimension, max_dimension),
            Image.Resampling.LANCZOS,
        )
        encoded = b""
        for quality in (82, 74, 66, 58, 50, 42):
            output = BytesIO()
            candidate.save(output, format="WEBP", quality=quality, method=6)
            encoded = output.getvalue()
            if len(encoded) <= MAX_STORED_IMAGE_BYTES:
                return encoded
    return encoded


def _encode_thumbnail(image: Image.Image) -> bytes:
    thumbnail = image.copy()
    thumbnail.thumbnail(
        (THUMBNAIL_MAX_DIMENSION, THUMBNAIL_MAX_DIMENSION),
        Image.Resampling.LANCZOS,
    )
    output = BytesIO()
    thumbnail.save(output, format="WEBP", quality=72, method=6)
    return output.getvalue()


def _process_image(data: bytes) -> tuple[bytes, bytes]:
    try:
        with Image.open(BytesIO(data)) as original:
            image_format = original.format
            width, height = original.size
            if width * height > 40_000_000:
                raise HTTPException(status_code=413, detail="Image dimensions are too large")
            original.verify()
    except HTTPException:
        raise
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise HTTPException(status_code=422, detail="The uploaded file is not a valid image") from error

    if image_format not in {"JPEG", "PNG", "WEBP"}:
        raise HTTPException(status_code=415, detail="Only JPEG, PNG and WebP images are supported")

    try:
        with Image.open(BytesIO(data)) as decoded:
            oriented = ImageOps.exif_transpose(decoded)
            oriented.load()
            image = oriented.convert("RGBA" if "A" in oriented.getbands() else "RGB")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise HTTPException(status_code=422, detail="The uploaded file is not a valid image") from error

    return _encode_full_image(image), _encode_thumbnail(image)


def _thumbnail_storage_key(storage_key: str) -> str:
    path = Path(storage_key)
    return str(path.with_name(f"{path.stem}.thumb.webp"))


def _create_thumbnail(source_path: Path, thumbnail_path: Path) -> None:
    with Image.open(source_path) as source:
        oriented = ImageOps.exif_transpose(source)
        image = oriented.convert(
            "RGBA" if "A" in oriented.getbands() else "RGB"
        )
        if image.width * image.height > 40_000_000:
            raise OSError("Stored photo dimensions are too large")
        image.thumbnail(
            (THUMBNAIL_MAX_DIMENSION, THUMBNAIL_MAX_DIMENSION),
            Image.Resampling.LANCZOS,
        )
        image.save(thumbnail_path, format="WEBP", quality=72, method=6)


@router.post(
    "/{request_id}/photo-reports",
    response_model=RequestRead,
)
def complete_request(
    request_id: UUID,
    file: UploadFile = File(...),
    expected_version: int | None = Query(default=None, alias="expectedVersion", ge=1),
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.MASTER, Role.ADMIN)),
) -> Request:
    request = get_request(db, request_id, user, for_update=True)
    if expected_version is not None and expected_version != request.version:
        raise HTTPException(status_code=409, detail="Request version conflict")
    if request.status != RequestStatus.IN_PROGRESS:
        raise HTTPException(status_code=409, detail="Only in-progress requests can be completed")
    if user.role == Role.MASTER and request.assigned_to != user.id:
        raise HTTPException(status_code=403, detail="Request is assigned to another master")

    settings = get_settings()
    data = file.file.read(settings.max_upload_size_bytes + 1)
    if len(data) > settings.max_upload_size_bytes:
        raise HTTPException(status_code=413, detail="Image exceeds the maximum upload size")
    full_image, thumbnail = _process_image(data)

    report_id = uuid4()
    storage_key = f"{user.organization_id}/{request.id}/{report_id}.webp"
    upload_root = Path(settings.upload_dir).resolve()
    upload_path = upload_root / storage_key
    thumbnail_storage_key = _thumbnail_storage_key(storage_key)
    thumbnail_path = upload_root / thumbnail_storage_key
    upload_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        upload_path.write_bytes(full_image)
        thumbnail_path.write_bytes(thumbnail)
        request.photo_reports.append(
            PhotoReport(
                id=report_id,
                uploaded_by=user.id,
                storage_key=storage_key,
                content_type="image/webp",
                size_bytes=len(full_image),
            )
        )
        request.status = RequestStatus.DONE
        request.completed_at = utc_now()
        request.version += 1
        request.events.append(
            RequestEvent(event_type="request.completed", actor_id=user.id, details={})
        )
        db.commit()
    except (OSError, SQLAlchemyError):
        db.rollback()
        upload_path.unlink(missing_ok=True)
        thumbnail_path.unlink(missing_ok=True)
        raise
    return get_request(db, request.id, user)


@router.get("/{request_id}/photo-reports/{report_id}/file")
def read_photo_report(
    request_id: UUID,
    report_id: UUID,
    thumbnail: bool = Query(default=False),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> FileResponse:
    request = get_request(db, request_id, user)
    report = next((item for item in request.photo_reports if item.id == report_id), None)
    if report is None:
        raise HTTPException(status_code=404, detail="Photo report not found")
    upload_root = Path(get_settings().upload_dir).resolve()
    file_path = (upload_root / report.storage_key).resolve()
    if not file_path.is_relative_to(upload_root):
        raise HTTPException(status_code=404, detail="Photo report not found")
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Photo report file is missing")
    if not thumbnail:
        return FileResponse(file_path, media_type=report.content_type)

    thumbnail_path = (upload_root / _thumbnail_storage_key(report.storage_key)).resolve()
    if not thumbnail_path.is_relative_to(upload_root):
        raise HTTPException(status_code=404, detail="Photo report not found")
    if not thumbnail_path.is_file():
        try:
            _create_thumbnail(file_path, thumbnail_path)
        except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
            raise HTTPException(
                status_code=500,
                detail="Photo thumbnail could not be generated",
            ) from error
    return FileResponse(thumbnail_path, media_type="image/webp")
