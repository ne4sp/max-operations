import base64
import binascii
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models import Request, Role, User
from app.schemas.requests import SyncChanges

router = APIRouter(prefix="/sync")


def _encode_cursor(timestamp: datetime, request_id: UUID) -> str:
    value = f"{timestamp.isoformat()}|{request_id}".encode("utf-8")
    return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")


def _decode_cursor(cursor: str) -> tuple[datetime, UUID]:
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode("utf-8")
        timestamp, request_id = raw.split("|", maxsplit=1)
        parsed = datetime.fromisoformat(timestamp)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed, UUID(request_id)
    except (ValueError, UnicodeDecodeError, binascii.Error) as error:
        raise HTTPException(status_code=400, detail="Invalid sync cursor") from error


@router.get("/changes", response_model=SyncChanges)
def get_changes(
    cursor: str | None = None,
    limit: int = Query(default=200, ge=1, le=500),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> SyncChanges:
    cutoff = datetime.now(timezone.utc)
    statement = (
        select(Request)
        .options(
            joinedload(Request.tenant),
            joinedload(Request.category),
            selectinload(Request.photo_reports),
        )
        .where(
            Request.organization_id == user.organization_id,
            Request.updated_at <= cutoff,
        )
    )
    if user.role == Role.TENANT:
        statement = statement.where(Request.tenant_id == user.tenant_id)
    elif user.role == Role.MASTER:
        statement = statement.where(
            or_(Request.status == "new", Request.assigned_to == user.id)
        )
    if cursor:
        cursor_time, cursor_id = _decode_cursor(cursor)
        statement = statement.where(
            or_(
                Request.updated_at > cursor_time,
                and_(Request.updated_at == cursor_time, Request.id > cursor_id),
            )
        )

    rows = list(
        db.execute(statement.order_by(Request.updated_at, Request.id).limit(limit + 1))
        .unique()
        .scalars()
    )
    has_more = len(rows) > limit
    items = rows[:limit]
    if has_more and items:
        next_cursor = _encode_cursor(items[-1].updated_at, items[-1].id)
    else:
        next_cursor = _encode_cursor(cutoff, UUID(int=(1 << 128) - 1))
    return SyncChanges(items=items, next_cursor=next_cursor)
