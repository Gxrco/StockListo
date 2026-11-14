"""Periodic task: collect expired carts’ reservation fields."""

from collections.abc import Awaitable
from typing import cast

from app.worker import celery_app, run_task


@celery_app.task(name="app.tasks.cart_audit.audit_expired_carts")
def audit_expired_carts() -> None:
    run_task(_run)


async def _run() -> None:
    from app.core.logging import get_logger
    from app.core.redis import get_redis

    redis = get_redis()
    # Check and delete atomically so a live cart's field cannot be removed.
    script = """
    if redis.call('EXISTS', KEYS[2]) == 0 then
        return redis.call('HDEL', KEYS[1], ARGV[1])
    end
    return 0
    """
    async for key in redis.scan_iter(match="reserva:lote:*"):
        for cart_id in await cast(Awaitable[list[str]], redis.hkeys(key)):
            await cast(
                Awaitable[object],
                redis.eval(script, 2, key, f"cart:{cart_id}:meta", cart_id),
            )

    log = get_logger("cart_audit")
    log.info("cart_audit_sweep_complete")
