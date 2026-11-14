"""Periodic task: evaluate products below minimum stock."""

from datetime import date

from celery import Task

from app.core.policy import load_policy
from app.worker import celery_app, run_task


@celery_app.task(name="app.tasks.low_stock.evaluate_low_stock", bind=True, max_retries=3)
def evaluate_low_stock(self: Task) -> None:
    run_task(run_low_stock_evaluation)


async def run_low_stock_evaluation() -> None:
    from app.db.uow import AsyncUnitOfWork

    today = date.today()
    async with AsyncUnitOfWork() as uow:
        policy = await load_policy(uow)
        if not policy.alertas_stock_activas:
            return
        low = await uow.productos.find_low_stock()
        low_product_ids = {p.id for p in low}
        await uow.alertas.resolve_stale_stock_alerts(low_product_ids)
        for p in low:
            is_critical = p.stock_actual <= (p.stock_minimo * 0.5)
            severidad = "CRITICAL" if is_critical else "WARNING"
            detalle = f"{p.nombre}: stock actual {p.stock_actual}, mínimo {p.stock_minimo}."
            await uow.alertas.upsert_for_day(
                producto_id=p.id,
                tipo="STOCK_MINIMO",
                severidad=severidad,
                detalle=detalle,
                dia=today,
            )
        await uow.commit()
