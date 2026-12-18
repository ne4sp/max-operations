from io import BytesIO
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from PIL import Image

from app.core.config import get_settings
from app.main import app
from app.models import Organization, Role, User


async def login(client: httpx.AsyncClient, username: str) -> dict:
    response = await client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": f"test-password-{username}"},
    )
    assert response.status_code == 200
    return response.json()


def authorization(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.anyio
async def test_login_refresh_and_logout(api_context: dict[str, object]) -> None:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://test",
    ) as client:
        bad_login = await client.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": "wrong"},
        )
        assert bad_login.status_code == 401
        assert bad_login.json()["error"]["code"] == "UNAUTHORIZED"
        anonymous = await client.get("/api/v1/me")
        assert anonymous.status_code == 401
        assert anonymous.json()["error"]["code"] == "UNAUTHORIZED"

        initial = await login(client, "admin")
        me = await client.get(
            "/api/v1/me",
            headers=authorization(initial["accessToken"]),
        )
        assert me.status_code == 200
        assert me.json()["role"] == "admin"

        refreshed = await client.post(
            "/api/v1/auth/refresh",
            json={"refreshToken": initial["refreshToken"]},
        )
        assert refreshed.status_code == 200
        assert refreshed.json()["refreshToken"] != initial["refreshToken"]

        reused = await client.post(
            "/api/v1/auth/refresh",
            json={"refreshToken": initial["refreshToken"]},
        )
        assert reused.status_code == 401

        logged_out = await client.post(
            "/api/v1/auth/logout",
            headers=authorization(refreshed.json()["accessToken"]),
            json={"refreshToken": refreshed.json()["refreshToken"]},
        )
        assert logged_out.status_code == 200
        rejected = await client.post(
            "/api/v1/auth/refresh",
            json={"refreshToken": refreshed.json()["refreshToken"]},
        )
        assert rejected.status_code == 401


