import logging
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from pathlib import Path, PurePosixPath

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.session import SessionLocal
from app.models import Organization, PhotoReport, Request

logger = logging.getLogger(__name__)


def _stored_file_path(upload_dir: Path, storage_key: str) -> Path:
    storage_root = upload_dir.resolve()
    file_path = storage_root.joinpath(*PurePosixPath(storage_key).parts).resolve()
    if not file_path.is_relative_to(storage_root):
        raise ValueError("Photo storage key points outside the upload directory")
    return file_path


def _thumbnail_storage_key(storage_key: str) -> str:
    full_path = PurePosixPath(storage_key)
    return str(full_path.with_name(f"{full_path.stem}.thumb.webp"))


def cleanup_expired_photo_reports(
    session_factory: Callable[[], Session] = SessionLocal,
    upload_dir: Path | None = None,
    now: datetime | None = None,
) -> int:
    root = upload_dir or Path(get_settings().upload_dir)
    current_time = now or datetime.now(timezone.utc)
    deleted_count = 0

    with session_factory() as db:
        organizations = db.execute(
            select(Organization.id, Organization.photo_retention_days)
        ).all()
        for organization_id, retention_days in organizations:
            cutoff = current_time - timedelta(days=retention_days)
            expired_reports = db.scalars(
                select(PhotoReport)
                .join(Request)
                .where(
                    Request.organization_id == organization_id,
                    PhotoReport.created_at < cutoff,
                )
                .with_for_update(of=PhotoReport, skip_locked=True)
            )
            for report in expired_reports:
                try:
                    full_path = _stored_file_path(root, report.storage_key)
                    thumbnail_path = _stored_file_path(
                        root,
                        _thumbnail_storage_key(report.storage_key),
                    )
                    full_path.unlink(missing_ok=True)
                    thumbnail_path.unlink(missing_ok=True)
                except ValueError:
                    logger.exception(
                        "Skipping photo report with an invalid storage key: %s",
                        report.id,
                    )
                    continue
                except OSError:
                    logger.exception(
                        "Could not remove expired photo report files: %s",
                        report.id,
                    )
                    continue
                db.delete(report)
                deleted_count += 1
        db.commit()

    return deleted_count
