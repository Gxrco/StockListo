"""Checkout links the queued request; direct dispatches need only their note."""

import uuid
from decimal import Decimal

import pytest

from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.producto import Producto


@pytest.mark.parametrize("queued", [True, False])
async def test_checkout_request_link(client, uow, as_user, operator_user, admin_user, queued):
    category = await uow.categorias.add(Categoria(nombre=f"Checkout {uuid.uuid4().hex}"))
    product = await uow.productos.add(
        Producto(
            codigo=uuid.uuid4().hex,
            nombre="Producto de despacho",
            id_categoria=category.id,
            stock_actual=10,
            stock_minimo=0,
        )
    )
    await uow.lotes.add(
        Lote(
            id_producto=product.id,
            cantidad_inicial=10,
            cantidad_actual=10,
            unidades_por_caja=1,
            costo_total=Decimal("12.50"),
            costo_unitario=Decimal("1.25"),
        )
    )
    await uow.commit()
    user = operator_user if queued else admin_user
    as_user(user)
    created = await client.post("/api/v1/dispatch-carts")
    assert created.status_code == 201
    cart_id = created.json()["data"]["cartId"]
    added = await client.post(
        f"/api/v1/dispatch-carts/{cart_id}/items",
        json={"productId": str(product.id), "cantidad": 2},
    )
    assert added.status_code == 201
    checkout = await client.post(
        f"/api/v1/dispatch-carts/{cart_id}/checkout", json={"destino": "Clínica"}
    )
    assert checkout.status_code == 200
    result = checkout.json()["data"]
    assert result["requiresAuthorization"] is queued
    assert isinstance(result["totalCosto"], str)
    assert Decimal(result["totalCosto"]) == Decimal("2.50")
    note = await uow.despachos.get(uuid.UUID(result["despachoId"]))
    assert note.id_usuario == user.id
    assert note.destino == "Clínica"
    if queued:
        request = await uow.solicitudes.get(uuid.UUID(result["solicitudId"]))
        assert request is not None
        assert request.id_despacho == note.id
        assert str(request.id_alerta) == result["alertaId"]
        assert request.id_usuario_solicitante == user.id
        assert request.estado == "PENDIENTE"
        assert note.estado == "PENDIENTE"
    else:
        assert result.get("solicitudId") is None
        assert note.estado == "EJECUTADO"
    await uow.session.refresh(product)
    assert product.stock_actual == (10 if queued else 8)
