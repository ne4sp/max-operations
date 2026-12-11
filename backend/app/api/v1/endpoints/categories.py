from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_roles
from app.db.session import get_db
from app.models import Category, Role, User
from app.schemas.references import CategoryCreate, CategoryRead, CategoryUpdate

router = APIRouter(prefix="/categories")


@router.get("", response_model=list[CategoryRead])
def list_categories(
    include_inactive: bool = Query(default=False, alias="includeInactive"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[Category]:
    statement = select(Category).where(Category.organization_id == user.organization_id)
    if not include_inactive or user.role != Role.ADMIN:
        statement = statement.where(Category.is_active.is_(True))
    return list(db.scalars(statement.order_by(Category.name)))


@router.post("", response_model=CategoryRead, status_code=status.HTTP_201_CREATED)
def create_category(
    payload: CategoryCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.ADMIN)),
) -> Category:
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Category name is required")
    category = Category(organization_id=user.organization_id, name=name)
    db.add(category)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="A category with this name already exists"
        ) from error
    db.refresh(category)
    return category


@router.patch("/{category_id}", response_model=CategoryRead)
def update_category(
    category_id: UUID,
    payload: CategoryUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.ADMIN)),
) -> Category:
    category = db.scalar(
        select(Category)
        .where(
            Category.id == category_id,
            Category.organization_id == user.organization_id,
        )
        .with_for_update()
    )
    if category is None:
        raise HTTPException(status_code=404, detail="Category not found")
    changes = payload.model_dump(exclude_unset=True)
    if "name" in changes:
        changes["name"] = changes["name"].strip()
        if not changes["name"]:
            raise HTTPException(status_code=422, detail="Category name cannot be empty")
    for field, value in changes.items():
        setattr(category, field, value)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="A category with this name already exists"
        ) from error
    db.refresh(category)
    return category