@pytest.mark.anyio
async def test_admin_can_create_and_list_non_admin_users(
    api_context: dict[str, object],
) -> None:
    ids = api_context["ids"]
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://test",
    ) as client:
        admin_tokens = await login(client, "admin")
        admin_headers = authorization(admin_tokens["accessToken"])

        created_tenant = await client.post(
            "/api/v1/tenants",
            headers=admin_headers,
            json={"name": "Пункт выдачи", "floor": "2 этаж"},
        )
        assert created_tenant.status_code == 201
        tenant_id = created_tenant.json()["id"]

        created_store_user = await client.post(
            "/api/v1/users",
            headers=admin_headers,
            json={
                "username": "  New.Store.User ",
                "displayName": "  Новый администратор магазина ",
                "password": "temporary-password-1",
                "role": "tenant",
                "tenantId": tenant_id,
            },
        )
        assert created_store_user.status_code == 201, created_store_user.text
        store_user = created_store_user.json()
        assert store_user["username"] == "new.store.user"
        assert store_user["displayName"] == "Новый администратор магазина"
        assert store_user["role"] == "tenant"
        assert store_user["tenantId"] == tenant_id
        assert "password" not in store_user
        assert "passwordHash" not in store_user

        new_user_login = await client.post(
            "/api/v1/auth/login",
            json={"username": "NEW.STORE.USER", "password": "temporary-password-1"},
        )
        assert new_user_login.status_code == 200
        assert new_user_login.json()["user"]["tenantId"] == tenant_id

        created_master = await client.post(
            "/api/v1/users",
            headers=admin_headers,
            json={
                "username": "new.master",
                "displayName": "Новый исполнитель",
                "password": "temporary-password-2",
                "role": "master",
            },
        )
        assert created_master.status_code == 201, created_master.text
        assert created_master.json()["tenantId"] is None

        created_director = await client.post(
            "/api/v1/users",
            headers=admin_headers,
            json={
                "username": "new.director",
                "displayName": "Новый директор",
                "password": "temporary-password-8",
                "role": "director",
            },
        )
        assert created_director.status_code == 201, created_director.text

        with api_context["test_session"]() as db:
            other_organization = Organization(name=f"Other Org {uuid4()}")
            db.add(other_organization)
            db.flush()
            db.add(
                User(
                    organization_id=other_organization.id,
                    username="user.from.other.organization",
                    display_name="Чужой пользователь",
                    password_hash="not-used-in-this-test",
                    role=Role.MASTER,
                )
            )
            db.commit()

        listed = await client.get(
            "/api/v1/users?role=tenant",
            headers=admin_headers,
        )
        assert listed.status_code == 200
        assert {item["username"] for item in listed.json()} == {
            "tenant",
            "new.store.user",
        }
        all_users = await client.get("/api/v1/users", headers=admin_headers)
        assert all_users.status_code == 200
        assert "user.from.other.organization" not in {
            item["username"] for item in all_users.json()
        }

        duplicate = await client.post(
            "/api/v1/users",
            headers=admin_headers,
            json={
                "username": "NEW.STORE.USER",
                "displayName": "Дубликат",
                "password": "temporary-password-3",
                "role": "master",
            },
        )
        assert duplicate.status_code == 409

        cannot_create_admin = await client.post(
            "/api/v1/users",
            headers=admin_headers,
            json={
                "username": "second.admin",
                "displayName": "Другой администратор",
                "password": "temporary-password-4",
                "role": "admin",
            },
        )
        assert cannot_create_admin.status_code == 422

        tenant_tokens = await login(client, "tenant")
        forbidden_list = await client.get(
            "/api/v1/users",
            headers=authorization(tenant_tokens["accessToken"]),
        )
        assert forbidden_list.status_code == 403
        forbidden_create = await client.post(
            "/api/v1/users",
            headers=authorization(tenant_tokens["accessToken"]),
            json={
                "username": "forbidden.master",
                "displayName": "Запрещённый исполнитель",
                "password": "temporary-password-5",
                "role": "master",
            },
        )
        assert forbidden_create.status_code == 403

        missing_tenant = await client.post(
            "/api/v1/users",
            headers=admin_headers,
            json={
                "username": "tenant.without.shop",
                "displayName": "Без магазина",
                "password": "temporary-password-6",
                "role": "tenant",
            },
        )
        assert missing_tenant.status_code == 422

        role_with_tenant = await client.post(
            "/api/v1/users",
            headers=admin_headers,
            json={
                "username": "master.with.shop",
                "displayName": "Исполнитель с магазином",
                "password": "temporary-password-7",
                "role": "master",
                "tenantId": str(ids["shop_id"]),
            },
        )
        assert role_with_tenant.status_code == 422

        inactive_tenant = await client.patch(
            f"/api/v1/tenants/{tenant_id}",
            headers=admin_headers,
            json={"isActive": False},
        )
        assert inactive_tenant.status_code == 200
        user_for_inactive_tenant = await client.post(
            "/api/v1/users",
            headers=admin_headers,
            json={
                "username": "tenant.with.inactive.shop",
                "displayName": "Неактивный магазин",
                "password": "temporary-password-9",
                "role": "tenant",
                "tenantId": tenant_id,
            },
        )
        assert user_for_inactive_tenant.status_code == 422


