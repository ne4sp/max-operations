from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import require_roles
from app.core.security import hash_password
from app.db.session import get_db
from app.models import Role, Tenant, User
from app.schemas.auth import UserRead
from app.schemas.users import UserCreate

router = APIRouter(prefix="/users")


@router.get("", response_model=list[UserRead])
def list_users(
    include_inactive: bool = Query(default=False, alias="includeInactive"),
    role: Role | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.ADMIN)),
) -> list[User]:
    statement = select(User).where(User.organization_id == user.organization_id)
    if not include_inactive:
        statement = statement.where(User.is_active.is_(True))
    if role is not None:
        statement = statement.where(User.role == role)
    return list(db.scalars(statement.order_by(User.display_name, User.username)))


@router.post("", response_model=UserRead, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.ADMIN)),
) -> User:
    username = payload.username.strip().lower()
    display_name = payload.display_name.strip()
    if not username or not display_name:
        raise HTTPException(
            status_code=422,
            detail="Username and display name must not be empty",
        )

    tenant_id = payload.tenant_id
    if payload.role == "tenant":
        if tenant_id is None:
            raise HTTPException(status_code=422, detail="Tenant users require tenantId")
        tenant = db.scalar(
            select(Tenant).where(
                Tenant.id == tenant_id,
                Tenant.organization_id == user.organization_id,
                Tenant.is_active.is_(True),
            )
        )
        if tenant is None:
            raise HTTPException(
                status_code=422,
                detail="The selected tenant does not exist or is inactive",
            )
    elif tenant_id is not None:
        raise HTTPException(status_code=422, detail="tenantId is only valid for tenant users")

    created_user = User(
        organization_id=user.organization_id,
        tenant_id=tenant_id,
        username=username,
        display_name=display_name,
        password_hash=hash_password(payload.password),
        role=Role(payload.role),
    )
    db.add(created_user)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="A user with this username already exists",
        ) from error
    db.refresh(created_user)
    return created_user
