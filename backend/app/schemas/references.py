from datetime import datetime
from uuid import UUID

from pydantic import Field

from app.schemas.common import APIModel


class TenantCreate(APIModel):
    name: str = Field(min_length=1, max_length=120)
    floor: str = Field(min_length=1, max_length=120)


class TenantUpdate(APIModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    floor: str | None = Field(default=None, min_length=1, max_length=120)
    is_active: bool | None = None


class TenantRead(APIModel):
    id: UUID
    name: str
    floor: str
    is_active: bool
    created_at: datetime
    updated_at: datetime


class CategoryCreate(APIModel):
    name: str = Field(min_length=1, max_length=120)


class CategoryUpdate(APIModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    is_active: bool | None = None


class CategoryRead(APIModel):
    id: UUID
    name: str
    is_active: bool
    created_at: datetime
    updated_at: datetime
