import uuid
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select

from app.models.alerta_sistema import AlertaSistema
from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.producto import Producto
from app.tasks import expiring_lots, low_stock


async def test_tasks_keep_lots_separate_and_close_depleted_expiry(uow):
    cat = await uow.categorias.add(Categoria(nombre=f"Tasks {uuid.uuid4()}"))
    prod = await uow.productos.add(
        Producto(
            codigo=str(uuid.uuid4()),
            nombre="Expiry",
            id_categoria=cat.id,
            stock_actual=8,
            stock_minimo=10,
        )
    )
    lots = []
    for days in (-2, 20):
        lots.append(
            await uow.lotes.add(
                Lote(
                    id_producto=prod.id,
                    cantidad_inicial=4,
                    cantidad_actual=4,
                    costo_total=Decimal("4"),
                    costo_unitario=Decimal("1"),
                    fecha_vencimiento=date.today() + timedelta(days=days),
                )
            )
        )
    await uow.alertas.upsert_for_day(
        prod.id,
        "VENCIMIENTO",
        "WARNING",
        "yesterday",
        date.today() - timedelta(days=1),
        lote_id=lots[0].id,
    )
    await uow.commit()
    await expiring_lots._run()
    await expiring_lots._run()
    rows = (
        await uow.session.scalars(
            select(AlertaSistema).where(
                AlertaSistema.id_producto == prod.id, AlertaSistema.tipo == "VENCIMIENTO"
            )
        )
    ).all()
    assert len(rows) == 3
    yesterday = [r for r in rows if r.fecha_evaluacion_dia < date.today()]
    assert len(yesterday) == 1
    assert yesterday[0].estado == "RESUELTA" and yesterday[0].leida
    by_lot = {r.id_lote: r for r in rows if r.fecha_evaluacion_dia == date.today()}
    assert by_lot[lots[0].id].severidad == "CRITICAL"
    assert "vencido" in by_lot[lots[0].id].detalle
    assert by_lot[lots[1].id].severidad == "WARNING"
    lots[0].cantidad_actual = 0
    await uow.commit()
    await expiring_lots._run()
    await uow.session.refresh(by_lot[lots[0].id])
    assert by_lot[lots[0].id].estado == "RESUELTA"
    await low_stock.run_low_stock_evaluation()
    stock = (
        await uow.session.scalars(
            select(AlertaSistema).where(
                AlertaSistema.id_producto == prod.id, AlertaSistema.tipo == "STOCK_MINIMO"
            )
        )
    ).one()
    assert stock.severidad == "WARNING"
    prod.stock_actual = 0
    await uow.alertas.mark_read(stock.id)
    await uow.commit()
    await low_stock.run_low_stock_evaluation()
    await uow.session.refresh(stock)
    assert stock.severidad == "CRITICAL" and not stock.leida
