"""Celery application with Beat schedule."""

import asyncio
from collections.abc import Awaitable, Callable

from celery import Celery
from celery.schedules import crontab

from app.core.config import settings

celery_app = Celery(
    "stocklisto",
    broker=settings.REDIS_URL,
    backend=settings.REDIS_URL,
    include=[
        "app.tasks.low_stock",
        "app.tasks.expiring_lots",
        "app.tasks.cart_audit",
        "app.tasks.request_expiry",
    ],
)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    timezone="UTC",
    enable_utc=True,
    beat_schedule={
        "evaluate-low-stock-every-5min": {
            "task": "app.tasks.low_stock.evaluate_low_stock",
            "schedule": 300,
        },
        "evaluate-expiring-lots-daily": {
            "task": "app.tasks.expiring_lots.evaluate_expiring_lots",
            "schedule": crontab(hour=6, minute=0),
        },
        "expire-requests-daily": {
            "task": "app.tasks.request_expiry.expire_requests",
            "schedule": crontab(hour=6, minute=30),
        },
        "cart-audit-every-minute": {
            "task": "app.tasks.cart_audit.audit_expired_carts",
            "schedule": 60,
        },
    },
)


def run_task(body: Callable[[], Awaitable[None]]) -> None:
    """Close loop-bound pools while their event loop is still alive."""

    async def run() -> None:
        from app.core.redis import get_redis
        from app.db.session import engine

        try:
            await body()
        finally:
            try:
                await engine.dispose()
            finally:
                await get_redis().connection_pool.disconnect()

    asyncio.run(run())
