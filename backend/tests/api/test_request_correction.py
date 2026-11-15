"""Returned requests retain immutable history and execute only the corrected intent."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import func, select

import app.api.v1.routers.alerts as alerts_router
from app.core.config import settings
from app.core.problems import Problem
from app.core.security import CurrentUser
from app.models.categoria import Categoria
from app.models.despacho import DespachoLinea
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.models.usuario import Usuario
from app.repositories.alerta_repo import AlertaRepository
from app.repositories.solicitud_repo import SolicitudRepository
from app.schemas.ajuste import DevolucionCreate
from app.services.adjustment_service import AdjustmentService
from app.services.dispatch_service import DispatchService
from app.tasks.request_expiry import run_request_expiry


async def seed(uow, user, kind="INGRESO"):
    category = await uow.categorias.add(Categoria(nombre=f"T-32 {uuid.uuid4()}"))
    product = await uow.productos.add(
        Producto(
            codigo=uuid.uuid4().hex,
            nombre="Arroz T-32",
            unidad_base="unidad",
            id_categoria=category.id,
            stock_actual=20 if kind != "INGRESO" else 0,
            stock_minimo=0,
            costo_promedio_ponderado=Decimal("2"),
        )
    )
    lot = None
    if kind != "INGRESO":
        lot = await uow.lotes.add(
            Lote(
                id_producto=product.id,
                cantidad_inicial=20,
                cantidad_actual=20,
                unidades_por_caja=2,
                costo_unitario=Decimal("2"),
                costo_total=Decimal("40"),
            )
        )
    if kind == "DESPACHO":
        service = DispatchService(uow)
        cart = (await service.create_cart(user.id))["cartId"]
        await service.add_item(cart, product.id, 6, "unidad", user.id)
        result = await service.checkout(cart, user.id, "OPERATOR", destino="Bodega")
        alert_id = uuid.UUID(result["alertaId"])
    else:
        payload = {
            "productoId": str(product.id),
            "usuarioId": str(user.id),
            "cantidadCajas": 6,
            "unidadesPorCaja": 1,
            "costoUnitario": "2",
        }
        if kind == "AJUSTE":
            payload.update(
                version=2,
                tipo="AJUSTE",
                loteId=str(lot.id),
                cantidad=-6,
                motivo="CONTEO",
                totalUnidades=-6,
                totalCosto="-12",
            )
        alert = await uow.alertas.create_auth_alert(
            tipo="AJUSTE_PENDIENTE" if kind == "AJUSTE" else "INGRESO_PENDIENTE",
            severidad="INFO",
            detalle="Solicitud T-32",
            payload=payload,
            id_usuario_solicitante=user.id,
        )
        alert_id = alert.id
    await uow.commit()
    return product, lot, alert_id, (await uow.solicitudes.for_alert(alert_id)).id


def corrected(product, lot, kind, **overrides):
    if kind == "INGRESO":
        body = {
            "header": {"numeroFactura": "F-CORREGIDA"},
            "lineas": [
                {
                    "productoId": str(product.id),
                    "cantidadCajas": 3,
                    "unidadesPorCaja": 1,
                    "costoTotal": "9.1250",
                }
            ],
        }
    elif kind == "DESPACHO":
        body = {
            "destino": "Clínica",
            "observaciones": "Corregido",
            "lineas": [{"productoId": str(product.id), "cantidad": 3, "unit": "unidad"}],
        }
    else:
        body = {
            "loteId": str(lot.id),
            "cantidad": -3,
            "motivo": "DANO",
            "detalle": "Conteo corregido",
        }
    return {**body, **overrides}


@pytest.mark.parametrize("kind", ["INGRESO", "DESPACHO", "AJUSTE"])
async def test_return_correct_approve_executes_only_v2(
    client, uow, as_user, admin_user, operator_user, kind
):
    product, lot, alert_id, request_id = await seed(uow, operator_user, kind)
    as_user(admin_user)
    response = await client.post(
        f"/api/v1/alerts/{alert_id}/return", json={"comentario": "  Corrige la cantidad  "}
    )
    assert response.status_code == 200, response.text
    request = await uow.solicitudes.get(request_id)
    assert request.estado == "DEVUELTA" and request.version_actual == 1
    assert request.id_usuario_resolutor is None and request.fecha_resolucion is None
    event = next(v for v in request.versiones if v.numero < 0)
    assert event.comentario == "Corrige la cantidad" and event.id_usuario == admin_user.id
    assert event.lineas == []
    alert = await uow.alertas.find_by_id(alert_id)
    await uow.session.refresh(alert)
    assert alert.estado == "DEVUELTA" and alert.leida and alert.fecha_resolucion is None
    assert (await client.post(f"/api/v1/alerts/{alert_id}/approve")).status_code == 409
    assert (await client.get("/api/v1/alerts")).json()["meta"]["unreadCount"] == 0
    row = (await client.get(f"/api/v1/solicitudes/{request_id}")).json()["data"]
    assert row["comentarioDevolucion"] == "Corrige la cantidad"
    filtered = (await client.get("/api/v1/solicitudes?estado=DEVUELTA")).json()["data"]
    assert filtered[0]["comentarioDevolucion"] == "Corrige la cantidad"
    exported = await client.get("/api/v1/solicitudes/export?estado=DEVUELTA")
    assert "Corrige la cantidad" in exported.text
    # Switch to requester for scoped dashboard and correction.
    as_user(operator_user)
    dashboard = (await client.get("/api/v1/reports/my-dashboard")).json()["data"]
    assert dashboard["solicitudesSemana"]["DEVUELTA"] == 1
    assert dashboard["ultimasSolicitudes"][0]["detalle"] == "Corrige la cantidad"
    mine = (await client.get("/api/v1/alerts/mine")).json()["data"]
    assert (
        mine[0]["estado"] == "DEVUELTA" and mine[0]["comentarioDevolucion"] == "Corrige la cantidad"
    )
    response = await client.post(
        f"/api/v1/solicitudes/{request_id}/versiones",
        json=corrected(product, lot, kind, comentario="Ya corregido"),
    )
    assert response.status_code == 200, response.text
    assert response.json()["data"] == {
        "solicitudId": str(request_id),
        "version": 2,
        "estado": "PENDIENTE",
    }
    request = await uow.solicitudes.get(request_id)
    assert len(request.versiones) == 3
    if kind == "DESPACHO":
        detail = (await client.get(f"/api/v1/alerts/{alert_id}/detail")).json()["data"]
        assert Decimal(detail["totalCosto"]) == Decimal("6")
    assert next(v for v in request.versiones if v.numero == 1).lineas[0].cantidad == (
        6 if kind != "AJUSTE" else -6
    )
    await uow.session.refresh(alert)
    assert alert.estado == "PENDIENTE" and not alert.leida
    as_user(admin_user)
    response = await client.post(f"/api/v1/alerts/{alert_id}/approve")
    assert response.status_code == 200, response.text
    await uow.session.refresh(product)
    assert product.stock_actual == (3 if kind == "INGRESO" else 17)
    assert (
        await uow.session.scalar(
            select(func.count())
            .select_from(MovimientoKardex)
            .where(MovimientoKardex.id_producto == product.id)
        )
        == 1
    )
    if kind == "DESPACHO":
        note = await uow.despachos.get(request.id_despacho)
        assert note.destino == "Clínica" and note.total_unidades == 3
    assert (
        await client.post(f"/api/v1/alerts/{alert_id}/return", json={"comentario": "Otra vez"})
    ).status_code == 409


async def test_return_correction_executes_latest_return_quantity(
    client, uow, as_user, admin_user, operator_user
):
    product, lot, dispatch_alert, dispatch_request = await seed(uow, operator_user, "DESPACHO")
    as_user(admin_user)
    assert (await client.post(f"/api/v1/alerts/{dispatch_alert}/approve")).status_code == 200
    note_id = (await uow.solicitudes.get(dispatch_request)).id_despacho
    line = await uow.session.scalar(
        select(DespachoLinea).where(DespachoLinea.id_despacho == note_id)
    )
    result = await AdjustmentService(uow).register(
        DevolucionCreate(despacho_id=note_id, linea_id=line.id, cantidad=2, motivo="Sobrantes"),
        operator_user.id,
        "OPERATOR",
    )
    alert_id = uuid.UUID(result["alertaId"])
    request_id = (await uow.solicitudes.for_alert(alert_id)).id
    assert (
        await client.post(f"/api/v1/alerts/{alert_id}/return", json={"comentario": "Recontar"})
    ).status_code == 200
    as_user(operator_user)
    response = await client.post(
        f"/api/v1/solicitudes/{request_id}/versiones",
        json={
            "despachoId": str(note_id),
            "lineaId": str(line.id),
            "cantidad": 3,
            "motivo": "Recuento",
        },
    )
    assert response.status_code == 200, response.text
    as_user(admin_user)
    response = await client.post(f"/api/v1/alerts/{alert_id}/approve")
    assert response.status_code == 200, response.text
    await uow.session.refresh(product)
    await uow.session.refresh(lot)
    await uow.session.refresh(line)
    assert product.stock_actual == lot.cantidad_actual == 17
    assert line.cantidad_devuelta == 3


async def test_dispatch_boxes_are_reresolved_at_approval(
    client, uow, as_user, admin_user, operator_user
):
    product, lot, alert_id, request_id = await seed(uow, operator_user, "DESPACHO")
    as_user(admin_user)
    assert (
        await client.post(f"/api/v1/alerts/{alert_id}/return", json={"comentario": "Pedir cajas"})
    ).status_code == 200
    as_user(operator_user)
    body = corrected(
        product,
        lot,
        "DESPACHO",
        lineas=[{"productoId": str(product.id), "cantidad": 3, "unit": "caja"}],
    )
    response = await client.post(f"/api/v1/solicitudes/{request_id}/versiones", json=body)
    assert response.status_code == 200, response.text
    request = await uow.solicitudes.get(request_id)
    version = next(v for v in request.versiones if v.numero == 2)
    assert version.lineas[0].id_lote is None
    assert version.lineas[0].cantidad_solicitada == 3
    assert version.lineas[0].cantidad == 6
    # Original lots became unavailable. Approval must use current packaging, too.
    await uow.session.refresh(lot)
    await uow.session.refresh(product)
    lot.cantidad_actual = 0
    product.stock_actual = 12
    replacement = await uow.lotes.add(
        Lote(
            id_producto=product.id,
            cantidad_inicial=12,
            cantidad_actual=12,
            unidades_por_caja=4,
            costo_unitario=Decimal("3"),
            costo_total=Decimal("36"),
        )
    )
    await uow.commit()
    as_user(admin_user)
    response = await client.post(f"/api/v1/alerts/{alert_id}/approve")
    assert response.status_code == 200, response.text
    await uow.session.refresh(product)
    await uow.session.refresh(replacement)
    assert product.stock_actual == replacement.cantidad_actual == 0
    note = await uow.despachos.get(request.id_despacho)
    actual = await uow.session.scalar(
        select(DespachoLinea).where(DespachoLinea.id_despacho == note.id)
    )
    assert note.total_unidades == 12 and actual.cantidad_presentacion == 3


@pytest.mark.parametrize("comment", [None, "", "   ", "x" * 501])
async def test_return_requires_nonblank_comment(
    client, uow, as_user, admin_user, operator_user, comment
):
    _, _, alert_id, request_id = await seed(uow, operator_user)
    as_user(admin_user)
    response = await client.post(
        f"/api/v1/alerts/{alert_id}/return", json={} if comment is None else {"comentario": comment}
    )
    assert response.status_code == 422
    assert (await uow.solicitudes.get(request_id)).estado == "PENDIENTE"


async def test_correction_owner_state_validation_and_repeated_cycles(
    client, uow, as_user, admin_user, operator_user, viewer_user
):
    product, lot, alert_id, request_id = await seed(uow, operator_user)
    body = corrected(product, lot, "INGRESO")
    url = f"/api/v1/solicitudes/{request_id}/versiones"
    as_user(operator_user)
    assert (await client.post(url, json=body)).status_code == 409
    assert (
        await client.post(f"/api/v1/alerts/{alert_id}/return", json={"comentario": "No"})
    ).status_code == 403
    as_user(admin_user)
    assert (
        await client.post(f"/api/v1/alerts/{alert_id}/return", json={"comentario": "Revisar"})
    ).status_code == 200
    assert (await client.post(url, json=body)).status_code == 403
    as_user(viewer_user)
    assert (await client.post(url, json=body)).status_code == 403
    as_user(operator_user)
    invalid = corrected(product, lot, "INGRESO", lineas=[{**body["lineas"][0], "cantidadCajas": 0}])
    assert (await client.post(url, json=invalid)).status_code == 422
    invalid = corrected(
        product, lot, "INGRESO", lineas=[{**body["lineas"][0], "fechaVencimiento": "2000-01-01"}]
    )
    assert (await client.post(url, json=invalid)).status_code == 422
    request = await uow.solicitudes.get(request_id)
    assert request.estado == "DEVUELTA" and request.version_actual == 1
    assert (await client.post(url, json=body)).status_code == 200
    assert (await client.post(url, json=body)).status_code == 409
    as_user(admin_user)
    assert (
        await client.post(
            f"/api/v1/alerts/{alert_id}/return", json={"comentario": "Segunda revisión"}
        )
    ).status_code == 200
    as_user(operator_user)
    assert (await client.post(url, json=body)).json()["data"]["version"] == 3
    request = await uow.solicitudes.get(request_id)
    assert {v.numero for v in request.versiones} == {-2, -1, 1, 2, 3}


async def test_expiry_includes_returned_and_preserves_event(
    client, uow, as_user, admin_user, operator_user
):
    _, _, alert_id, request_id = await seed(uow, operator_user, "DESPACHO")
    as_user(admin_user)
    assert (
        await client.post(
            f"/api/v1/alerts/{alert_id}/return", json={"comentario": "Revisar destino"}
        )
    ).status_code == 200
    request = await uow.solicitudes.get(request_id)
    request.created_at = datetime.now(UTC) - timedelta(days=settings.REQUEST_EXPIRY_DAYS + 1)
    await uow.commit()
    await run_request_expiry()
    request = await uow.solicitudes.get(request_id)
    assert request.estado == "VENCIDA" and request.id_usuario_resolutor is None
    assert request.fecha_resolucion is not None
    assert uow.solicitudes.return_comment(request) == "Revisar destino"
    assert (await uow.despachos.get(request.id_despacho)).estado == "RECHAZADO"
    as_user(operator_user)
    assert (
        await client.post(f"/api/v1/solicitudes/{request_id}/versiones", json={"lineas": []})
    ).status_code == 409


@pytest.mark.parametrize("winner", ["return", "approve"])
async def test_return_racing_approval_claims_once(two_sessions, monkeypatch, winner):
    first, second = two_sessions
    async with first() as uow:
        user = await uow.usuarios.add(
            Usuario(
                nombre="T32",
                email=f"{uuid.uuid4()}@test.dev",
                hashed_password="unused",
                rol="ADMIN",
                activo=True,
            )
        )
        product, _, alert_id, request_id = await seed(uow, user)
        user_id, product_id = user.id, product.id
    barrier = asyncio.Barrier(2)
    claimed = asyncio.Event()
    original_return = SolicitudRepository.return_for_correction
    original_approve = AlertaRepository.claim_for_resolution

    async def returning(self, *args):
        await barrier.wait()
        if winner != "return":
            await claimed.wait()
        result = await original_return(self, *args)
        if winner == "return":
            claimed.set()
        return result

    async def approving(self, *args):
        await barrier.wait()
        if winner != "approve":
            await claimed.wait()
        result = await original_approve(self, *args)
        if winner == "approve":
            claimed.set()
        return result

    monkeypatch.setattr(SolicitudRepository, "return_for_correction", returning)
    monkeypatch.setattr(AlertaRepository, "claim_for_resolution", approving)
    current = CurrentUser(id=str(user_id), role="ADMIN", email="t32@test.dev")

    async def run(factory, action):
        monkeypatch.setattr(alerts_router, "AsyncUnitOfWork", factory)
        try:
            if action == "return":
                return await alerts_router.return_alert(
                    alert_id, current, alerts_router.ReturnBody(comentario="Corregir")
                )
            return await alerts_router.approve_alert(alert_id, current)
        except Problem as exc:
            return exc

    results = await asyncio.wait_for(
        asyncio.gather(run(first, "return"), run(second, "approve")), timeout=10
    )
    assert sum(isinstance(r, dict) for r in results) == 1
    assert [r.status for r in results if isinstance(r, Problem)] == [409]
    async with first() as uow:
        request = await uow.solicitudes.get(request_id)
        alert = await uow.alertas.find_by_id(alert_id)
        assert request.estado == alert.estado == ("DEVUELTA" if winner == "return" else "APROBADA")
        product = await uow.productos.find_by_id(product_id)
        assert product.stock_actual == (0 if winner == "return" else 6)
        assert len([v for v in request.versiones if v.numero < 0]) == (
            1 if winner == "return" else 0
        )
