# Backend

FastAPI backend приложения «Максимум Операции». API размещён под
`/api/v1`; модели SQLAlchemy и миграции Alembic находятся в этом каталоге.
Обзор API и ролей: [карта backend](../BACKEND_MAP.md). Инструкция быстрого
запуска сервера: [корневой README](../README.md).
Полный контракт маршрутов: [API](../api.md). Команды и параметры CLI:
[CLI](../cli.md).

## Быстрый запуск через Docker Compose

Нужны Docker Engine и Docker Compose v2. Для запуска опубликованного образа
используйте шаги входа в GHCR и настройки `.env` из [корневого README](../README.md),
затем выполните из корня репозитория:

```bash
docker compose pull api
docker compose up -d
```

Для `POSTGRES_PASSWORD` используйте только латинские буквы и цифры: значение
вставляется Compose в URL PostgreSQL. `.env` содержит секреты и не должен
попадать в Git.

Compose запускает PostgreSQL и API, применяет миграции перед стартом API и
сохраняет данные в volumes `postgres_data` и `uploads_data`. PostgreSQL не
публикует порт на хосте. Фото доступны только через авторизованный API.
Фото автоматически сжимаются до WebP (не более 600 КБ), а для предварительного
просмотра создаётся миниатюра. Срок хранения фото по умолчанию — 7 дней;
главный администратор может изменить его в веб-панели на 30, 90 или 365 дней.
Очистка выполняется фоновым заданием примерно раз в час.
Если нужно собрать образ локально из исходников, выполните
`docker compose up --build -d`; GitHub Actions публикует `latest` и commit SHA
в GHCR после успешных тестов для push в `main`.

Проверка: `curl --fail http://127.0.0.1:8000/api/v1/health`. Swagger UI:
`http://127.0.0.1:8000/docs`.

## Создание пользователей

Первая учётная запись — администратор; команда попросит ввести пароль не короче
12 символов:

```bash
docker compose exec api uv run --no-sync python -m app.cli create-user \
  --username admin --display-name "Администратор" --role admin
```

Авторизуйтесь в `/docs` через `POST /api/v1/auth/login`, затем создайте
магазины и категории через `/api/v1/tenants` и `/api/v1/categories`.
Остальных пользователей можно создать той же CLI-командой или через
административный API `POST /api/v1/users`. API разрешает создавать роли
`tenant`, `master` и `director`, но не дополнительные учётные записи `admin`.
Для пользователя `tenant` передайте UUID активного магазина:

```bash
docker compose exec api uv run --no-sync python -m app.cli create-user \
  --username tenant1 --display-name "Магазин 1" --role tenant \
  --tenant-id <UUID-магазина>
```

Подробности по ролям, форматам и ответам приведены в
[документации API](../api.md) и [инструкции CLI](../cli.md).

## Локальная разработка и тесты

Требуются Python 3.12+ и `uv`. В `backend/.env` или переменных окружения
задайте `DATABASE_URL`, `JWT_SECRET_KEY` и `UPLOAD_DIR`, затем из каталога
`backend/` выполните:

```bash
uv sync --locked
uv run alembic upgrade head
uv run uvicorn app.main:app --reload
uv run pytest
```

Тесты используют изолированную SQLite и проверяют миграции на чистой базе.
Для production используется PostgreSQL.

## Сеть и развёртывание

По умолчанию порт API доступен только на localhost. Для временного теста с
телефона в той же сети задайте `API_BIND_HOST=0.0.0.0` и ограничьте доступ к
порту `8000` через firewall. Android emulator обращается к хосту по адресу
`10.0.2.2:8000`. Не открывайте порт PostgreSQL в публичную сеть.

Для production оставьте API доступным только локально за reverse proxy с
HTTPS. Замените демонстрационные секреты, настройте firewall и резервное
копирование PostgreSQL вместе с каталогом фото. `docker compose down` сохраняет
volumes; `docker compose down -v` удаляет их.
