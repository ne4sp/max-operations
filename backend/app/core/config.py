from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Maximum Operations API"
    database_url: str = (
        "postgresql+psycopg://maxops:change-me@localhost:5432/maximum_operations"
    )
    upload_dir: str = "uploads"
    jwt_secret_key: str = "development-only-replace-this-secret-before-deploying"
    access_token_minutes: int = 15
    refresh_token_days: int = 30
    max_upload_size_bytes: int = 10 * 1024 * 1024

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()
