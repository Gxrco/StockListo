"""Batch transaction boundaries and approval compatibility."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal
from unittest.mock import AsyncMock, patch

import pytest
import pytest_asyncio
from sqlalchemy import func, select

from app.core.policy import needs_authorization
from app.core.problems import Problem
from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.schemas.ingress import StockIngressBatchCreate
from app.services.ingress_service import IngressService


@pytest_asyncio.fixture
async def batch_product(uow):
    cat = await uow.categorias.add(Categoria(nombre=f"Batch {uuid.uuid4().hex}"))
    product = await uow.productos.add(
        Producto(
            codigo=f"B-{uuid.uuid4().hex}",
            nombre="Batch",
            unidad_base="unidad",
            stock_minimo=0,
            stock_actual=0,
            costo_promedio_ponderado=Decimal("0"),
            id_categoria=cat.id,
        )
    )
    await uow.commit()
    return product


def invoice(product_id):
    return {
        "header": {"numeroFactura": "B-001", "fecha": "2026-01-01"},
        "lineas": [
            {
                "productoId": str(product_id),
                "cantidadCajas": 2,
                "unidadesPorCaja": 3,
                "costoTotal": "6.00",
            }
            for _ in range(8)
        ],
    }


async def counts(uow, product_id):
    return tuple(
        [
            await uow.session.scalar(
                select(func.count()).select_from(model).where(model.id_producto == product_id)
            )
            for model in (Lote, MovimientoKardex)
        ]
    )


async def test_admin_eight_lines_one_commit(uow, batch_product, admin_user):
    body = StockIngressBatchCreate.model_validate(invoice(batch_product.id))
    with (
        patch.object(uow, "commit", wraps=uow.commit) as commit,
        patch(
            "app.services.ingress_service.needs_authorization", wraps=needs_authorization
        ) as decision,
    ):
        result = await IngressService(uow).register_batch(body, admin_user.id, "ADMIN")
    assert decision.call_count == 1
    assert decision.call_args.args[:4] == ("ADMIN", "INGRESO", 48, Decimal("48.00"))
    assert commit.await_count == 1
    assert len(result["lineas"]) == 8
    assert result["costoTotal"] == "48.00"
    assert result["cantidadUnidades"] == 48
    assert await counts(uow, batch_product.id) == (8, 8)
    assert batch_product.stock_actual == 48


async def test_invalid_last_line_applies_nothing(client, as_user, admin_user, uow, batch_product):
    as_user(admin_user)
    body = invoice(batch_product.id)
    body["lineas"][-1]["fechaVencimiento"] = date.today().isoformat()
    response = await client.post("/api/v1/stock-ingress/batch", json=body)
    assert response.status_code == 422
    assert response.json()["type"] == "validation_error"
    assert await counts(uow, batch_product.id) == (0, 0)


async def test_failure_after_writes_rolls_back(uow, batch_product, admin_user):
    product_id = batch_product.id
    body = StockIngressBatchCreate.model_validate(invoice(product_id))
    append = uow.kardex.append_movement
    calls = 0

    async def fail_second(movement):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("write failure")
        return await append(movement)

    with (
        patch.object(uow.kardex, "append_movement", side_effect=fail_second),
        pytest.raises(RuntimeError),
    ):
        await IngressService(uow).register_batch(body, admin_user.id, "ADMIN")
    await uow.rollback()
    assert await counts(uow, product_id) == (0, 0)


async def test_operator_one_request_approval_eight_lines(
    uow, batch_product, operator_user, admin_user, client, as_user
):
    body = StockIngressBatchCreate.model_validate(invoice(batch_product.id))
    result = await IngressService(uow).register_batch(body, operator_user.id, "OPERATOR")
    assert await counts(uow, batch_product.id) == (0, 0)
    alert = await uow.alertas.find_by_id(uuid.UUID(result["alertaId"]))
    payload = await uow.solicitudes.payload_for_alert(alert.id)
    assert payload["version"] == 2
    assert payload["tipo"] == "INGRESO_LOTE"
    assert len(payload["lineas"]) == 8
    assert len(alert.detalle) <= 500
    as_user(admin_user)
    response = await client.post(f"/api/v1/alerts/{alert.id}/approve")
    assert response.status_code == 200
    assert await counts(uow, batch_product.id) == (8, 8)


async def test_expired_approval_writes_nothing(
    uow, batch_product, operator_user, admin_user, client, as_user
):
    body = StockIngressBatchCreate.model_validate(invoice(batch_product.id))
    result = await IngressService(uow).register_batch(body, operator_user.id, "OPERATOR")
    alert = await uow.alertas.find_by_id(uuid.UUID(result["alertaId"]))
    payload = await uow.solicitudes.payload_for_alert(alert.id)
    payload["lineas"][-1]["fechaVencimiento"] = (date.today() - timedelta(days=1)).isoformat()
    with patch.object(uow, "commit", new_callable=AsyncMock) as commit:
        with pytest.raises(Problem) as exc:
            await IngressService(uow).execute_from_payload(payload, admin_user.id)
        assert getattr(exc.value, "type", None) == "validation_error"
        commit.assert_not_awaited()
    assert await counts(uow, batch_product.id) == (0, 0)
    solicitud = await uow.solicitudes.for_alert(alert.id)
    solicitud.versiones[0].lineas[-1].fecha_vencimiento = date.fromisoformat(
        payload["lineas"][-1]["fechaVencimiento"]
    )
    await uow.commit()
    as_user(admin_user)
    response = await client.post(f"/api/v1/alerts/{alert.id}/approve")
    assert response.status_code == 422
    assert response.json()["type"] == "validation_error"
    await uow.session.refresh(alert)
    assert alert.estado == "PENDIENTE"
    assert await counts(uow, batch_product.id) == (0, 0)


async def test_v1_still_approves(uow, batch_product, operator_user, admin_user, client, as_user):
    result = await IngressService(uow).register(
        producto_id=batch_product.id,
        usuario_id=operator_user.id,
        usuario_role="OPERATOR",
        proveedor_id=None,
        cantidad_cajas=2,
        unidades_por_caja=3,
        costo_total=Decimal("6"),
        costo_unitario=None,
        fecha_vencimiento=None,
        numero_factura="V1",
        descripcion=None,
    )
    alert = await uow.alertas.find_by_id(uuid.UUID(result["alertaId"]))
    assert "version" not in await uow.solicitudes.payload_for_alert(alert.id)
    as_user(admin_user)
    response = await client.post(f"/api/v1/alerts/{alert.id}/approve")
    assert response.status_code == 200
    assert await counts(uow, batch_product.id) == (1, 1)
