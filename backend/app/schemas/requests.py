from datetime import datetime
from uuid import UUID

from pydantic import Field

from app.models import RequestStatus
from app.schemas.common import APIModel


class RequestCreate(APIModel):
    tenant_id: UUID
    category_id: UUID
    comment: str | None = Field(default=None, max_length=4000)
    client_request_id: UUID


class AssignRequest(APIModel):
    master_id: UUID | None = None
    expected_version: int | None = Field(default=None, ge=1)


class ReopenRequest(APIModel):
    comment: str = Field(min_length=1, max_length=4000)


class RequestEventRead(APIModel):
    id: UUID
    event_type: str
    actor_id: UUID
    actor_name: str
    occurred_at: datetime
    details: dict


class PhotoReportRead(APIModel):
    id: UUID
    uploaded_by: UUID
    content_type: str
    size_bytes: int
    created_at: datetime
    file_url: str
    thumbnail_url: str


class RequestRead(APIModel):
    id: UUID
    client_request_id: UUID | None
    tenant_id: UUID
    tenant_name: str
    category_id: UUID
    category_name: str
    floor_snapshot: str
    comment: str | None
    status: RequestStatus
    created_by: UUID
    assigned_to: UUID | None
    assigned_to_name: str | None
    created_at: datetime
    updated_at: datetime
    completed_at: datetime | None
    version: int
    photo_reports: list[PhotoReportRead] = Field(default_factory=list)


class RequestDetailRead(RequestRead):
    events: list[RequestEventRead]


class RequestPage(APIModel):
    items: list[RequestRead]
    next_cursor: str | None


class SyncChanges(APIModel):
    items: list[RequestRead]
    next_cursor: str
