"""User/category integrity at the HTTP boundary, rolled back by shared fixtures."""

import uuid

import pytest
from sqlalchemy import update

from app.models.usuario import Usuario


@pytest.mark.parametrize("method", ["post", "patch"])
@pytest.mark.parametrize("role", ["OWNER", "admin", "", 1, None])
async def test_invalid_role(client, as_user, admin_user, method, role):
    as_user(admin_user)
    path = "/api/v1/users"
    body = {"rol": role}
    if method == "post":
        body.update(nombre="Prueba", email="invalid-role@test.dev", password="Test12345!")
    else:
        path += f"/{admin_user.id}"
    response = await getattr(client, method)(path, json=body)
    assert response.status_code == 422
    assert response.json()["type"] == "validation_error"


async def test_duplicate_email(client, as_user, admin_user):
    as_user(admin_user)
    response = await client.post(
        "/api/v1/users",
        json={"nombre": "Duplicado", "email": admin_user.email, "password": "Test12345!"},
    )
    assert response.status_code == 409
    assert response.json()["type"] == "conflict"


async def test_duplicate_category_create_and_rename(client, as_user, admin_user):
    as_user(admin_user)
    name = uuid.uuid4().hex
    first = await client.post("/api/v1/categories", json={"nombre": name})
    assert first.status_code == 201
    duplicate = await client.post("/api/v1/categories", json={"nombre": name})
    assert duplicate.status_code == 409
    assert duplicate.json()["type"] == "conflict"
    second = await client.post("/api/v1/categories", json={"nombre": uuid.uuid4().hex})
    renamed = await client.patch(
        f"/api/v1/categories/{second.json()['data']['id']}", json={"nombre": name}
    )
    assert renamed.status_code == 409
    assert renamed.json()["type"] == "conflict"
    unchanged = await client.patch(
        f"/api/v1/categories/{first.json()['data']['id']}", json={"nombre": name}
    )
    assert unchanged.status_code == 200


@pytest.mark.parametrize("body", [{"activo": False}, {"rol": "OPERATOR"}, {"rol": "VIEWER"}, None])
async def test_admin_cannot_remove_self(client, as_user, admin_user, body):
    as_user(admin_user)
    path = f"/api/v1/users/{admin_user.id}"
    response = await client.delete(path) if body is None else await client.patch(path, json=body)
    assert response.status_code == 409
    assert response.json()["type"] == "conflict"


@pytest.mark.parametrize("body", [{"activo": False}, {"rol": "VIEWER"}, None])
async def test_last_active_admin(client, as_user, admin_user, uow, body):
    # Only the outer test transaction sees these changes; existing dev rows roll back.
    await uow.session.execute(
        update(Usuario).where(Usuario.id != admin_user.id).values(activo=False)
    )
    await uow.commit()
    # Exercise the last-admin rule independently of the self-protection rule.
    as_user(Usuario(id=uuid.uuid4(), rol="ADMIN", email="actor@test.dev"))
    path = f"/api/v1/users/{admin_user.id}"
    response = await client.delete(path) if body is None else await client.patch(path, json=body)
    assert response.status_code == 409
    assert response.json()["type"] == "conflict"
    await uow.session.refresh(admin_user)
    assert admin_user.activo and admin_user.rol == "ADMIN"


@pytest.mark.parametrize("body", [{"activo": False}, {"rol": "VIEWER"}, None])
async def test_other_admin_can_be_removed(client, as_user, admin_user, operator_user, uow, body):
    operator_user.rol = "ADMIN"
    await uow.commit()
    as_user(admin_user)
    path = f"/api/v1/users/{operator_user.id}"
    response = await client.delete(path) if body is None else await client.patch(path, json=body)
    assert response.status_code == (204 if body is None else 200)
    await uow.session.refresh(operator_user)
    assert not operator_user.activo or operator_user.rol == "VIEWER"
