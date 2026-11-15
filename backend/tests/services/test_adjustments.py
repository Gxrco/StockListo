"""Stock, cost, cumulative returns and real row-lock serialization."""

import asyncio
import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.core.problems import Problem
from app.models.categoria import Categoria
from app.models.despacho import Despacho, DespachoLinea
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.models.usuario import Usuario
from app.schemas.ajuste import AjusteCreate, DevolucionCreate
from app.services.adjustment_service import AdjustmentService
from app.services.dispatch_service import DispatchService


async def seed(uow):
    category = await uow.categorias.add(Categoria(nombre=f"Ajustes {uuid.uuid4()}"))
    product = await uow.productos.add(
        Producto(
            codigo=str(uuid.uuid4()),
            nombre="Ajustable",
            id_categoria=category.id,
            stock_actual=5,
            costo_promedio_ponderado=Decimal("4"),
            stock_minimo=0,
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


async def test_signed_adjustments_bounds_and_append_only_cost(uow, admin_user):
    product, lot = await seed(uow)
    service = AdjustmentService(uow)
    first = await service.register(
        AjusteCreate(lote_id=lot.id, cantidad=-2, motivo="DANO"), admin_user.id, "ADMIN"
    )
    assert (lot.cantidad_actual, product.stock_actual) == (3, 3)
    assert product.costo_promedio_ponderado == Decimal("4")
    second = await service.register(
        AjusteCreate(lote_id=lot.id, cantidad=2, motivo="CONTEO"), admin_user.id, "ADMIN"
    )
    assert product.costo_promedio_ponderado == Decimal("3.2000")
    for quantity in (-6, 6):
        with pytest.raises(Problem) as error:
            await service.register(
                AjusteCreate(lote_id=lot.id, cantidad=quantity, motivo="OTRO"),
                admin_user.id,
                "ADMIN",
            )
        assert error.value.type == "validation_error"
    rows = (
        await uow.session.scalars(
            select(MovimientoKardex)
            .where(MovimientoKardex.id_lote == lot.id)
            .order_by(MovimientoKardex.saldo_post_movimiento)
        )
    ).all()
    assert [(r.tipo, r.cantidad, r.saldo_post_movimiento) for r in rows] == [
        ("AJUSTE", -2, 3),
        ("AJUSTE", 2, 5),
    ]
    assert rows[0].referencia == first["ajusteId"]
    assert rows[1].referencia == second["ajusteId"]


async def test_cumulative_returns_same_lot_and_cost(uow, admin_user):
    product, lot = await seed(uow)
    note = Despacho(
        estado="EJECUTADO",
        id_usuario=admin_user.id,
        destino="Bodega",
        total_unidades=5,
        total_costo=Decimal("10"),
    )
    await uow.despachos.add(note, [])
    line = DespachoLinea(
        id_despacho=note.id,
        id_producto=product.id,
        id_lote=lot.id,
        cantidad=5,
        unidad_presentacion="unidad",
        cantidad_presentacion=5,
        costo_unitario=Decimal("2"),
    )
    uow.session.add(line)
    await uow.commit()
    service = AdjustmentService(uow)
    for quantity in (2, 3):
        await service.register(
            DevolucionCreate(despacho_id=note.id, linea_id=line.id, cantidad=quantity),
            admin_user.id,
            "ADMIN",
        )
    assert line.cantidad_devuelta == 5
    assert lot.cantidad_actual == product.stock_actual == 10
    assert product.costo_promedio_ponderado == Decimal("3.0000")
    with pytest.raises(Problem):
        await service.register(
            DevolucionCreate(despacho_id=note.id, linea_id=line.id, cantidad=1),
            admin_user.id,
            "ADMIN",
        )
    rows = (
        await uow.session.scalars(
            select(MovimientoKardex).where(MovimientoKardex.id_lote == lot.id)
        )
    ).all()
    assert sum(r.cantidad for r in rows) == 5
    assert all(r.tipo == "DEVOLUCION" and r.referencia == f"DEV-{note.numero}" for r in rows)


async def test_queue_replay_no_commit_and_revalidation(uow, admin_user, operator_user, monkeypatch):
    product, lot = await seed(uow)
    service = AdjustmentService(uow)
    result = await service.register(
        AjusteCreate(lote_id=lot.id, cantidad=-4, motivo="CONTEO"), operator_user.id, "OPERATOR"
    )
    assert lot.cantidad_actual == product.stock_actual == 5
    alert = await uow.alertas.find_by_id(uuid.UUID(result["alertaId"]))
    assert alert.tipo == "AJUSTE_PENDIENTE" and alert.id_producto is None
    payload = await uow.solicitudes.payload_for_alert(alert.id)
    assert payload["version"] == 2

    async def no_commit():
        pytest.fail("Approval replay must not commit")

    monkeypatch.setattr(uow, "commit", no_commit)
    lot.cantidad_actual = product.stock_actual = 2
    await uow.session.flush()
    with pytest.raises(Problem):
        await service.execute_from_payload(payload, admin_user.id)
    lot.cantidad_actual = product.stock_actual = 5
    await uow.session.flush()
    await service.execute_from_payload(payload, admin_user.id)
    assert lot.cantidad_actual == product.stock_actual == 1
    row = await uow.session.scalar(
        select(MovimientoKardex).where(MovimientoKardex.id_lote == lot.id)
    )
    assert row.id_usuario == operator_user.id and row.id_usuario_autoriza == admin_user.id


async def test_adjustment_and_dispatch_serialize(two_sessions):
    first, second = two_sessions
    async with first() as setup:
        user = await setup.usuarios.add(
            Usuario(
                nombre="Concurrente",
                email=f"{uuid.uuid4()}@example.com",
                hashed_password="unused",
                rol="ADMIN",
                activo=True,
            )
        )
        product, lot = await seed(setup)
        user_id, product_id, lot_id = user.id, product.id, lot.id
    async with first() as adjusting:
        # Hold stock locks across the competing dispatch attempt.
        locked = await adjusting.lotes.get_for_update(lot_id)
        started = asyncio.Event()

        async def dispatch():
            async with second() as other:
                started.set()
                return await DispatchService(other).execute_from_payload(
                    {
                        "usuarioId": str(user_id),
                        "cartId": str(uuid.uuid4()),
                        "items": [
                            {
                                "lineId": "one",
                                "productoId": str(product_id),
                                "productoNombre": "Ajustable",
                                "cantidad": 4,
                                "lotes": [
                                    {"loteId": str(lot_id), "cantidad": 4, "costoUnitario": "2"}
                                ],
                            }
                        ],
                        "totalUnidades": 4,
                        "totalCosto": "8",
                    },
                    user_id,
                )

        task = asyncio.create_task(dispatch())
        try:
            await started.wait()
            with pytest.raises(TimeoutError):
                await asyncio.wait_for(asyncio.shield(task), timeout=0.15)
            await AdjustmentService(adjusting).register(
                AjusteCreate(lote_id=locked.id, cantidad=-3, motivo="DANO"), user_id, "ADMIN"
            )
            with pytest.raises(Problem) as error:
                await asyncio.wait_for(task, timeout=5)
            assert error.value.type == "out_of_stock"
        finally:
            if not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
    async with first() as check:
        assert (await check.lotes.find_by_id(lot_id)).cantidad_actual == 2
        assert (await check.productos.find_by_id(product_id)).stock_actual == 2


async def test_concurrent_returns_never_exceed_dispatch_line(two_sessions):
    first, second = two_sessions
    async with first() as setup:
        user = await setup.usuarios.add(
            Usuario(
                nombre="Devoluciones",
                email=f"{uuid.uuid4()}@example.com",
                hashed_password="unused",
                rol="ADMIN",
                activo=True,
            )
        )
        product, lot = await seed(setup)
        note = Despacho(
            estado="EJECUTADO",
            id_usuario=user.id,
            destino="Prueba",
            total_unidades=5,
            total_costo=Decimal("10"),
        )
        await setup.despachos.add(note, [])
        line = DespachoLinea(
            id_despacho=note.id,
            id_producto=product.id,
            id_lote=lot.id,
            cantidad=5,
            cantidad_presentacion=5,
            unidad_presentacion="unidad",
            costo_unitario=Decimal("2"),
        )
        setup.session.add(line)
        await setup.commit()
        user_id, line_id, lot_id = user.id, line.id, lot.id
        body = DevolucionCreate(despacho_id=note.id, linea_id=line.id, cantidad=4)
    async with first() as returning:
        # Hold the rows in the services' lock order (lot, product, line) so the
        # competing return blocks on the lot exactly as a real concurrent return would.
        await returning.lotes.get_for_update(lot_id)
        await returning.productos.get_for_update(product.id)
        await returning.despachos.line_for_update(line_id)
        started = asyncio.Event()

        async def competing_return():
            async with second() as other:
                started.set()
                return await AdjustmentService(other).register(body, user_id, "ADMIN")

        task = asyncio.create_task(competing_return())
        try:
            await started.wait()
            with pytest.raises(TimeoutError):
                await asyncio.wait_for(asyncio.shield(task), timeout=0.15)
            await AdjustmentService(returning).register(body, user_id, "ADMIN")
            with pytest.raises(Problem) as error:
                await asyncio.wait_for(task, timeout=5)
            assert error.value.type == "validation_error"
        finally:
            if not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
    async with first() as check:
        assert (await check.despachos.line_for_update(line_id)).cantidad_devuelta == 4
        assert (await check.lotes.find_by_id(lot_id)).cantidad_actual == 9
