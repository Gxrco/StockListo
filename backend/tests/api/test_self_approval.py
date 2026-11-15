"""Self-approval is allowed, atomic, visible and notified exactly once."""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.core.problems import validation_error
from app.models.alerta_sistema import AlertaSistema
from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.repositories.alerta_repo import AlertaRepository
from app.services.dispatch_service import DispatchService


async def seed_stock(uow):
    category = await uow.categorias.add(Categoria(nombre=f"T-30 {uuid.uuid4().hex}"))
    product = await uow.productos.add(
        Producto(
            codigo=uuid.uuid4().hex,
            nombre="Producto T-30",
            id_categoria=category.id,
            stock_actual=20,
            stock_minimo=0,
            costo_promedio_ponderado=Decimal("2"),
        )
    )
    await uow.lotes.add(
        Lote(
            id_producto=product.id,
            cantidad_inicial=20,
            cantidad_actual=20,
            unidades_por_caja=1,
            costo_unitario=Decimal("2"),
            costo_total=Decimal("40"),
        )
    )
    config = await uow.config.get_or_create()
    config.despacho_auth_umbral_unidades = 1
    await uow.commit()
    return product


async def queue_dispatch(uow, product, user):
    service = DispatchService(uow)
    cart_id = (await service.create_cart(user.id))["cartId"]
    await service.add_item(cart_id, product.id, 1, "unidad", user.id, user.rol)
    result = await service.checkout(cart_id, user.id, user.rol, destino="Bodega")
    assert result["requiresAuthorization"] is True
    return uuid.UUID(result["alertaId"]), result["despachoId"]


@pytest.mark.parametrize("own_request", [True, False])
async def test_approval_flags_and_exposes_only_self_approval(
    client, uow, as_user, admin_user, operator_user, own_request
):
    product = await seed_stock(uow)
    requester = admin_user if own_request else operator_user
    alert_id, dispatch_id = await queue_dispatch(uow, product, requester)
    as_user(admin_user)
    before = (await client.get("/api/v1/alerts")).json()
    assert before["data"][0]["autoaprobada"] is False
    assert before["meta"]["unreadCount"] == 1
    response = await client.post(f"/api/v1/alerts/{alert_id}/approve")
    assert response.status_code == 200, response.text
    assert response.json()["data"]["autoaprobada"] is own_request
    request = await uow.solicitudes.for_alert(alert_id)
    assert request.estado == "APROBADA"
    assert request.autoaprobada is own_request
    assert request.id_usuario_resolutor == admin_user.id
    notices = (
        await uow.session.scalars(
            select(AlertaSistema).where(AlertaSistema.tipo == "AUTOAPROBACION")
        )
    ).all()
    assert len(notices) == int(own_request)
    if own_request:
        notice = notices[0]
        assert notice.id_solicitud == request.id
        assert notice.id_producto is None and notice.id_lote is None
        assert notice.severidad == "WARNING"
        assert notice.estado == "PENDIENTE" and notice.leida is False
        assert notice.detalle == f"SOL-{request.numero} autoaprobada por {admin_user.nombre}"
    active = (await client.get("/api/v1/alerts")).json()
    assert active["meta"]["unreadCount"] == int(own_request)
    if own_request:
        notice_data = next(a for a in active["data"] if a["tipo"] == "AUTOAPROBACION")
        assert notice_data["autoaprobada"] is True
        assert notice_data["requiereAccion"] is False
        assert notice_data["archivada"] is False
    archived = (await client.get("/api/v1/alerts?archived=true")).json()["data"]
    assert next(a for a in archived if a["id"] == str(alert_id))["autoaprobada"] is own_request
    paths = [
        f"/api/v1/alerts/{alert_id}/detail",
        f"/api/v1/solicitudes/{request.id}",
        f"/api/v1/despachos/{dispatch_id}",
    ]
    for path in paths:
        result = await client.get(path)
        assert result.status_code == 200, result.text
        assert result.json()["data"]["autoaprobada"] is own_request
    for path, row_id in [
        ("/api/v1/solicitudes", str(request.id)),
        ("/api/v1/despachos", dispatch_id),
    ]:
        rows = (await client.get(path)).json()["data"]
        assert next(row for row in rows if row["id"] == row_id)["autoaprobada"] is own_request
    ledger = (await client.get(f"/api/v1/kardex/products/{product.id}")).json()["data"]
    assert len(ledger) == 1
    assert ledger[0]["autoaprobada"] is own_request
    # The original requester retains the same flag through the scoped inbox.
    as_user(requester)
    mine = (await client.get("/api/v1/alerts/mine")).json()["data"]
    assert next(a for a in mine if a["id"] == str(alert_id))["autoaprobada"] is own_request
    as_user(admin_user)
    assert (await client.post(f"/api/v1/alerts/{alert_id}/approve")).status_code == 409
    assert await uow.session.scalar(
        select(func.count())
        .select_from(AlertaSistema)
        .where(AlertaSistema.tipo == "AUTOAPROBACION")
    ) == int(own_request)
    if own_request:
        # The system notice can be read independently of the resolved request.
        assert (await client.post(f"/api/v1/alerts/{notices[0].id}/read")).status_code == 204
        assert (await client.get("/api/v1/alerts")).json()["meta"]["unreadCount"] == 0
        assert (await uow.solicitudes.for_alert(alert_id)).autoaprobada is True


