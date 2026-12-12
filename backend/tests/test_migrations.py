from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from app.core.config import get_settings


def test_all_migrations_apply_to_a_fresh_database(
    tmp_path: Path, monkeypatch
) -> None:
    database_path = tmp_path / "migration-test.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{database_path.as_posix()}")
    get_settings.cache_clear()

    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    command.upgrade(config, "head")

    engine = create_engine(f"sqlite:///{database_path.as_posix()}")
    try:
        inspector = inspect(engine)
        assert {
            "organizations",
            "users",
            "tenants",
            "categories",
            "requests",
            "request_events",
            "photo_reports",
            "refresh_tokens",
            "alembic_version",
        } <= set(inspector.get_table_names())
        assert "idempotency_key" in {
            column["name"] for column in inspector.get_columns("requests")
        }
        assert "photo_retention_days" in {
            column["name"] for column in inspector.get_columns("organizations")
        }
    finally:
        engine.dispose()
        get_settings.cache_clear()
