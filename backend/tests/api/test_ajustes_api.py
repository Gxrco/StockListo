"""Adjustment endpoints and the shared authorization lifecycle."""

import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
import pytest_asyncio

from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.producto import Producto
from app.tasks.request_expiry import run_request_expiry


@pytest_asyncio.fixture
async def stock(uow):
    category = await uow.categorias.add(Categoria(nombre=str(uuid.uuid4())))
    product = await uow.productos.add(
        Producto(
            codigo=str(uuid.uuid4()),
            nombre="Prueba ajustes",
            id_categoria=category.id,
            stock_actual=5,
            stock_minimo=0,
            costo_promedio_ponderado=Decimal("2"),
        )
    )
    lot = await uow.lotes.add(
        Lote(
            id_producto=product.id,
            cantidad_inicial=10,
            cantidad_actual=5,
            costo_unitario=Decimal("2"),
            costo_total=Decimal("20"),
        )
    )
    await uow.commit()
    return product, lot


@pytest.mark.parametrize(
    "body",
    [
        {"cantidad": 0, "motivo": "CONTEO"},
        {"cantidad": 1, "motivo": "INVALIDO"},
        {"cantidad": 1.5, "motivo": "CONTEO"},
    ],
)
async def test_invalid_adjustment(client, as_user, admin_user, stock, body):
    as_user(admin_user)
    response = await client.post("/api/v1/ajustes", json={"loteId": str(stock[1].id), **body})
    assert response.status_code == 422
    assert response.headers["content-type"] == "application/problem+json"


async def test_viewer_forbidden_both_endpoints(client, as_user, viewer_user, stock):
    as_user(viewer_user)
    assert (
        await client.post(
            "/api/v1/ajustes", json={"loteId": str(stock[1].id), "cantidad": -1, "motivo": "CONTEO"}
        )
    ).status_code == 403
    assert (
        await client.post(
            "/api/v1/devoluciones",
            json={"despachoId": str(uuid.uuid4()), "lineaId": str(uuid.uuid4()), "cantidad": 1},
        )
    ).status_code == 403


async def queue(client, as_user, operator, lot):
    as_user(operator)
    response = await client.post(
        "/api/v1/ajustes",
        json={"loteId": str(lot.id), "cantidad": -2, "motivo": "DANO", "detalle": "Empaque roto"},
    )
    assert response.status_code == 201
    assert response.json()["data"]["requiresAuthorization"]
    return response.json()["data"]["alertaId"]


async def test_operator_detail_dashboard_and_approve(
    client, as_user, operator_user, admin_user, viewer_user, stock, uow
):
    product, lot = stock
    alert_id = await queue(client, as_user, operator_user, lot)
    mine = (await client.get("/api/v1/alerts/mine")).json()["data"]
    assert any(a["id"] == alert_id and a["tipo"] == "AJUSTE_PENDIENTE" for a in mine)
    detail = (await client.get(f"/api/v1/alerts/{alert_id}/detail")).json()["data"]
    assert detail["lineas"][0]["cantidad"] == -2
    assert Decimal(detail["lineas"][0]["costoUnitario"]) == 2
    assert detail["motivo"] == "DANO"
    as_user(viewer_user)
    assert (await client.get(f"/api/v1/alerts/{alert_id}/detail")).status_code == 403
    as_user(admin_user)
    assert (await client.post(f"/api/v1/alerts/{alert_id}/approve")).status_code == 200
    assert (await client.post(f"/api/v1/alerts/{alert_id}/approve")).status_code == 409
    await uow.session.refresh(product)
    await uow.session.refresh(lot)
    assert lot.cantidad_actual == product.stock_actual == 3


@pytest.mark.parametrize("action", ["cancel", "reject", "expire"])
async def test_nonexecution_lifecycle(
    client, as_user, operator_user, admin_user, stock, uow, action
):
    product, lot = stock
    alert_id = await queue(client, as_user, operator_user, lot)
    if action == "expire":
        alert = await uow.alertas.find_by_id(uuid.UUID(alert_id))
        alert.created_at = datetime.now(UTC) - timedelta(days=30)
        # Expiry reads the request row (single source of truth), not the inbox alert.
        (await uow.solicitudes.for_alert(alert.id)).created_at = alert.created_at
        await uow.commit()
        await run_request_expiry()
        expected = "VENCIDA"
    else:
        if action == "reject":
            as_user(admin_user)
        response = await client.post(
            f"/api/v1/alerts/{alert_id}/{action}", json={"motivo": "No procede"}
        )
        assert response.status_code == 200
        expected = "CANCELADA" if action == "cancel" else "RECHAZADA"
    alert = await uow.alertas.find_by_id(uuid.UUID(alert_id))
    await uow.session.refresh(alert)
    await uow.session.refresh(product)
    await uow.session.refresh(lot)
    assert alert.estado == expected
    assert product.stock_actual == lot.cantidad_actual == 5


async def test_return_queue_approval_and_remaining(
    client, as_user, operator_user, admin_user, stock, uow
):
    from app.models.despacho import Despacho, DespachoLinea

    product, lot = stock
    note = Despacho(
        estado="EJECUTADO",
        id_usuario=operator_user.id,
        destino="Prueba",
        total_unidades=5,
        total_costo=Decimal("10"),
    )
    await uow.despachos.add(note, [])
    line = DespachoLinea(
        id_despacho=note.id,
        id_producto=product.id,
        id_lote=lot.id,
        cantidad=5,
        cantidad_presentacion=5,
        unidad_presentacion="unidad",
        costo_unitario=Decimal("2"),
    )
    uow.session.add(line)
    await uow.commit()
    body = {
        "despachoId": str(note.id),
        "lineaId": str(line.id),
        "cantidad": 4,
        "motivo": "Sobrante",
    }
    as_user(operator_user)
    queued = await client.post("/api/v1/devoluciones", json=body)
    assert queued.status_code == 201
    alert_id = queued.json()["data"]["alertaId"]
    detail = (await client.get(f"/api/v1/alerts/{alert_id}/detail")).json()["data"]
    assert detail["lineas"][0]["cantidad"] == 4
    await uow.session.refresh(lot)
    assert lot.cantidad_actual == 5
    as_user(admin_user)
    assert (await client.post(f"/api/v1/alerts/{alert_id}/approve")).status_code == 200
    note_detail = (await client.get(f"/api/v1/despachos/{note.id}")).json()["data"]
    assert note_detail["lineas"][0]["cantidadDevuelta"] == 4
    assert note_detail["lineas"][0]["cantidadRetornable"] == 1
    assert (
        await client.post("/api/v1/devoluciones", json={**body, "cantidad": 2})
    ).status_code == 422
    assert (
        await client.post("/api/v1/devoluciones", json={**body, "cantidad": 1})
    ).status_code == 201


async def test_failed_approval_rolls_back_claim(
    client, as_user, operator_user, admin_user, stock, uow
):
    product, lot = stock
    alert_id = await queue(client, as_user, operator_user, lot)
    as_user(admin_user)
    assert (
        await client.post(
            "/api/v1/ajustes", json={"loteId": str(lot.id), "cantidad": -5, "motivo": "VENCIMIENTO"}
        )
    ).status_code == 201
    assert (await client.post(f"/api/v1/alerts/{alert_id}/approve")).status_code == 422
    alert = await uow.alertas.find_by_id(uuid.UUID(alert_id))
    await uow.session.refresh(alert)
    await uow.session.refresh(product)
    assert alert.estado == "PENDIENTE" and alert.id_usuario_resolutor is None
    assert product.stock_actual == 0
