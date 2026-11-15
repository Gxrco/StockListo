"""Dispatch note lifecycle, legacy replay and atomic stock linkage."""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.core.problems import Problem
from app.models.categoria import Categoria
from app.models.despacho import DespachoLinea
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.repositories.report_repo import ReportRepository
from app.services.dispatch_service import DispatchService


async def stocked_cart(uow, user):
    category = await uow.categorias.add(Categoria(nombre=f"Nota {uuid.uuid4().hex}"))
    product = await uow.productos.add(
        Producto(
            codigo=uuid.uuid4().hex,
            nombre="Producto nota",
            id_categoria=category.id,
            stock_actual=12,
            stock_minimo=0,
        )
    )
    for _ in range(2):
        await uow.lotes.add(
            Lote(
                id_producto=product.id,
                cantidad_inicial=6,
                cantidad_actual=6,
                unidades_por_caja=3,
                costo_total=Decimal("7.5"),
                costo_unitario=Decimal("1.25"),
            )
        )
    await uow.commit()
    service = DispatchService(uow)
    cart_id = (await service.create_cart(user.id))["cartId"]
    await service.add_item(cart_id, product.id, 3, "caja", user.id)
    return service, cart_id, product


async def test_direct_note_links_every_lot_and_counts_one_operation(uow, admin_user):
    service, cart_id, product = await stocked_cart(uow, admin_user)
    before = (await ReportRepository(uow.session).dashboard())["despachosMes"]
    result = await service.checkout(cart_id, admin_user.id, "ADMIN", "Bodega", "Entrega completa")
    note = await uow.despachos.get(uuid.UUID(result["despachoId"]))
    assert note.estado == "EJECUTADO"
    assert note.fecha_ejecucion is not None
    assert note.numero > 0
    assert note.total_costo == Decimal("11.25")
    assert product.stock_actual == 3
    detail = await uow.despachos.detail(note)
    assert len(detail["lineas"]) == 2
    assert sum(line["cantidadPresentacion"] for line in detail["lineas"]) == 3
    movements = (
        await uow.session.scalars(
            select(MovimientoKardex).where(MovimientoKardex.referencia == cart_id)
        )
    ).all()
    assert len(movements) == 2
    assert all(movement.id_despacho == note.id for movement in movements)
    assert (await ReportRepository(uow.session).dashboard())["despachosMes"] == before + 1


async def test_queued_note_approval_reuses_header_and_lines(uow, operator_user, admin_user):
    service, cart_id, product = await stocked_cart(uow, operator_user)
    result = await service.checkout(cart_id, operator_user.id, "OPERATOR", "Clínica")
    note = await uow.despachos.get(uuid.UUID(result["despachoId"]))
    assert note.estado == "PENDIENTE"
    assert product.stock_actual == 12
    alert = await uow.alertas.find_by_id(note.id_alerta)
    payload = await uow.solicitudes.payload_for_alert(alert.id)
    assert payload["version"] == 2
    # The association must work with just the alert id too.
    del payload["despachoId"]
    approved = await service.execute_from_payload(payload, admin_user.id)
    assert approved["despachoId"] == result["despachoId"]
    assert note.estado == "EJECUTADO"
    assert note.id_usuario_autoriza == admin_user.id
    assert product.stock_actual == 3
    assert len((await uow.despachos.detail(note))["lineas"]) == 2
    with pytest.raises(Problem) as error:
        await service.execute_from_payload(payload, admin_user.id)
    assert error.value.type == "conflict"


async def test_rejection_preserves_stock(uow, operator_user):
    service, cart_id, product = await stocked_cart(uow, operator_user)
    result = await service.checkout(cart_id, operator_user.id, "OPERATOR")
    note = await uow.despachos.get(uuid.UUID(result["despachoId"]))
    alert = await uow.alertas.find_by_id(note.id_alerta)
    await service.reject_from_payload(await uow.solicitudes.payload_for_alert(alert.id))
    assert note.estado == "RECHAZADO"
    assert note.fecha_ejecucion is None
    assert product.stock_actual == 12


async def test_v1_replay_creates_note_and_links_original_alert(uow, operator_user, admin_user):
    service, cart_id, product = await stocked_cart(uow, operator_user)
    cart = await service.get_cart(cart_id)
    for item in cart["items"]:
        item.pop("unit", None)
        item.pop("cantidadSolicitada", None)
        for lot in item["lotes"]:
            lot.pop("cantidadPresentacion", None)
            lot.pop("unidadesPorCaja", None)
    payload = {
        "usuarioId": str(operator_user.id),
        "cartId": cart_id,
        "items": cart["items"],
        "totalUnidades": 9,
        "totalCosto": "11.25",
    }
    alert = await uow.alertas.create_auth_alert(
        tipo="DESPACHO_PENDIENTE",
        severidad="INFO",
        detalle="Solicitud anterior",
        payload=payload,
        id_usuario_solicitante=operator_user.id,
    )
    payload = await uow.solicitudes.payload_for_alert(alert.id)
    result = await service.execute_from_payload(payload, admin_user.id)
    note = await uow.despachos.get(uuid.UUID(result["despachoId"]))
    assert note.id_alerta == alert.id
    assert note.estado == "EJECUTADO"
    assert product.stock_actual == 3
    lines = (
        await uow.session.scalars(select(DespachoLinea).where(DespachoLinea.id_despacho == note.id))
    ).all()
    assert all(
        line.unidad_presentacion == "unidad" and line.cantidad_presentacion == line.cantidad
        for line in lines
    )


async def test_failed_approval_keeps_note_pending(uow, operator_user, admin_user):
    service, cart_id, product = await stocked_cart(uow, operator_user)
    result = await service.checkout(cart_id, operator_user.id, "OPERATOR")
    note = await uow.despachos.get(uuid.UUID(result["despachoId"]))
    alert = await uow.alertas.find_by_id(note.id_alerta)
    product.activo = False
    await uow.session.flush()
    with pytest.raises(Problem):
        await service.execute_from_payload(
            await uow.solicitudes.payload_for_alert(alert.id), admin_user.id
        )
    assert note.estado == "PENDIENTE"
    assert note.fecha_ejecucion is None
