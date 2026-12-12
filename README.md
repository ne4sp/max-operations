# Максимум Операции

Система заявок на обслуживание магазинов. Проект состоит из FastAPI backend,
веб-приложения для сотрудников, PostgreSQL и Docker Compose для запуска
backend-инфраструктуры.

## Backend и веб-приложение

Backend предоставляет REST API под `/api/v1`, хранит данные в PostgreSQL,
проверяет авторизацию и роли, ведёт историю изменений заявок. Фото хранятся
отдельно в приватном каталоге и доступны только через авторизованный API.

Веб-приложение — адаптивная панель для компьютеров и телефонов. Веб-сервер
Node.js обслуживает статические файлы и проксирует запросы к API; веб-панель
не входит в Docker Compose и запускается отдельно.

### Возможности по ролям

| Роль | Возможности веб-панели |
|---|---|
| Главный администратор (`admin`) | Сводка; управление магазинами и категориями; список и фильтры заявок; назначение исполнителя; просмотр истории и фото; настройка срока хранения фотографий |
| Администратор магазина (`tenant`) | Создание заявок с описанием и фотографиями; история заявок своего магазина; просмотр исполнителя, комментариев и фото; добавление фотографий к незавершённой заявке; повторное открытие завершённой заявки с комментарием; удаление новой неназначенной заявки |
| Исполнитель (`master`) | Доступные, текущие и завершённые задачи; назначение задачи себе; просмотр описания, комментариев и фотографий; завершение с фотоотчётом и комментарием |

При загрузке можно выбрать до 3 фотографий за раз. Сервер преобразует
изображения в WebP, создаёт миниатюры и сохраняет историю фотографий и
комментариев к заявке. Для каждой организации срок хранения фото можно выбрать
из значений 7, 30, 90 или 365 дней; по умолчанию — 7 дней.

Backend также содержит роль `director` для чтения данных организации и
сводки через API. Отдельного интерфейса этой роли в веб-панели нет. Учётные
записи создаются оператором через CLI backend; регистрации в веб-приложении
нет.

### Скриншоты

Добавьте изображения в эти блоки или замените комментарии ссылками на файлы:

#### Вход

<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/088cfd65-03e9-43c5-8628-ec9d507f4ca0" />

#### Панель главного администратора

<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/9793b084-43fd-49b1-8c0a-67bd45ae756c" />

<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/1dc269a4-d5cc-4712-bb38-ac3269997f00" />

<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/0c6ece5f-412a-49fb-a827-b2b7dc0067e1" />

#### Создание и история заявок магазина

<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/8e9003ff-32c0-4679-8da1-2df8937c1d16" />

<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/a5a20140-c4e4-4986-81a4-f7461b936552" />

#### Рабочее место исполнителя

<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/6aa03da7-5574-40a8-8299-85c5b2042ef5" />
<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/cb0dd1f7-f39e-4bcf-929f-fb58f9401b77" />
<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/feef05dd-3051-415c-82f9-7805a9d9d40d" />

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

## Запуск веб-приложения

Требуется Node.js 20 или новее. Сначала запустите backend, затем из корня
репозитория запустите веб-сервер:

```powershell
$env:MAXOPS_API_URL = "http://127.0.0.1:8000"
node .\web\server.mjs
```

Откройте `http://127.0.0.1:4173`. Для доступа с телефона в той же сети
разрешите входящий порт `4173` в firewall и запустите сервер, привязав его ко
всем сетевым интерфейсам:

```powershell
$env:WEB_HOST = "0.0.0.0"
$env:MAXOPS_API_URL = "http://127.0.0.1:8000"
node .\web\server.mjs
```

На телефоне откройте `http://<LAN-IP-компьютера>:4173`. Если API работает на
другом компьютере, укажите его адрес в `MAXOPS_API_URL`. Адрес API можно
временно изменить в самой панели с компьютера, на котором запущен Node.js;
для постоянной настройки задайте переменную окружения перед запуском. Веб-сервер
по умолчанию слушает только `127.0.0.1`, а стандартный порт — `4173`.

Не публикуйте веб-сервер и API в интернет без HTTPS и дополнительной защиты.
Для тестирования в локальной сети ограничьте доступ к портам `4173` и `8000`
правилами firewall.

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
Инструкция по веб-клиенту — в [`web/README.md`](web/README.md).