async def test_multiple_self_approvals_on_same_day_do_not_deduplicate(
    client, uow, as_user, admin_user
):
    product = await seed_stock(uow)
    as_user(admin_user)
    request_ids = set()
    for _ in range(2):
        alert_id, _ = await queue_dispatch(uow, product, admin_user)
        result = await client.post(f"/api/v1/alerts/{alert_id}/approve")
        assert result.status_code == 200, result.text
        request_ids.add((await uow.solicitudes.for_alert(alert_id)).id)
    notices = (
        await uow.session.scalars(
            select(AlertaSistema).where(AlertaSistema.tipo == "AUTOAPROBACION")
        )
    ).all()
    assert len(notices) == 2
    assert {notice.id_solicitud for notice in notices} == request_ids
    assert len({notice.fecha_evaluacion_dia for notice in notices}) == 1
    assert (await client.get("/api/v1/alerts")).json()["meta"]["unreadCount"] == 2


async def test_notification_failure_rolls_back_flag_claim_and_stock(
    client, uow, as_user, admin_user, monkeypatch
):
    product = await seed_stock(uow)
    alert_id, dispatch_id = await queue_dispatch(uow, product, admin_user)
    original = AlertaRepository.create_self_approval_alert

    async def fail_after_insert(self, *args):
        await original(self, *args)
        raise validation_error("Fallo de prueba después del aviso")

    monkeypatch.setattr(AlertaRepository, "create_self_approval_alert", fail_after_insert)
    as_user(admin_user)
    result = await client.post(f"/api/v1/alerts/{alert_id}/approve")
    assert result.status_code == 422
    request = await uow.solicitudes.for_alert(alert_id)
    assert request.estado == "PENDIENTE" and request.autoaprobada is False
    assert request.id_usuario_resolutor is None
    await uow.session.refresh(product)
    assert product.stock_actual == 20
    assert (await client.get(f"/api/v1/despachos/{dispatch_id}")).json()["data"][
        "estado"
    ] == "PENDIENTE"
    for model in (AlertaSistema, MovimientoKardex):
        condition = (
            model.tipo == "AUTOAPROBACION"
            if model is AlertaSistema
            else model.id_producto == product.id
        )
        assert (
            await uow.session.scalar(select(func.count()).select_from(model).where(condition)) == 0
        )


@pytest.mark.parametrize("role", ["OPERATOR", "VIEWER"])
async def test_only_admin_can_approve_own_request(
    client, uow, as_user, operator_user, viewer_user, role
):
    product = await seed_stock(uow)
    alert_id, _ = await queue_dispatch(uow, product, operator_user)
    as_user(operator_user if role == "OPERATOR" else viewer_user)
    assert (await client.post(f"/api/v1/alerts/{alert_id}/approve")).status_code == 403
    request = await uow.solicitudes.for_alert(alert_id)
    assert request.estado == "PENDIENTE" and request.autoaprobada is False
