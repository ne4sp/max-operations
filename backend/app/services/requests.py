from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.models import Request, RequestEvent, Role, User


def get_request(
    db: Session,
    request_id: UUID,
    user: User,
    *,
    for_update: bool = False,
) -> Request:
    statement = (
        select(Request)
        .options(
            joinedload(Request.tenant),
            joinedload(Request.category),
            joinedload(Request.assigned_user),
            selectinload(Request.photo_reports),
            selectinload(Request.events).joinedload(RequestEvent.actor_user),
        )
        .where(
            Request.id == request_id,
            Request.organization_id == user.organization_id,
        )
    )
    if for_update:
        statement = statement.with_for_update(of=Request)
    request = db.execute(statement).unique().scalar_one_or_none()
    if request is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found")
    if user.role == Role.TENANT and request.tenant_id != user.tenant_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found")
    if user.role == Role.MASTER and request.assigned_to not in (None, user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found")
    return request
