from uuid import UUID

from pydantic import Field

from app.models import Role
from app.schemas.common import APIModel


class LoginRequest(APIModel):
    username: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=1, max_length=256)


class RefreshRequest(APIModel):
    refresh_token: str = Field(min_length=20, max_length=256)


class UserRead(APIModel):
    id: UUID
    username: str
    display_name: str
    role: Role
    tenant_id: UUID | None
    organization_id: UUID
    is_active: bool


class TokenPair(APIModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    user: UserRead


class LogoutResponse(APIModel):
    logged_out: bool
