from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_roles
from app.db.session import get_db
from app.models import Role, Tenant, User
from app.schemas.references import TenantCreate, TenantRead, TenantUpdate

router = APIRouter(prefix="/tenants")


@router.get("", response_model=list[TenantRead])
def list_tenants(
    include_inactive: bool = Query(default=False, alias="includeInactive"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[Tenant]:
    statement = select(Tenant).where(Tenant.organization_id == user.organization_id)
    if not include_inactive or user.role != Role.ADMIN:
        statement = statement.where(Tenant.is_active.is_(True))
    if user.role == Role.TENANT:
        statement = statement.where(Tenant.id == user.tenant_id)
    return list(db.scalars(statement.order_by(Tenant.name)))


@router.post("", response_model=TenantRead, status_code=status.HTTP_201_CREATED)
def create_tenant(
    payload: TenantCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.ADMIN)),
) -> Tenant:
    tenant = Tenant(
        organization_id=user.organization_id,
        name=payload.name.strip(),
        floor=payload.floor.strip(),
    )
    if not tenant.name or not tenant.floor:
        raise HTTPException(status_code=422, detail="Tenant name and floor are required")
    db.add(tenant)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="A tenant with this name already exists") from error
    db.refresh(tenant)
    return tenant


@router.patch("/{tenant_id}", response_model=TenantRead)
def update_tenant(
    tenant_id: UUID,
    payload: TenantUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.ADMIN)),
) -> Tenant:
    tenant = db.scalar(
        select(Tenant)
        .where(
            Tenant.id == tenant_id,
            Tenant.organization_id == user.organization_id,
        )
        .with_for_update()
    )
    if tenant is None:
        raise HTTPException(status_code=404, detail="Tenant not found")
    changes = payload.model_dump(exclude_unset=True)
    for field in ("name", "floor"):
        if field in changes:
            changes[field] = changes[field].strip()
            if not changes[field]:
                raise HTTPException(status_code=422, detail=f"{field} cannot be empty")
    for field, value in changes.items():
        setattr(tenant, field, value)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="A tenant with this name already exists") from error
    db.refresh(tenant)
    return tenant
