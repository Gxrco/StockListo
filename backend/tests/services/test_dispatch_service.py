"""Dispatch reservations, presentation conversion and SQL serialization."""

from __future__ import annotations

import asyncio
import json
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest

from app.core.clock import load_business_tz
from app.core.problems import Problem
from app.core.redis import get_redis
from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.producto import Producto
from app.models.usuario import Usuario
from app.services.dispatch_service import CART_TTL, DispatchService


async def seed(uow, lots):
    categoria = await uow.categorias.add(Categoria(nombre=f"Despacho {uuid.uuid4().hex}"))
    producto = await uow.productos.add(
        Producto(
            codigo=uuid.uuid4().hex,
            nombre="Producto despacho",
            id_categoria=categoria.id,
            stock_actual=sum(qty for qty, _, _ in lots),
            stock_minimo=0,
        )
    )
    rows = []
    for qty, pack, days in lots:
        rows.append(
            await uow.lotes.add(
                Lote(
                    id_producto=producto.id,
                    cantidad_inicial=qty,
                    cantidad_actual=qty,
                    unidades_por_caja=pack,
                    costo_total=Decimal(qty),
                    costo_unitario=Decimal("1"),
                    fecha_vencimiento=date.today() + timedelta(days=days)
                    if days is not None
                    else None,
                )
            )
        )
    await uow.commit()
    return producto, rows


async def cart(service, user):
    return (await service.create_cart(user.id))["cartId"]


async def add(service, cart_id, producto, user, cantidad, unit="unidad"):
    return await service.add_item(cart_id, producto.id, cantidad, unit, user.id)


async def test_fefo_skips_expired(uow, admin_user):
    producto, lots = await seed(uow, [(10, 1, 8), (10, 1, -1), (10, 1, 2), (10, 1, 5)])
    service = DispatchService(uow)
    item = await add(service, await cart(service, admin_user), producto, admin_user, 25)
    assert [(lot["loteId"], lot["cantidad"]) for lot in item["lotes"]] == [
        (str(lots[2].id), 10),
        (str(lots[3].id), 10),
        (str(lots[0].id), 5),
    ]


async def test_reservations_atomic_across_carts_and_same_cart(uow, admin_user, monkeypatch):
    producto, lots = await seed(uow, [(10, 1, None)])
    service = DispatchService(uow)
    first, second = await cart(service, admin_user), await cart(service, admin_user)

    # The default UoW has one connection: cache the read here so only Redis
    # operations race, rather than executing concurrent SQL on one session.
    async def available_lots(producto_id, *, today):
        return lots

    tz = await load_business_tz(uow.session)
    monkeypatch.setattr(
        "app.services.dispatch_service.load_business_tz", AsyncMock(return_value=tz)
    )
    monkeypatch.setattr(uow.lotes, "list_active_for_product", available_lots)
    results = await asyncio.gather(
        add(service, first, producto, admin_user, 6),
        add(service, second, producto, admin_user, 6),
        return_exceptions=True,
    )
    assert sum(isinstance(result, dict) for result in results) == 1
    failure = next(result for result in results if isinstance(result, Problem))
    assert failure.type == "out_of_stock"
    winner = first if isinstance(results[0], dict) else second
    await add(service, winner, producto, admin_user, 4)
    assert await get_redis().hget(f"reserva:lote:{lots[0].id}", winner) == "10"


@pytest.mark.parametrize("release", ["remove", "delete", "checkout"])
async def test_release_returns_capacity(uow, operator_user, release):
    producto, lots = await seed(uow, [(10, 1, None)])
    service = DispatchService(uow)
    first = await cart(service, operator_user)
    item = await add(service, first, producto, operator_user, 6)
    await add(service, first, producto, operator_user, 4)
    if release == "remove":
        await service.remove_item(first, item["lineId"], operator_user.id)
        remaining = await get_redis().hget(f"reserva:lote:{lots[0].id}", first)
        assert remaining == "4"
        quantity = 6
    elif release == "delete":
        await service.delete_cart(first, operator_user.id)
        quantity = 10
    else:
        result = await service.checkout(first, operator_user.id, "OPERATOR")
        assert result["requiresAuthorization"]
        quantity = 10
    second = await cart(service, operator_user)
    await add(service, second, producto, operator_user, quantity)


