from collections.abc import Generator
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.core.security import hash_password
from app.db.session import get_db
from app.main import app
from app.models import Category, Organization, Role, Tenant, User
from app.models.base import Base


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def api_context(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> Generator[dict[str, object], None, None]:
    monkeypatch.setenv("JWT_SECRET_KEY", "test-secret-key-with-at-least-32-characters")
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    get_settings.cache_clear()

    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    test_session = sessionmaker(bind=engine, autoflush=False, autocommit=False)

    with test_session() as db:
        organization = Organization(name=f"Test Org {uuid4()}")
        db.add(organization)
        db.flush()
        tenant = Tenant(
            organization_id=organization.id,
            name="Магазин",
            floor="1 этаж",
        )
        category = Category(organization_id=organization.id, name="Сантехника")
        db.add_all([tenant, category])
        db.flush()

        users = {
            "admin": User(
                organization_id=organization.id,
                username="admin",
                display_name="Admin",
                password_hash=hash_password("test-password-admin"),
                role=Role.ADMIN,
            ),
            "tenant": User(
                organization_id=organization.id,
                tenant_id=tenant.id,
                username="tenant",
                display_name="Tenant",
                password_hash=hash_password("test-password-tenant"),
                role=Role.TENANT,
            ),
            "master": User(
                organization_id=organization.id,
                username="master",
                display_name="Master",
                password_hash=hash_password("test-password-master"),
                role=Role.MASTER,
            ),
            "director": User(
                organization_id=organization.id,
                username="director",
                display_name="Director",
                password_hash=hash_password("test-password-director"),
                role=Role.DIRECTOR,
            ),
        }
        db.add_all(users.values())
        db.commit()
        ids = {
            "organization_id": organization.id,
            "shop_id": tenant.id,
            "category_id": category.id,
            **{f"{name}_id": user.id for name, user in users.items()},
        }

    def override_get_db() -> Generator:
        with test_session() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    try:
        yield {"ids": ids, "test_session": test_session}
    finally:
        app.dependency_overrides.clear()
        engine.dispose()
        get_settings.cache_clear()
