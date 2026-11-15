"""T-20 exact reservations and stale approval resolution (isolated DB/Redis fixtures)."""

import uuid
from datetime import date, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.core.problems import Problem
from app.models.categoria import Categoria
from app.models.despacho import DespachoLinea
from app.models.lote import Lote
from app.models.producto import Producto
from app.services.dispatch_service import DispatchService


async def seed(uow, days=(1, 5)):
    category = await uow.categorias.add(Categoria(nombre=uuid.uuid4().hex))
    product = await uow.productos.add(
        Producto(
            codigo=uuid.uuid4().hex,
            nombre="Selección",
            id_categoria=category.id,
            stock_actual=20,
            stock_minimo=0,
        )
    )
    lots = []
    for index, day in enumerate(days):
        lots.append(
            await uow.lotes.add(
                Lote(
                    id_producto=product.id,
                    cantidad_inicial=10,
                    cantidad_actual=10,
                    unidades_por_caja=5 + index,
                    costo_total=Decimal(10 * (index + 1)),
                    costo_unitario=Decimal(index + 1),
                    fecha_vencimiento=date.today() + timedelta(days=day),
                )
            )
        )
    await uow.commit()
    return product, lots


async def pick(service, user, product, lots, amounts, **kwargs):
    cart_id = (await service.create_cart(user.id))["cartId"]
    return await service.add_item(
        cart_id,
        product.id,
        sum(amounts),
        "unidad",
        user.id,
        lotes=[
            {"loteId": str(lot.id), "cantidad": qty} for lot, qty in zip(lots, amounts, strict=True)
        ],
        **kwargs,
    )


def payload(user, product, lot, quantity=8):
    return {
        "usuarioId": str(user.id),
        "totalUnidades": quantity,
        "totalCosto": "8",
        "items": [
            {
                "lineId": "line",
                "productoId": str(product.id),
                "productoNombre": product.nombre,
                "cantidad": quantity,
                "unit": "unidad",
                "lotes": [{"loteId": str(lot.id), "cantidad": quantity, "costoUnitario": "1"}],
            }
        ],
    }


async def test_manual_exact_two_lots_and_atomic_failure(uow, operator_user, redis_client):
    product, lots = await seed(uow)
    service = DispatchService(uow)
    first = await pick(service, operator_user, product, lots, [3, 6])
    assert [entry["cantidad"] for entry in first["lotes"]] == [3, 6]
    with pytest.raises(Problem) as error:
        await pick(service, operator_user, product, lots, [2, 5])
    assert error.value.type == "out_of_stock"
    # A failure on the second lot reserves nothing on the first.
    assert sum(map(int, (await redis_client.hvals(f"reserva:lote:{lots[0].id}")))) == 3
    with pytest.raises(Problem):
        await pick(service, operator_user, product, lots[:1], [8])


async def test_expired_requires_admin_and_flag(uow, admin_user, operator_user):
    product, lots = await seed(uow, days=(-1, 5))
    service = DispatchService(uow)
    with pytest.raises(Problem) as error:
        await pick(service, admin_user, product, lots[:1], [2], usuario_role="ADMIN")
    assert error.value.type == "validation_error"
    with pytest.raises(Problem) as error:
        await pick(service, operator_user, product, lots[:1], [2], permitir_vencido=True)
    assert error.value.type == "forbidden"
    result = await pick(
        service, admin_user, product, lots[:1], [2], usuario_role="ADMIN", permitir_vencido=True
    )
    assert result["lotes"][0]["cantidad"] == 2