async def test_expired_meta_stops_reservation_counting(uow, admin_user):
    producto, lots = await seed(uow, [(10, 1, None)])
    service = DispatchService(uow)
    first = await cart(service, admin_user)
    await add(service, first, producto, admin_user, 10)
    await get_redis().pexpire(f"cart:{first}:meta", 1)
    await asyncio.sleep(0.02)
    assert await get_redis().hget(f"reserva:lote:{lots[0].id}", first) == "10"
    await add(service, await cart(service, admin_user), producto, admin_user, 10)


async def test_boxes_use_each_lots_packaging_and_refresh_ttls(uow, admin_user):
    producto, _ = await seed(uow, [(25, 25, 1), (24, 12, 2)])
    service = DispatchService(uow)
    cart_id = await cart(service, admin_user)
    await get_redis().expire(f"cart:{cart_id}:meta", 5)
    item = await add(service, cart_id, producto, admin_user, 3, "caja")
    assert item["cantidadSolicitada"] == 3
    assert item["cantidad"] == 49
    assert [
        (lot["cantidad"], lot["unidadesPorCaja"], lot["cantidadPresentacion"])
        for lot in item["lotes"]
    ] == [(25, 25, 1), (24, 12, 2)]
    for key in service._cart_keys(cart_id):
        assert CART_TTL - 2 <= await get_redis().ttl(key) <= CART_TTL


@pytest.mark.parametrize("method", ["get", "add", "remove", "delete", "checkout"])
async def test_cart_endpoints_enforce_ownership(
    uow, client, as_user, admin_user, operator_user, method
):
    producto, _ = await seed(uow, [(10, 1, None)])
    service = DispatchService(uow)
    cart_id = await cart(service, admin_user)
    as_user(operator_user)
    path = f"/api/v1/dispatch-carts/{cart_id}"
    if method == "get":
        response = await client.get(path)
    elif method == "add":
        response = await client.post(
            path + "/items", json={"productId": str(producto.id), "cantidad": 1, "unit": "unidad"}
        )
    elif method == "remove":
        response = await client.delete(path + "/items/missing")
    elif method == "delete":
        response = await client.delete(path)
    else:
        response = await client.post(path + "/checkout")
    assert response.status_code == 403
    assert response.json()["type"] == "forbidden"
    as_user(admin_user)
    assert (await client.get(path)).status_code == 200


def old_payload(producto, lote, user):
    return {
        "usuarioId": str(user.id),
        "totalUnidades": 10,
        "totalCosto": "10.0000",
        "items": [
            {
                "lineId": str(uuid.uuid4()),
                "productoId": str(producto.id),
                "productoNombre": producto.nombre,
                "cantidad": 10,
                "unit": "unidad",
                "lotes": [{"loteId": str(lote.id), "cantidad": 10, "costoUnitario": "1.0000"}],
                "expiresAt": 0,
            }
        ],
    }


async def test_old_payload_replays(uow, admin_user):
    producto, lots = await seed(uow, [(10, 1, None)])
    result = await DispatchService(uow).execute_from_payload(
        old_payload(producto, lots[0], admin_user), admin_user.id
    )
    assert result["totalUnidades"] == 10
    await uow.session.refresh(lots[0])
    await uow.session.refresh(producto)
    assert lots[0].cantidad_actual == producto.stock_actual == 0


async def test_concurrent_checkouts_serialize(two_sessions):
    first, second = two_sessions
    async with first() as uow:
        user = await uow.usuarios.add(
            Usuario(
                nombre="Concurrente",
                email=f"{uuid.uuid4().hex}@test.dev",
                hashed_password="unused",
                rol="ADMIN",
                activo=True,
            )
        )
        producto, lots = await seed(uow, [(10, 1, None)])
        payload = old_payload(producto, lots[0], user)
        service = DispatchService(uow)
        carts = [await cart(service, user), await cart(service, user)]
        # Two previously captured carts (e.g. before reservations expired) still
        # compete at SQL checkout. Redis alone cannot establish this invariant.
        for cart_id in carts:
            item = payload["items"][0]
            await get_redis().hset(f"cart:{cart_id}:items", item["lineId"], json.dumps(item))
        user_id, lot_id, product_id = user.id, lots[0].id, producto.id

    async def checkout(factory, cart_id):
        async with factory() as uow:
            try:
                return await DispatchService(uow).checkout(cart_id, user_id, "ADMIN")
            except Problem as exc:
                await uow.rollback()
                return exc.type

    results = await asyncio.wait_for(
        asyncio.gather(checkout(first, carts[0]), checkout(second, carts[1])), timeout=10
    )
    assert sum(isinstance(result, dict) for result in results) == 1
    assert "out_of_stock" in results
    async with first() as uow:
        assert (await uow.lotes.find_by_id(lot_id)).cantidad_actual == 0
        assert (await uow.productos.find_by_id(product_id)).stock_actual == 0


