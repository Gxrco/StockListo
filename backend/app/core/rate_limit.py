"""Shared, per-process rate limiter; RATE_LIMIT_ENABLED=false disables enforcement."""

import os

from limits import parse
from slowapi import Limiter
from slowapi.util import get_remote_address
from starlette.requests import Request
from starlette.types import ASGIApp, Receive, Scope, Send

from app.core.problems import rate_limited

DEFAULT_LIMIT = "300/minute"
_default_limit = parse(DEFAULT_LIMIT)

limiter = Limiter(
    key_func=get_remote_address,
    default_limits=[DEFAULT_LIMIT],
    enabled=os.getenv("RATE_LIMIT_ENABLED", "true").lower() not in {"0", "false", "no"},
)


class DefaultRateLimitMiddleware:
    """Enforce the shared API budget without relying on router introspection."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] == "http"
            and limiter.enabled
            and scope["path"].startswith("/api/")
            and scope["path"] != "/api/v1/health"
        ):
            key = get_remote_address(Request(scope))
            if not limiter.limiter.hit(_default_limit, "default-api", key):
                await rate_limited().response()(scope, receive, send)
                return
        await self.app(scope, receive, send)