@pytest.mark.parametrize("version", [None, 2])
async def test_approval_reallocates_and_records_actual_note_lines(
    uow, admin_user, operator_user, version, monkeypatch
):
    product, lots = await seed(uow)
    service = DispatchService(uow)
    request = payload(operator_user, product, lots[0])
    if version:
        await pick(service, operator_user, product, lots[:1], [8])
        cart_keys = await service.redis.keys("cart:*:meta")
        queued = await service.checkout(
            cart_keys[0].split(":")[1], operator_user.id, "OPERATOR", "Bodega"
        )
        alert = await uow.alertas.find_by_id(uuid.UUID(queued["alertaId"]))
        request = await uow.solicitudes.payload_for_alert(alert.id)
    lots[0].cantidad_actual = 0
    product.stock_actual = 10
    await uow.session.flush()
    preview = await service.preview_payload(request)
    assert set(preview) == {"lines", "ejecutable", "totalCosto"}
    assert preview["ejecutable"] and preview["lines"][0]["cambio"]
    assert preview["lines"][0]["lotesActuales"][0]["loteId"] == str(lots[1].id)
    assert Decimal(preview["totalCosto"]) == 16

    async def no_commit():
        pytest.fail("Approval must not commit")

    monkeypatch.setattr(uow, "commit", no_commit)
    result = await service.execute_from_payload(request, admin_user.id)
    if version:
        assert result["despachoId"] == queued["despachoId"]
    lines = (
        await uow.session.scalars(
            select(DespachoLinea).where(
                DespachoLinea.id_despacho == uuid.UUID(result["despachoId"])
            )
        )
    ).all()
    assert [(line.id_lote, line.cantidad) for line in lines] == [(lots[1].id, 8)]
    assert lots[1].cantidad_actual == 2


async def test_preview_and_approval_exclude_live_reservations_and_report_shortfall(uow, admin_user):
    product, lots = await seed(uow)
    service = DispatchService(uow)
    await pick(service, admin_user, product, lots[1:], [7])
    lots[0].cantidad_actual = 0
    request = payload(admin_user, product, lots[0])
    preview = await service.preview_payload(request)
    assert not preview["ejecutable"]
    assert preview["lines"][0]["faltante"] == 5
    assert lots[1].cantidad_actual == 10
    with pytest.raises(Problem) as error:
        await service.execute_from_payload(request, admin_user.id)
    assert error.value.type == "out_of_stock"
    assert str(product.id) in error.value.detail and "5 unidades" in error.value.detail


async def test_preview_accounts_for_multiple_lines_of_same_product(uow, admin_user):
    product, lots = await seed(uow)
    service = DispatchService(uow)
    request = payload(admin_user, product, lots[0], 12)
    request["items"].append({**request["items"][0], "lineId": "second"})
    preview = await service.preview_payload(request)
    assert [line["faltante"] for line in preview["lines"]] == [0, 4]


@pytest.mark.parametrize("stale", [False, True])
async def test_approval_ignores_own_cart_reservations(uow, admin_user, stale):
    product, lots = await seed(uow)
    service = DispatchService(uow)
    cart_id = (await service.create_cart(admin_user.id))["cartId"]
    await service.add_item(
        cart_id,
        product.id,
        8,
        "unidad",
        admin_user.id,
        lotes=[{"loteId": str(lots[1].id), "cantidad": 8}],
    )
    await pick(service, admin_user, product, lots[1:], [2])
    request = payload(admin_user, product, lots[0] if stale else lots[1])
    request["cartId"] = cart_id
    lots[0].cantidad_actual = 0
    product.stock_actual = 10
    await uow.session.flush()

    preview = await service.preview_payload(request)
    assert preview["ejecutable"]
    assert preview["lines"][0]["cambio"] == stale
    assert preview["lines"][0]["lotesActuales"][0]["loteId"] == str(lots[1].id)
    result = await service.execute_from_payload(request, admin_user.id)
    assert result["status"] == "DESPACHO"
    assert lots[1].cantidad_actual == 2

    # Other live carts still reserve the remaining stock.
    other_request = payload(admin_user, product, lots[1], quantity=1)
    other_request["cartId"] = cart_id
    with pytest.raises(Problem) as error:
        await service.execute_from_payload(other_request, admin_user.id)
    assert error.value.type == "out_of_stock"
