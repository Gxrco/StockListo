"""Admin password resets preserve user integrity and invalidate refresh sessions."""

import pytest

from app.core.security import decode_token, verify_password


async def test_password_reset_changes_login_and_revokes_all_refresh_tokens(
    client, as_user, admin_user, operator_user, uow
):
    old_password = "Test1234!"
    new_password = "NuevaClave123!"
    tokens = []
    for _ in range(2):
        login = await client.post(
            "/api/v1/auth/login", json={"email": operator_user.email, "password": old_password}
        )
        assert login.status_code == 200
        tokens.append(login.json()["refreshToken"])

    as_user(admin_user)
    response = await client.patch(
        f"/api/v1/users/{operator_user.id}", json={"password": new_password}
    )
    assert response.status_code == 200
    assert "password" not in response.json()["data"]
    await uow.session.refresh(operator_user)
    assert operator_user.hashed_password != new_password
    assert verify_password(new_password, operator_user.hashed_password)
    assert operator_user.activo and operator_user.rol == "OPERATOR"

    for token in tokens:
        stored = await uow.refresh_tokens.find_by_jti(decode_token(token)["jti"])
        assert stored is not None and stored.revoked
        refresh = await client.post("/api/v1/auth/refresh", json={"refreshToken": token})
        assert refresh.status_code == 401

    old_login = await client.post(
        "/api/v1/auth/login", json={"email": operator_user.email, "password": old_password}
    )
    assert old_login.status_code == 401
    new_login = await client.post(
        "/api/v1/auth/login", json={"email": operator_user.email, "password": new_password}
    )
    assert new_login.status_code == 200


@pytest.mark.parametrize("password", ["short", "123456789", "", " " * 10, None])
async def test_invalid_reset_password(client, as_user, admin_user, operator_user, uow, password):
    as_user(admin_user)
    original_hash = operator_user.hashed_password
    response = await client.patch(f"/api/v1/users/{operator_user.id}", json={"password": password})
    assert response.status_code == 422
    assert response.json()["type"] == "validation_error"
    await uow.session.refresh(operator_user)
    assert operator_user.hashed_password == original_hash


@pytest.mark.parametrize("role", ["OPERATOR", "VIEWER"])
async def test_non_admin_cannot_reset_password(
    client, as_user, admin_user, operator_user, viewer_user, role, uow
):
    actor = operator_user if role == "OPERATOR" else viewer_user
    as_user(actor)
    original_hash = admin_user.hashed_password
    response = await client.patch(
        f"/api/v1/users/{admin_user.id}", json={"password": "NuevaClave123!"}
    )
    assert response.status_code == 403
    await uow.session.refresh(admin_user)
    assert admin_user.hashed_password == original_hash


@pytest.mark.parametrize("change", [{"activo": False}, {"rol": "VIEWER"}])
async def test_password_reset_cannot_bypass_self_protection(
    client, as_user, admin_user, uow, change
):
    as_user(admin_user)
    original_hash = admin_user.hashed_password
    response = await client.patch(
        f"/api/v1/users/{admin_user.id}", json={"password": "NuevaClave123!", **change}
    )
    assert response.status_code == 409
    await uow.session.refresh(admin_user)
    assert admin_user.hashed_password == original_hash
