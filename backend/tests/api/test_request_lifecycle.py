"""Authorization detail, author cancellation and daily expiry contracts."""

import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio

from app.core.config import settings
from app.models.categoria import Categoria
from app.models.despacho import Despacho
from app.models.lote import Lote
from app.models.producto import Producto
from app.services.dispatch_service import DispatchService
from app.tasks.request_expiry import run_request_expiry


@pytest_asyncio.fixture
async def request_product(uow):
    category = await uow.categorias.add(Categoria(nombre=f"Lifecycle {uuid.uuid4()}"))
    product = await uow.productos.add(
        Producto(
            codigo=f"LC-{uuid.uuid4().hex[:8]}",
            nombre="Producto lifecycle",
            unidad_base="unidad",
            stock_minimo=10,
            stock_actual=12,
            costo_promedio_ponderado=Decimal("1.25"),
            id_categoria=category.id,
        )
    )
    await uow.commit()
    return product


async def make_request(uow, user, product, version=1, dispatch=False):
    line = {
        "productoId": str(product.id),
        "productoNombre": product.nombre,
        "cantidadCajas": 2,
        "unidadesPorCaja": 3,
        "costoUnitario": "1.25",
    }
    payload = {**line, "usuarioId": str(user.id)}
    if version == 2:
        payload = {
            "version": 2,
            "tipo": "INGRESO_LOTE",
            "usuarioId": str(user.id),
            "header": {"numeroFactura": "F-23"},
            "lineas": [line, line],
        }
    if dispatch:
        lot = await uow.lotes.add(
            Lote(
                id_producto=product.id,
                cantidad_inicial=12,
                cantidad_actual=12,
                costo_total=Decimal("15"),
                costo_unitario=Decimal("1.25"),
            )
        )
        payload = {
            "version": 2,
            "usuarioId": str(user.id),
            "totalUnidades": 6,
            "totalCosto": "7.50",
            "items": [
                {
                    "lineId": "one",
                    "productoId": str(product.id),
                    "productoNombre": product.nombre,
                    "cantidad": 6,
                    "unit": "unidad",
                    "lotes": [{"loteId": str(lot.id), "cantidad": 6, "costoUnitario": "1.25"}],
                }
            ],
        }
    request = await uow.alertas.create_auth_alert(
        tipo="DESPACHO_PENDIENTE" if dispatch else "INGRESO_PENDIENTE",
        severidad="INFO",
        detalle="Solicitud de prueba",
        payload=payload,
        id_usuario_solicitante=user.id,
    )
    note = None
    if dispatch:
        note = await uow.despachos.add(
            Despacho(
                estado="PENDIENTE",
                id_usuario=user.id,
                destino="Bodega",
                total_unidades=6,
                total_costo=Decimal("7.50"),
                id_alerta=request.id,
            ),
            [],
        )
        payload["despachoId"] = str(note.id)
        await uow.solicitudes.link_dispatch(request.id, note.id)
    await uow.commit()
    return request, note


@pytest.mark.parametrize("version", [1, 2])
async def test_detail_access_and_decimal_totals(
    client, uow, as_user, operator_user, admin_user, viewer_user, request_product, version
):
    request, _ = await make_request(uow, operator_user, request_product, version)
    for user in (operator_user, admin_user):
        as_user(user)
        response = await client.get(f"/api/v1/alerts/{request.id}/detail")
        assert response.status_code == 200
        data = response.json()["data"]
        assert Decimal(data["totalCosto"]) == (Decimal("7.50") if version == 1 else Decimal("15"))
        assert data["lineas"][0]["costoUnitario"] == "1.25"
        assert data["solicitante"]["id"] == str(operator_user.id)
        assert data["esperaSegundos"] >= 0
    as_user(viewer_user)
    assert (await client.get(f"/api/v1/alerts/{request.id}/detail")).status_code == 403


async def test_dispatch_detail_calls_shared_preview(
    client, uow, as_user, operator_user, request_product, monkeypatch
):
    request, _ = await make_request(uow, operator_user, request_product, dispatch=True)
    preview = {"lines": [], "ejecutable": True, "totalCosto": "8.00"}
    method = AsyncMock(return_value=preview)
    monkeypatch.setattr(DispatchService, "preview_payload", method, raising=False)
    as_user(operator_user)
    response = await client.get(f"/api/v1/alerts/{request.id}/detail")
    assert response.status_code == 200
    assert response.json()["data"]["preview"] == preview
    assert response.json()["data"]["lineas"][0]["bajoMinimo"] is True
    method.assert_awaited_once_with(await uow.solicitudes.payload_for_alert(request.id))


