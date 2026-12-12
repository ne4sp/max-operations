import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.services.photo_retention import cleanup_expired_photo_reports

logger = logging.getLogger(__name__)
PHOTO_RETENTION_INTERVAL_SECONDS = 60 * 60


async def _photo_retention_worker() -> None:
    while True:
        try:
            deleted_count = await asyncio.to_thread(cleanup_expired_photo_reports)
            if deleted_count:
                logger.info("Removed %s expired photo reports", deleted_count)
        except (OSError, SQLAlchemyError):
            logger.exception("Photo retention cleanup failed")
        await asyncio.sleep(PHOTO_RETENTION_INTERVAL_SECONDS)


@asynccontextmanager
async def _lifespan(_: FastAPI) -> AsyncIterator[None]:
    worker = asyncio.create_task(_photo_retention_worker())
    try:
        yield
    finally:
        worker.cancel()
        with suppress(asyncio.CancelledError):
            await worker


def _error_code(status_code: int) -> str:
    return {
        400: "BAD_REQUEST",
        401: "UNAUTHORIZED",
        403: "FORBIDDEN",
        404: "NOT_FOUND",
        409: "CONFLICT",
        413: "PAYLOAD_TOO_LARGE",
        415: "UNSUPPORTED_MEDIA_TYPE",
        422: "VALIDATION_ERROR",
    }.get(status_code, "HTTP_ERROR")


def create_app() -> FastAPI:
    settings = get_settings()
    application = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        lifespan=_lifespan,
    )
    application.include_router(api_router, prefix="/api/v1")

    @application.exception_handler(HTTPException)
    async def handle_http_error(_: Request, error: HTTPException) -> JSONResponse:
        return JSONResponse(
            status_code=error.status_code,
            headers=error.headers,
            content={
                "error": {
                    "code": _error_code(error.status_code),
                    "message": str(error.detail),
                    "details": [],
                }
            },
        )

    @application.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _: Request, error: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "Check the request fields",
                    "details": [
                        {
                            "field": ".".join(str(part) for part in item["loc"]),
                            "reason": item["type"],
                            "message": item["msg"],
                        }
                        for item in error.errors()
                    ],
                }
            },
        )

    @application.exception_handler(Exception)
    async def handle_unexpected_error(_: Request, error: Exception) -> JSONResponse:
        logger.error(
            "Unhandled API error",
            exc_info=(type(error), error, error.__traceback__),
        )
        return JSONResponse(
            status_code=500,
            content={
                "error": {
                    "code": "INTERNAL_ERROR",
                    "message": "Internal server error",
                    "details": [],
                }
            },
        )

    return application


app = create_app()
