"""Expire stale PENDIENTE and DEVUELTA requests together with their dispatch note."""

from datetime import UTC, datetime, timedelta

from app.core.config import settings
from app.db.uow import AsyncUnitOfWork
from app.services.dispatch_service import DispatchService
from app.worker import celery_app, run_task


@celery_app.task(name="app.tasks.request_expiry.expire_requests")
def expire_requests() -> None:
    run_task(run_request_expiry)


async def run_request_expiry() -> None:
    cutoff = datetime.now(UTC) - timedelta(days=settings.REQUEST_EXPIRY_DAYS)
    async with AsyncUnitOfWork() as uow:
        for request in await uow.alertas.list_expired_requests(cutoff):
            if not await uow.alertas.claim_for_resolution(
                request.id, "VENCIDA", None, "Vencida automáticamente"
            ):
                continue
            if request.tipo == "DESPACHO_PENDIENTE":
                await DispatchService(uow).reject_from_payload(
                    await uow.solicitudes.payload_for_alert(request.id), "VENCIDO"
                )
        await uow.commit()