@pytest.mark.anyio
async def test_request_lifecycle_photo_report_and_dashboard(
    api_context: dict[str, object],
) -> None:
    ids = api_context["ids"]
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://test",
    ) as client:
        tenant_tokens = await login(client, "tenant")
        master_tokens = await login(client, "master")
        director_tokens = await login(client, "director")
        admin_tokens = await login(client, "admin")
        retention = await client.get(
            "/api/v1/settings/photo-retention",
            headers=authorization(admin_tokens["accessToken"]),
        )
        assert retention.status_code == 200
        assert retention.json()["photoRetentionDays"] == 7
        denied_retention = await client.get(
            "/api/v1/settings/photo-retention",
            headers=authorization(tenant_tokens["accessToken"]),
        )
        assert denied_retention.status_code == 403
        updated_retention = await client.patch(
            "/api/v1/settings/photo-retention",
            headers=authorization(admin_tokens["accessToken"]),
            json={"photoRetentionDays": 30},
        )
        assert updated_retention.status_code == 200
        assert updated_retention.json()["photoRetentionDays"] == 30
        invalid_retention = await client.patch(
            "/api/v1/settings/photo-retention",
            headers=authorization(admin_tokens["accessToken"]),
            json={"photoRetentionDays": 14},
        )
        assert invalid_retention.status_code == 422
        tenant_profile = await client.get(
            "/api/v1/me",
            headers=authorization(tenant_tokens["accessToken"]),
        )
        assert tenant_profile.json()["tenantId"] == str(ids["shop_id"])

        denied = await client.post(
            "/api/v1/categories",
            headers=authorization(tenant_tokens["accessToken"]),
            json={"name": "Запрещено"},
        )
        assert denied.status_code == 403

        created_tenant = await client.post(
            "/api/v1/tenants",
            headers=authorization(admin_tokens["accessToken"]),
            json={"name": "Новая точка", "floor": "2 этаж"},
        )
        assert created_tenant.status_code == 201
        assert created_tenant.json()["isActive"] is True
        created_category = await client.post(
            "/api/v1/categories",
            headers=authorization(admin_tokens["accessToken"]),
            json={"name": "Электрика"},
        )
        assert created_category.status_code == 201
        duplicate_category = await client.post(
            "/api/v1/categories",
            headers=authorization(admin_tokens["accessToken"]),
            json={"name": "Электрика"},
        )
        assert duplicate_category.status_code == 409

        request_payload = {
            "tenantId": str(ids["shop_id"]),
            "categoryId": str(ids["category_id"]),
            "comment": "Течёт кран",
            "clientRequestId": str(uuid4()),
        }
        created = await client.post(
            "/api/v1/requests",
            headers={
                **authorization(tenant_tokens["accessToken"]),
                "Idempotency-Key": request_payload["clientRequestId"],
            },
            json=request_payload,
        )
        assert created.status_code == 201, created.text
        request = created.json()
        assert request["status"] == "new"
        assert request["tenantName"] == "Магазин"
        assert request["floorSnapshot"] == "1 этаж"

        retried = await client.post(
            "/api/v1/requests",
            headers={
                **authorization(tenant_tokens["accessToken"]),
                "Idempotency-Key": request_payload["clientRequestId"],
            },
            json=request_payload,
        )
        assert retried.status_code == 201
        assert retried.json()["id"] == request["id"]
        reused_key = await client.post(
            "/api/v1/requests",
            headers={
                **authorization(tenant_tokens["accessToken"]),
                "Idempotency-Key": request_payload["clientRequestId"],
            },
            json={**request_payload, "comment": "Другой текст"},
        )
        assert reused_key.status_code == 409

        assigned = await client.post(
            f"/api/v1/requests/{request['id']}/assign",
            headers=authorization(master_tokens["accessToken"]),
            json={"expectedVersion": 1},
        )
        assert assigned.status_code == 200
        assert assigned.json()["status"] == "in_progress"
        cannot_delete_assigned = await client.delete(
            f"/api/v1/requests/{request['id']}",
            headers=authorization(tenant_tokens["accessToken"]),
        )
        assert cannot_delete_assigned.status_code == 409

        image_buffer = BytesIO()
        Image.new("RGB", (4, 4), color="red").save(image_buffer, format="JPEG")
        completed = await client.post(
            f"/api/v1/requests/{request['id']}/photo-reports",
            headers=authorization(master_tokens["accessToken"]),
            params={"expectedVersion": 2},
            files={"file": ("report.jpg", image_buffer.getvalue(), "image/jpeg")},
        )
        assert completed.status_code == 200
        final_request = completed.json()
        assert final_request["status"] == "done"
        assert len(final_request["photoReports"]) == 1

        photo = final_request["photoReports"][0]
        assert photo["contentType"] == "image/webp"
        assert photo["sizeBytes"] < len(image_buffer.getvalue())
        downloaded = await client.get(
            photo["fileUrl"],
            headers=authorization(master_tokens["accessToken"]),
        )
        assert downloaded.status_code == 200
        assert downloaded.headers["content-type"] == "image/webp"
        with Image.open(BytesIO(downloaded.content)) as full_image:
            assert full_image.format == "WEBP"
            assert full_image.size == (4, 4)
        thumbnail = await client.get(
            photo["thumbnailUrl"],
            headers=authorization(master_tokens["accessToken"]),
        )
        assert thumbnail.status_code == 200
        assert thumbnail.headers["content-type"] == "image/webp"

        summary = await client.get(
            "/api/v1/dashboard/summary",
            headers=authorization(director_tokens["accessToken"]),
        )
        assert summary.status_code == 200
        assert summary.json()["total"] == 1
        assert summary.json()["done"] == 1

        denied_summary = await client.get(
            "/api/v1/dashboard/summary",
            headers=authorization(tenant_tokens["accessToken"]),
        )
        assert denied_summary.status_code == 403

        detail = await client.get(
            f"/api/v1/requests/{request['id']}",
            headers=authorization(admin_tokens["accessToken"]),
        )
        assert detail.status_code == 200
        assert [event["eventType"] for event in detail.json()["events"]] == [
            "request.created",
            "request.assigned",
            "request.completed",
        ]

        changes = await client.get(
            "/api/v1/sync/changes",
            headers=authorization(director_tokens["accessToken"]),
        )
        assert changes.status_code == 200
        assert [item["id"] for item in changes.json()["items"]] == [request["id"]]
        assert changes.json()["nextCursor"]

        master_profile = await client.get(
            "/api/v1/me",
            headers=authorization(master_tokens["accessToken"]),
        )
        assigned_request_payload = {
            "tenantId": str(ids["shop_id"]),
            "categoryId": str(ids["category_id"]),
            "comment": "Назначение администратором",
            "clientRequestId": str(uuid4()),
        }
        assigned_request = await client.post(
            "/api/v1/requests",
            headers={
                **authorization(tenant_tokens["accessToken"]),
                "Idempotency-Key": assigned_request_payload["clientRequestId"],
            },
            json=assigned_request_payload,
        )
        assert assigned_request.status_code == 201
        assigned_by_admin = await client.post(
            f"/api/v1/requests/{assigned_request.json()['id']}/assign",
            headers=authorization(admin_tokens["accessToken"]),
            json={"masterId": master_profile.json()["id"], "expectedVersion": 1},
        )
        assert assigned_by_admin.status_code == 200, assigned_by_admin.text
        assert assigned_by_admin.json()["assignedTo"] == master_profile.json()["id"]
        assert assigned_by_admin.json()["status"] == "in_progress"

        deletable_payload = {
            "tenantId": str(ids["shop_id"]),
            "categoryId": str(ids["category_id"]),
            "comment": "Ошибочная заявка",
            "clientRequestId": str(uuid4()),
        }
        deletable = await client.post(
            "/api/v1/requests",
            headers={
                **authorization(tenant_tokens["accessToken"]),
                "Idempotency-Key": deletable_payload["clientRequestId"],
            },
            json=deletable_payload,
        )
        assert deletable.status_code == 201
        attached_to_deleted = await client.post(
            f"/api/v1/requests/{deletable.json()['id']}/photos",
            headers=authorization(tenant_tokens["accessToken"]),
            files={"file": ("request.jpg", image_buffer.getvalue(), "image/jpeg")},
        )
        assert attached_to_deleted.status_code == 200
        photo_directory = (
            Path(get_settings().upload_dir)
            / str(ids["organization_id"])
            / deletable.json()["id"]
        )
        assert len(list(photo_directory.glob("*.webp"))) == 2
        deleted = await client.delete(
            f"/api/v1/requests/{deletable.json()['id']}",
            headers=authorization(tenant_tokens["accessToken"]),
        )
        assert deleted.status_code == 204
        assert not list(photo_directory.glob("*.webp"))
        missing_after_delete = await client.get(
            f"/api/v1/requests/{deletable.json()['id']}",
            headers=authorization(tenant_tokens["accessToken"]),
        )
        assert missing_after_delete.status_code == 404

        deactivated = await client.patch(
            f"/api/v1/categories/{ids['category_id']}",
            headers=authorization(admin_tokens["accessToken"]),
            json={"isActive": False},
        )
        assert deactivated.status_code == 200
        assert deactivated.json()["isActive"] is False
        active_categories = await client.get(
            "/api/v1/categories",
            headers=authorization(tenant_tokens["accessToken"]),
        )
        assert {category["name"] for category in active_categories.json()} == {
            "Электрика"
        }


