from fastapi import APIRouter

from app.api.v1.endpoints.auth import me_router, router as auth_router
from app.api.v1.endpoints.categories import router as categories_router
from app.api.v1.endpoints.dashboard import router as dashboard_router
from app.api.v1.endpoints.health import router as health_router
from app.api.v1.endpoints.requests import router as requests_router
from app.api.v1.endpoints.settings import router as settings_router
from app.api.v1.endpoints.sync import router as sync_router
from app.api.v1.endpoints.tenants import router as tenants_router
from app.api.v1.endpoints.users import router as users_router

api_router = APIRouter()
api_router.include_router(health_router, tags=["health"])
api_router.include_router(auth_router, tags=["authentication"])
api_router.include_router(me_router, tags=["authentication"])
api_router.include_router(tenants_router, tags=["tenants"])
api_router.include_router(categories_router, tags=["categories"])
api_router.include_router(requests_router, tags=["requests"])
api_router.include_router(settings_router, tags=["settings"])
api_router.include_router(dashboard_router, tags=["dashboard"])
api_router.include_router(sync_router, tags=["sync"])
api_router.include_router(users_router, tags=["users"])
