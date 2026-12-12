from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

from sqlalchemy import select

from app.models import PhotoReport, Request, RequestStatus
from app.services.photo_retention import cleanup_expired_photo_reports


def test_cleanup_removes_expired_full_and_thumbnail_files(
    api_context: dict[str, object],
    tmp_path: Path,
) -> None:
    ids = api_context["ids"]
    session_factory = api_context["test_session"]
    upload_dir = tmp_path / "uploads"
    now = datetime.now(timezone.utc)

    with session_factory() as db:
        request = Request(
            organization_id=ids["organization_id"],
            tenant_id=ids["shop_id"],
            category_id=ids["category_id"],
            floor_snapshot="1 этаж",
            status=RequestStatus.DONE,
            created_by=ids["tenant_id"],
            assigned_to=ids["master_id"],
        )
        db.add(request)
        db.flush()

        old_report = PhotoReport(
            request_id=request.id,
            uploaded_by=ids["master_id"],
            storage_key=f"{ids['organization_id']}/{request.id}/{uuid4()}.webp",
            content_type="image/webp",
            size_bytes=100,
            created_at=now - timedelta(days=8),
        )
        recent_report = PhotoReport(
            request_id=request.id,
            uploaded_by=ids["master_id"],
            storage_key=f"{ids['organization_id']}/{request.id}/{uuid4()}.webp",
            content_type="image/webp",
            size_bytes=100,
            created_at=now - timedelta(days=6),
        )
        db.add_all([old_report, recent_report])
        db.commit()
        old_key = old_report.storage_key
        recent_key = recent_report.storage_key
        old_report_id = old_report.id
        recent_report_id = recent_report.id

    def create_stored_files(storage_key: str) -> tuple[Path, Path]:
        full_path = upload_dir / storage_key
        thumbnail_path = full_path.with_name(f"{full_path.stem}.thumb.webp")
        full_path.parent.mkdir(parents=True, exist_ok=True)
        full_path.write_bytes(b"full")
        thumbnail_path.write_bytes(b"thumbnail")
        return full_path, thumbnail_path

    old_files = create_stored_files(old_key)
    recent_files = create_stored_files(recent_key)

    deleted_count = cleanup_expired_photo_reports(
        session_factory=session_factory,
        upload_dir=upload_dir,
        now=now,
    )

    assert deleted_count == 1
    assert all(not path.exists() for path in old_files)
    assert all(path.exists() for path in recent_files)
    with session_factory() as db:
        remaining_ids = set(db.scalars(select(PhotoReport.id)))
    assert remaining_ids == {recent_report_id}
    assert old_report_id not in remaining_ids
