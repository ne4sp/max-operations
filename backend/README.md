# Backend

FastAPI backend for the Maximum Operations mobile app. The API is versioned
under `/api/v1`; SQLAlchemy models and Alembic migrations live in this folder.
See the root [backend map](../BACKEND_MAP.md) for role access, endpoints,
request flow, and the mobile server-address setup.

## Run with Docker Compose

From the repository root, copy `.env.example` to `.env`, set a unique
URL-safe `POSTGRES_PASSWORD` (letters and digits) and random `JWT_SECRET_KEY`,
then start the services:

```powershell
docker compose up --build -d
```

Compose applies pending migrations before starting the API. PostgreSQL is
private to the Compose network. `postgres_data` and `uploads_data` are
persistent volumes; uploaded photos are served only through authenticated API
routes.

Create the first administrator (the CLI prompts for a password):

```powershell
docker compose exec api uv run --no-sync python -m app.cli create-user --username admin --display-name "Administrator" --role admin
```

Use the admin account in the app to create tenants and categories, then create
the other role accounts with the same CLI. Tenant users require `--tenant-id`
with the UUID of an active tenant:

```powershell
docker compose exec api uv run --no-sync python -m app.cli create-user --username tenant1 --display-name "Tenant 1" --role tenant --tenant-id <TENANT_UUID>
```

API docs: `http://127.0.0.1:8000/docs`; health check:
`GET http://127.0.0.1:8000/api/v1/health`.

## Local development and tests

Requirements: Python 3.12+ and `uv`. With a PostgreSQL database available,
configure `DATABASE_URL`, `JWT_SECRET_KEY`, and `UPLOAD_DIR` in the environment
or in `backend/.env`, then:

```powershell
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload
uv run pytest
```

Tests use an isolated SQLite database and include a fresh-database migration
check. Do not use SQLite as the production database.

## Network and deployment

The Compose API port binds to `127.0.0.1` by default. To test from a phone on
the same Wi-Fi network, set `API_BIND_HOST=0.0.0.0`, allow only the required
client network through the firewall, and enter the computer's LAN IP and port
8000 in the app. Android emulator uses `10.0.2.2:8000`. Do not expose the
PostgreSQL port publicly. Use HTTPS for production and replace all sample
secrets before deployment.
