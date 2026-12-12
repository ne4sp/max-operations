from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.deps import require_roles
from app.db.session import get_db
from app.models import Organization, Role, User
from app.schemas.settings import PhotoRetentionSettings

router = APIRouter(prefix="/settings")


def _organization_for_user(db: Session, user: User) -> Organization:
    organization = db.get(Organization, user.organization_id)
    if organization is None:
        raise HTTPException(status_code=404, detail="Organization not found")
    return organization


@router.get("/photo-retention", response_model=PhotoRetentionSettings)
def read_photo_retention(
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.ADMIN)),
) -> Organization:
    return _organization_for_user(db, user)


@router.patch("/photo-retention", response_model=PhotoRetentionSettings)
def update_photo_retention(
    payload: PhotoRetentionSettings,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.ADMIN)),
) -> Organization:
    organization = _organization_for_user(db, user)
    organization.photo_retention_days = payload.photo_retention_days
    db.commit()
    db.refresh(organization)
    return organization
