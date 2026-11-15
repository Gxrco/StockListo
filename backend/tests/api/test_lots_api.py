"""Lot metadata, reservation and role contracts."""

import uuid
from datetime import date, timedelta
from decimal import Decimal

import pytest
import pytest_asyncio

from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.producto import Producto


@pytest_asyncio.fixture
async def lot(uow):
    category = Categoria(nombre=f"Lots {uuid.uuid4()}")
    await uow.categorias.add(category)
    product = Producto(codigo=str(uuid.uuid4()), nombre="Lots", id_categoria=category.id)
    await uow.productos.add(product)
    lot = Lote(
        id_producto=product.id,
        cantidad_inicial=10,
        cantidad_actual=10,
        costo_unitario=Decimal("2"),
        costo_total=Decimal("20"),
    )
    await uow.lotes.add(lot)
    await uow.commit()
    return lot


@pytest.mark.parametrize(
    "field", ["cantidadActual", "cantidadInicial", "costoUnitario", "costoTotal", "unidadesPorCaja"]
)
async def test_lot_immutable_fields(client, as_user, admin_user, lot, field):
    as_user(admin_user)
    response = await client.patch(
        f"/api/v1/products/{lot.id_producto}/lots/{lot.id}", json={field: 1}
    )
    assert response.status_code == 422


async def test_live_reservations_and_fefo(client, as_user, admin_user, lot, redis_client, uow):
    as_user(admin_user)
    url = f"/api/v1/products/{lot.id_producto}/lots/{lot.id}"
    await redis_client.hset(f"reserva:lote:{lot.id}", mapping={"live": 2, "stale": 4})
    await redis_client.set("cart:live:meta", "present")
    response = await client.patch(url, json={"activo": False})
    assert response.status_code == 409
    assert "1 carrito" in response.json()["detail"]
    await redis_client.delete("cart:live:meta")
    response = await client.patch(url, json={"activo": False})
    assert response.status_code == 200
    assert response.json()["data"]["estadoLote"] == "INACTIVO"
    assert not await uow.lotes.list_active_for_product(lot.id_producto)
    response = await client.patch(
        url,
        json={"activo": True, "fechaVencimiento": (date.today() - timedelta(days=1)).isoformat()},
    )
    assert response.json()["data"]["estadoLote"] == "VENCIDO"
    response = await client.get(f"/api/v1/products/{lot.id_producto}/lots?include=all")
    assert len(response.json()["data"]) == 1
    assert isinstance(response.json()["data"][0]["costoUnitario"], str)


async def test_roles_and_product_patch(
    client, as_user, admin_user, operator_user, viewer_user, lot
):
    product_url = f"/api/v1/products/{lot.id_producto}"
    for user in (operator_user, viewer_user):
        as_user(user)
        assert (await client.get(f"{product_url}/lots?include=all")).status_code == 200
        assert (
            await client.patch(f"{product_url}/lots/{lot.id}", json={"activo": False})
        ).status_code == 403
    as_user(operator_user)
    assert (await client.patch(product_url, json={"activo": True})).status_code == 403
    as_user(admin_user)
    assert (
        await client.patch(product_url, json={"idCategoria": str(uuid.uuid4())})
    ).status_code == 404
    assert (await client.patch(product_url, json={"activo": False})).json()["data"][
        "activo"
    ] is False
    assert (await client.patch(product_url, json={"activo": True})).json()["data"]["activo"] is True


async def test_get_product_by_id_serializes_categoria(client, as_user, viewer_user, lot):
    # Regression: the category relationship used to lazy-load during serialization
    # and fail with MissingGreenlet (500).
    as_user(viewer_user)
    response = await client.get(f"/api/v1/products/{lot.id_producto}")
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["id"] == str(lot.id_producto)
    assert data["categoria"]["nombre"].startswith("Lots ")
