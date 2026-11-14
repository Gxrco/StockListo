"""Periodic task: evaluate lots expiring within the configured window."""

from datetime import date, timedelta

from celery import Task

from app.core.policy import load_policy
from app.worker import celery_app, run_task


@celery_app.task(name="app.tasks.expiring_lots.evaluate_expiring_lots", bind=True, max_retries=3)
def evaluate_expiring_lots(self: Task) -> None:
    run_task(_run)


async def _run() -> None:
    from sqlalchemy import and_, select

    from app.db.uow import AsyncUnitOfWork
    from app.models.lote import Lote
    from app.models.producto import Producto

    today = date.today()

    async with AsyncUnitOfWork() as uow:
        policy = await load_policy(uow)
        if not policy.alertas_vencimiento_activas:
            return
        window = policy.dias_anticipacion_vencimiento
        cutoff = today + timedelta(days=window)
        critical_days = max(1, window // 4)
        result = await uow.session.execute(
            select(Lote, Producto)
            .join(Producto, Lote.id_producto == Producto.id)
            .where(
                and_(
                    Lote.fecha_vencimiento.is_not(None),
                    Lote.fecha_vencimiento <= cutoff,
                    Lote.fecha_vencimiento >= today,
                    Lote.cantidad_actual > 0,
                )
            )
        )
        for lote, prod in result.all():
            if lote.fecha_vencimiento is None:
                continue
            dias_restantes = (lote.fecha_vencimiento - today).days
            severidad = "CRITICAL" if dias_restantes <= critical_days else "WARNING"
            detalle = (
                f"{prod.nombre}: lote vence en {dias_restantes} días "
                f"({lote.fecha_vencimiento.isoformat()}), {lote.cantidad_actual} unidades."
            )
            await uow.alertas.upsert_for_day(
                producto_id=prod.id,
                tipo="VENCIMIENTO",
                severidad=severidad,
                detalle=detalle,
                dia=today,
            )
        await uow.commit()
