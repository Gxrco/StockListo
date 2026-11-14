"""Stable timestamp/id paging preserves every row and its full-ledger balance."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from httpx import AsyncClient

from app.db.uow import AsyncUnitOfWork
from app.models.categoria import Categoria
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.models.usuario import Usuario


async def test_kardex_tied_dispatch_and_opening_balance(
    uow: AsyncUnitOfWork,
    client: AsyncClient,
    as_user: Callable,
    viewer_user: Usuario,
) -> None:
    category = await uow.categorias.add(Categoria(nombre=f"Kardex-{uuid.uuid4()}"))
    product = await uow.productos.add(
        Producto(
            codigo=f"K-{uuid.uuid4()}",
            nombre="Kardex test",
            unidad_base="unidad",
            stock_actual=14,
            stock_minimo=0,
            costo_promedio_ponderado=Decimal("2.1234"),
            id_categoria=category.id,
        )
    )
    start = datetime(2025, 1, 2, tzinfo=UTC)
    # Opening movement outside the date filter, then an ingress and a three-lot
    # dispatch sharing one timestamp. Deterministic UUIDs define the tie order.
    movements = []
    for index, (offset, quantity) in enumerate([(-1, 10), (0, 10), (1, -1), (1, -2), (1, -3)]):
        movement = MovimientoKardex(
            id=uuid.UUID(int=index + 1),
            id_producto=product.id,
            id_usuario=viewer_user.id,
            tipo="INGRESO" if quantity > 0 else "DESPACHO",
            cantidad=quantity,
            costo_unitario=Decimal("2.1234"),
            saldo_post_movimiento=0,
            referencia="multi-lot" if quantity < 0 else None,
            fecha_movimiento=start + timedelta(days=offset),
        )
        # Use unique ids while preserving deterministic ordering within this test.
        movement.id = uuid.UUID(int=(product.id.int >> 32 << 32) + index + 1)
        uow.session.add(movement)
        movements.append(movement)
    await uow.commit()
    as_user(viewer_user)
    url = f"/api/v1/kardex/products/{product.id}"
    params = {"from": start.isoformat(), "to": (start + timedelta(days=2)).isoformat()}
    response = await client.get(url, params={**params, "limit": 200})
    assert response.status_code == 200
    full = response.json()["data"]
    assert [row["saldo_calculado"] for row in full] == [20, 19, 17, 14]
    assert "fecha_movimiento" in full[0] and "fechaMovimiento" not in full[0]
    assert full[0]["costo_unitario"] == "2.1234"
    first = (await client.get(url, params={**params, "limit": 2})).json()
    assert first["meta"]["nextCursor"]
    second = (
        await client.get(url, params={**params, "limit": 2, "cursor": first["meta"]["nextCursor"]})
    ).json()
    assert first["data"] + second["data"] == full
    assert second["meta"]["nextCursor"] is None
    assert {row["id"] for row in full} == {str(m.id) for m in movements[1:]}
    # Legacy timestamp-only cursors still work with their original exclusive cutoff.
    legacy = await client.get(url, params={**params, "cursor": start.isoformat()})
    assert [row["saldo_calculado"] for row in legacy.json()["data"]] == [19, 17, 14]
    for query in (
        {"cursor": "broken"},
        {"limit": 0},
        {"from": "invalid"},
        {"from": "2026-01-01", "to": "2025-01-01"},
    ):
        response = await client.get(url, params=query)
        assert response.status_code == 422
        assert response.json()["type"] == "validation_error"