@pytest.mark.anyio
async def test_tenant_can_attach_photos_and_reopen_completed_request(
    api_context: dict[str, object],
) -> None:
    ids = api_context["ids"]
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://test",
    ) as client:
        tenant_tokens = await login(client, "tenant")
        master_tokens = await login(client, "master")
        request_payload = {
            "tenantId": str(ids["shop_id"]),
            "categoryId": str(ids["category_id"]),
            "comment": "Не работает освещение",
            "clientRequestId": str(uuid4()),
        }
        created = await client.post(
            "/api/v1/requests",
            headers={
                **authorization(tenant_tokens["accessToken"]),
                "Idempotency-Key": request_payload["clientRequestId"],
            },
            json=request_payload,
        )
        assert created.status_code == 201
        request_id = created.json()["id"]

        image_buffer = BytesIO()
        Image.new("RGB", (4, 4), color="blue").save(image_buffer, format="JPEG")
        image = image_buffer.getvalue()
        too_many_photos = await client.post(
            f"/api/v1/requests/{request_id}/photos",
            headers=authorization(tenant_tokens["accessToken"]),
            files=[
                ("files", (f"photo-{index}.jpg", image, "image/jpeg"))
                for index in range(4)
            ],
        )
        assert too_many_photos.status_code == 422
        photo_files = [
            ("files", ("front.jpg", image, "image/jpeg")),
            ("files", ("detail.jpg", image, "image/jpeg")),
        ]
        attached = await client.post(
            f"/api/v1/requests/{request_id}/photos",
            headers=authorization(tenant_tokens["accessToken"]),
            params={"expectedVersion": 1},
            files=photo_files,
        )
        assert attached.status_code == 200, attached.text
        assert len(attached.json()["photoReports"]) == 2
        assert attached.json()["version"] == 2

        assigned = await client.post(
            f"/api/v1/requests/{request_id}/assign",
            headers=authorization(master_tokens["accessToken"]),
            json={"expectedVersion": 2},
        )
        assert assigned.status_code == 200, assigned.text
        assert assigned.json()["assignedToName"] == "Master"
        assert len(assigned.json()["photoReports"]) == 2

        completion_files = [
            ("files", ("work-1.jpg", image, "image/jpeg")),
            ("files", ("work-2.jpg", image, "image/jpeg")),
            ("files", ("work-3.jpg", image, "image/jpeg")),
        ]
        completed = await client.post(
            f"/api/v1/requests/{request_id}/photo-reports",
            headers=authorization(master_tokens["accessToken"]),
            params={"expectedVersion": 3},
            data={"comment": "Заменил лампы, проверил питание."},
            files=completion_files,
        )
        assert completed.status_code == 200, completed.text
        assert completed.json()["status"] == "done"
        assert len(completed.json()["photoReports"]) == 5

        reopened = await client.post(
            f"/api/v1/requests/{request_id}/reopen",
            headers=authorization(tenant_tokens["accessToken"]),
            json={"comment": "Свет снова не работает, проверьте соединение."},
        )
        assert reopened.status_code == 200, reopened.text
        assert reopened.json()["status"] == "in_progress"
        assert reopened.json()["assignedToName"] == "Master"
        assert reopened.json()["completedAt"] is None

        second_completion = await client.post(
            f"/api/v1/requests/{request_id}/photo-reports",
            headers=authorization(master_tokens["accessToken"]),
            params={"expectedVersion": reopened.json()["version"]},
            data={"comment": "Исправил соединение."},
            files={"file": ("work-again.jpg", image, "image/jpeg")},
        )
        assert second_completion.status_code == 200, second_completion.text
        assert len(second_completion.json()["photoReports"]) == 6
        assert second_completion.json()["assignedToName"] == "Master"

        detail = await client.get(
            f"/api/v1/requests/{request_id}",
            headers=authorization(tenant_tokens["accessToken"]),
        )
        assert detail.status_code == 200
        events = detail.json()["events"]
        assert [event["eventType"] for event in events] == [
            "request.created",
            "request.photos_added",
            "request.assigned",
            "request.completed",
            "request.reopened",
            "request.completed",
        ]
        assert events[0]["details"]["comment"] == "Не работает освещение"
        assert events[3]["details"]["comment"] == "Заменил лампы, проверил питание."
        assert events[4]["details"]["comment"] == "Свет снова не работает, проверьте соединение."
        assert events[5]["details"]["comment"] == "Исправил соединение."
        assert all(event["actorName"] for event in events)
