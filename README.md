# Максимум Операции — быстрый запуск backend

Backend приложения: FastAPI, PostgreSQL и Docker Compose. Compose запускает
оба сервиса, применяет миграции при старте API и сохраняет базу и загруженные
фото в постоянных Docker volumes.

## Запуск на сервере

Ниже — команды для Linux-сервера (например, Ubuntu) с Docker Engine и плагином
Docker Compose v2. Для приватного репозитория сначала настройте доступ сервера
к GitHub, например read-only deploy key.

```bash
git clone git@github.com:ne4sp/max-operations.git
cd max-operations
cp .env.example .env
```

Создайте два секрета и внесите их в `.env` вместо примеров:

```bash
openssl rand -hex 24
openssl rand -hex 32
```

Первое значение задайте как `POSTGRES_PASSWORD`, второе — как
`JWT_SECRET_KEY`. Пароль PostgreSQL должен состоять из латинских букв и цифр,
поскольку Compose использует его в URL подключения. Файл `.env` не добавляйте
в Git.

Образ в GHCR приватный по умолчанию. Создайте GitHub token с правом
`read:packages`, затем войдите в registry. Не вставляйте token напрямую в
команду: этот способ запросит его скрыто и не сохранит в shell history.

```bash
read -s -p "GitHub token: " GHCR_TOKEN
echo
printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u <github-user> --password-stdin
unset GHCR_TOKEN
```

После успешного GitHub Actions run скачайте опубликованный образ и запустите
backend:

```bash
docker compose pull api
docker compose up -d
docker compose ps
curl --fail http://127.0.0.1:8000/api/v1/health
```

Ожидаемый ответ health check: `{"status":"ok"}`. Интерактивная документация
API доступна на `http://127.0.0.1:8000/docs`.

## Создание пользователей

Создайте администратора; CLI запросит пароль дважды (минимум 12 символов):

```bash
docker compose exec api uv run --no-sync python -m app.cli create-user \
  --username admin --display-name "Администратор" --role admin
```

В Swagger UI (`/docs`) выполните `POST /api/v1/auth/login` с логином и паролем,
скопируйте `accessToken` и нажмите **Authorize**, вставив токен. Затем через
`POST /api/v1/tenants` и `POST /api/v1/categories` создайте магазины и
категории. Создайте пользователей других ролей той же CLI-командой. Для
арендатора нужен UUID активного магазина:

```bash
docker compose exec api uv run --no-sync python -m app.cli create-user \
  --username tenant1 --display-name "Магазин 1" --role tenant \
  --tenant-id <UUID-магазина>
```

Роли: `tenant`, `master`, `director`, `admin`.

## Адрес сервера и безопасность

- По умолчанию API привязан к `127.0.0.1:8000`; это подходит для reverse proxy
  на том же сервере. Настройте TLS на reverse proxy и проксируйте запросы на
  этот адрес.
- Для временного теста из локальной сети задайте `API_BIND_HOST=0.0.0.0` в
  `.env`, ограничьте порт `8000` правилами firewall и укажите в приложении
  LAN-IP сервера. Не открывайте порт PostgreSQL в интернет.
- Для production используйте HTTPS, надёжные секреты и ограниченный firewall.

Постоянные volumes называются `postgres_data` и `uploads_data`. Обычная
остановка `docker compose down` сохраняет данные; **не используйте**
`docker compose down -v`, если не хотите удалить базу и фото.

## Обновление и логи

```bash
git pull --ff-only
docker compose pull api
docker compose up -d
docker compose logs -f --tail=100 api
```

Миграции применяются автоматически при старте API. Для сборки непосредственно
на сервере вместо `pull` используйте `docker compose up --build -d`. Перед
обновлениями настройте резервное копирование PostgreSQL и каталога фото.

## GitHub Actions

Workflow `.github/workflows/backend.yml` запускает тесты и проверочную Docker
сборку при push в `main`, pull request в `main` с backend-изменениями или
вручную. Успешный push в `main` также публикует образы `latest` и commit SHA в
[GitHub Container Registry](https://github.com/ne4sp/max-operations/pkgs/container/max-operations).
Pull request workflow image не публикует и на сервер не разворачивает.

Подробное описание API и локальной разработки — в
[`backend/README.md`](backend/README.md) и [`BACKEND_MAP.md`](BACKEND_MAP.md).
