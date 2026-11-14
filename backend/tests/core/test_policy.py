from dataclasses import replace
from decimal import Decimal

import pytest

from app.core.policy import POLICY_CACHE_KEY, SystemPolicy, load_policy, needs_authorization


@pytest.mark.parametrize("role", ["ADMIN", "OPERATOR", "VIEWER"])
@pytest.mark.parametrize("toggle", [False, True])
@pytest.mark.parametrize("units", [499, 500, 501])
@pytest.mark.parametrize("amount", [Decimal("9999.99"), Decimal("10000"), Decimal("10000.01")])
def test_authorization_truth_table(role, toggle, units, amount):
    policy = replace(
        SystemPolicy(), requerir_auth_despacho=toggle, requerir_auth_ingreso_operador=toggle
    )
    assert needs_authorization(role, "DESPACHO", units, amount, policy) == (
        (role != "ADMIN" and toggle) or units >= 500 or amount >= Decimal("10000")
    )
    assert needs_authorization(role, "INGRESO", units, amount, policy) == (
        role != "ADMIN" and toggle
    )


async def test_patch_invalidates_policy(uow, client, as_user, admin_user, redis_client):
    as_user(admin_user)
    await load_policy(uow)
    assert await redis_client.exists(POLICY_CACHE_KEY)
    response = await client.patch("/api/v1/config", json={"alertasStockActivas": False})
    assert response.status_code == 200
    assert not await redis_client.exists(POLICY_CACHE_KEY)
    cfg = await uow.config.get_or_create()
    await uow.session.refresh(cfg)
    assert not (await load_policy(uow)).alertas_stock_activas
