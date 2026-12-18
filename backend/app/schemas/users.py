from typing import Literal
from uuid import UUID

from pydantic import Field

from app.schemas.common import APIModel


class UserCreate(APIModel):
    username: str = Field(min_length=1, max_length=80)
    display_name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=12, max_length=256)
    role: Literal["tenant", "master", "director"]
    tenant_id: UUID | None = None