@pytest.mark.parametrize("dispatch", [False, True])
async def test_cancel_author_pending_only_and_archived(
    client, uow, as_user, operator_user, admin_user, request_product, dispatch
):
    request, note = await make_request(uow, operator_user, request_product, dispatch=dispatch)
    as_user(admin_user)
    assert (await client.post(f"/api/v1/alerts/{request.id}/cancel")).status_code == 403
    as_user(operator_user)
    assert (await client.post(f"/api/v1/alerts/{request.id}/cancel")).status_code == 200
    assert (await client.post(f"/api/v1/alerts/{request.id}/cancel")).status_code == 409
    await uow.session.refresh(request)
    assert request.estado == "CANCELADA" and request.leida
    canonical = await uow.solicitudes.for_alert(request.id)
    assert canonical.estado == request.estado
    assert canonical.fecha_resolucion == request.fecha_resolucion
    if note:
        await uow.session.refresh(note)
        assert note.estado == "RECHAZADO"
    mine = (await client.get("/api/v1/alerts/mine")).json()["data"]
    assert next(r for r in mine if r["id"] == str(request.id))["archivada"]
    as_user(admin_user)
    active = (await client.get("/api/v1/alerts")).json()
    assert str(request.id) not in [r["id"] for r in active["data"]]
    archived = (await client.get("/api/v1/alerts?archived=true")).json()["data"]
    assert str(request.id) in [r["id"] for r in archived]
    assert await uow.alertas.count_unread() == 0


async def test_expiry_async_body_closes_old_pending_only(uow, operator_user, request_product):
    old, note = await make_request(uow, operator_user, request_product, dispatch=True)
    fresh, _ = await make_request(uow, operator_user, request_product)
    resolved, _ = await make_request(uow, operator_user, request_product)
    old.created_at = datetime.now(UTC) - timedelta(days=settings.REQUEST_EXPIRY_DAYS + 1)
    (await uow.solicitudes.for_alert(old.id)).created_at = old.created_at
    resolved.created_at = old.created_at
    resolved.estado = "APROBADA"
    (await uow.solicitudes.for_alert(resolved.id)).estado = "APROBADA"
    await uow.commit()
    await run_request_expiry()
    for row in (old, fresh, resolved, note):
        await uow.session.refresh(row)
    assert old.estado == "VENCIDA" and old.leida
    assert old.id_usuario_resolutor is None
    assert old.motivo_resolucion == "Vencida automáticamente"
    assert old.fecha_resolucion is not None
    canonical = await uow.solicitudes.for_alert(old.id)
    assert canonical.estado == old.estado and canonical.fecha_resolucion == old.fecha_resolucion
    assert canonical.id_usuario_resolutor is None
    assert note.estado == "RECHAZADO"
    assert fresh.estado == "PENDIENTE"
    assert resolved.estado == "APROBADA"
    await run_request_expiry()
    await uow.session.refresh(old)
    assert old.estado == "VENCIDA"


@pytest.mark.parametrize("state", ["APROBADA", "RECHAZADA", "VENCIDA"])
async def test_author_cannot_cancel_resolved_request(
    client, uow, as_user, operator_user, request_product, state
):
    request, _ = await make_request(uow, operator_user, request_product)
    request.estado = state
    (await uow.solicitudes.for_alert(request.id)).estado = state
    await uow.commit()
    as_user(operator_user)
    assert (await client.post(f"/api/v1/alerts/{request.id}/cancel")).status_code == 409
    await uow.session.refresh(request)
    assert request.estado == state


async def test_cancel_dispatch_failure_rolls_back_claim(
    client, uow, as_user, operator_user, request_product, monkeypatch
):
    from app.core.problems import conflict

    request, note = await make_request(uow, operator_user, request_product, dispatch=True)
    monkeypatch.setattr(
        DispatchService,
        "reject_from_payload",
        AsyncMock(side_effect=conflict("No se pudo cerrar la nota")),
    )
    as_user(operator_user)
    assert (await client.post(f"/api/v1/alerts/{request.id}/cancel")).status_code == 409
    await uow.session.refresh(request)
    await uow.session.refresh(note)
    assert request.estado == "PENDIENTE"
    assert note.estado == "PENDIENTE"


async def test_kardex_authorizer_keeps_snake_case_and_cursor_balance(
    client, uow, as_user, operator_user, admin_user, request_product
):
    from app.models.movimiento_kardex import MovimientoKardex

    timestamp = datetime.now(UTC) - timedelta(minutes=1)
    for i, authorizer in enumerate((None, admin_user.id), start=1):
        await uow.kardex.append_movement(
            MovimientoKardex(
                tipo="INGRESO",
                id_producto=request_product.id,
                id_usuario=operator_user.id,
                id_usuario_autoriza=authorizer,
                cantidad=3,
                costo_unitario=Decimal("1.25"),
                saldo_post_movimiento=i * 3,
                fecha_movimiento=timestamp + timedelta(seconds=i),
            )
        )
    await uow.commit()
    as_user(operator_user)
    url = f"/api/v1/kardex/products/{request_product.id}?limit=1"
    first = (await client.get(url)).json()
    assert first["data"][0]["autorizador_nombre"] is None
    assert first["data"][0]["saldo_calculado"] == 3
    second = (await client.get(url, params={"cursor": first["meta"]["nextCursor"]})).json()
    assert second["data"][0]["autorizador_nombre"] == admin_user.nombre
    assert second["data"][0]["saldo_calculado"] == 6
