from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.api.deps import require_roles
from app.db.session import get_db
from app.models import Request, RequestStatus, Role, User
from app.schemas.requests import RequestRead
from app.schemas.common import APIModel

router = APIRouter(prefix="/dashboard")


class DashboardSummary(APIModel):
    total: int
    new: int
    in_progress: int
    done: int
    latest_requests: list[RequestRead]


@router.get("/summary", response_model=DashboardSummary)
def get_summary(
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(Role.DIRECTOR, Role.ADMIN)),
) -> DashboardSummary:
    counts = dict(
        db.execute(
            select(Request.status, func.count(Request.id))
            .where(Request.organization_id == user.organization_id)
            .group_by(Request.status)
        ).all()
    )
    latest = list(
        db.execute(
            select(Request)
            .options(
                joinedload(Request.tenant),
                joinedload(Request.category),
                selectinload(Request.photo_reports),
            )
            .where(Request.organization_id == user.organization_id)
            .order_by(Request.created_at.desc(), Request.id.desc())
            .limit(5)
        )
        .unique()
        .scalars()
    )
    total = sum(counts.values())
    return DashboardSummary(
        total=total,
        new=counts.get(RequestStatus.NEW, 0),
        in_progress=counts.get(RequestStatus.IN_PROGRESS, 0),
        done=counts.get(RequestStatus.DONE, 0),
        latest_requests=latest,
    )
