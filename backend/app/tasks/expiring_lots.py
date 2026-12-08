"""Periodic task: evaluate lots expiring within the configured window."""

from datetime import timedelta

from celery import Task

from app.core.clock import business_today, business_tz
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


    async with AsyncUnitOfWork() as uow:
        policy = await load_policy(uow)
        today = business_today(business_tz(policy))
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
                    Lote.activo.is_(True),
                    Producto.activo.is_(True),
                    Lote.cantidad_actual > 0,
                )
            )
        )
        rows = result.all()
        await uow.alertas.resolve_stale_expiry_alerts({lote.id for lote, _ in rows})
        for lote, prod in rows:
            if lote.fecha_vencimiento is None:
                continue
            dias_restantes = (lote.fecha_vencimiento - today).days
            severidad = "CRITICAL" if dias_restantes <= critical_days else "WARNING"
            vencimiento = "vencido" if dias_restantes < 0 else f"vence en {dias_restantes} días"
            detalle = (
                f"{prod.nombre}: lote {lote.id} {vencimiento} "
                f"({lote.fecha_vencimiento.isoformat()}), {lote.cantidad_actual} unidades."
            )
            await uow.alertas.upsert_for_day(
                producto_id=prod.id,
                tipo="VENCIMIENTO",
                severidad=severidad,
                detalle=detalle,
                dia=today,
                lote_id=lote.id,
            )
        await uow.commit()