@pytest.mark.parametrize("cantidad,unit", [(0, "unidad"), (-1, "unidad"), (1, "otro")])
async def test_request_validation(client, as_user, admin_user, cantidad, unit):
    as_user(admin_user)
    response = await client.post(
        f"/api/v1/dispatch-carts/{uuid.uuid4()}/items",
        json={"productId": str(uuid.uuid4()), "cantidad": cantidad, "unit": unit},
    )
    assert response.status_code == 422


async def test_admin_can_edit_another_users_cart(uow, admin_user, operator_user):
    producto, _ = await seed(uow, [(10, 1, None)])
    service = DispatchService(uow)
    cart_id = await cart(service, operator_user)
    item = await service.add_item(cart_id, producto.id, 1, "unidad", admin_user.id, "ADMIN")
    await service.remove_item(cart_id, item["lineId"], admin_user.id, "ADMIN")
    await service.delete_cart(cart_id, admin_user.id, "ADMIN")


async def test_admin_checkout_releases_reservation(uow, admin_user):
    producto, lots = await seed(uow, [(10, 1, None)])
    service = DispatchService(uow)
    cart_id = await cart(service, admin_user)
    await add(service, cart_id, producto, admin_user, 6)
    await service.checkout(cart_id, admin_user.id, "ADMIN")
    assert await get_redis().hget(f"reserva:lote:{lots[0].id}", cart_id) is None
    assert not await get_redis().exists(*service._cart_keys(cart_id))
    await add(service, await cart(service, admin_user), producto, admin_user, 4)


async def test_failed_allocation_leaves_no_partial_reservations(uow, admin_user):
    producto, lots = await seed(uow, [(5, 1, 1), (5, 1, 2)])
    service = DispatchService(uow)
    cart_id = await cart(service, admin_user)
    with pytest.raises(Problem) as failure:
        await add(service, cart_id, producto, admin_user, 11)
    assert failure.value.type == "out_of_stock"
    for lote in lots:
        assert await get_redis().hget(f"reserva:lote:{lote.id}", cart_id) is None
    assert (await service.get_cart(cart_id, admin_user.id))["items"] == []


async def test_operator_detail_fits_and_payload_keeps_full_list(uow, operator_user):
    producto, _ = await seed(uow, [(10, 1, None)])
    producto.nombre = "N" * 200
    await uow.commit()
    service = DispatchService(uow)
    cart_id = await cart(service, operator_user)
    for _ in range(4):
        await add(service, cart_id, producto, operator_user, 1)
    result = await service.checkout(cart_id, operator_user.id, "OPERATOR")
    alerta = await uow.alertas.find_by_id(uuid.UUID(result["alertaId"]))
    assert len(alerta.detalle) == 500
    payload = await uow.solicitudes.payload_for_alert(alerta.id)
    assert len(payload["items"]) == 4
    assert len(payload["productoNombre"]) > 500


async def test_cart_expiry_tracks_meta_ttl_and_add_refresh(uow, admin_user):
    producto, _ = await seed(uow, [(10, 1, None)])
    service = DispatchService(uow)
    cart_id = await cart(service, admin_user)
    now = datetime.now(UTC).timestamp()
    initial = await service.get_cart(cart_id, admin_user.id)
    assert now < initial["expiresAt"] <= datetime.now(UTC).timestamp() + CART_TTL
    # Age the reservation without sleeping for the stock lock duration.
    await get_redis().expire(f"cart:{cart_id}:meta", CART_TTL - 5)
    aged = await service.get_cart(cart_id, admin_user.id)
    item = await add(service, cart_id, producto, admin_user, 1)
    refreshed = await service.get_cart(cart_id, admin_user.id)
    assert refreshed["expiresAt"] > aged["expiresAt"] + 4
    assert item["expiresAt"] > aged["expiresAt"] + 4


@pytest.mark.parametrize("ttl", [-2, -1])
async def test_cart_missing_or_persistent_meta_is_not_found(uow, admin_user, ttl):
    service = DispatchService(uow)
    cart_id = await cart(service, admin_user)
    key = f"cart:{cart_id}:meta"
    if ttl == -2:
        await get_redis().delete(key)
    else:
        await get_redis().persist(key)
    with pytest.raises(Problem) as error:
        await service.get_cart(cart_id, admin_user.id)
    assert error.value.type == "not_found"
