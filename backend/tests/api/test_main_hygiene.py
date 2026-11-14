"""Dead routes, enforced limits, and RFC 7807 validation."""

import uuid
from collections.abc import Callable, Iterator

import pytest
from httpx import AsyncClient

from app.core.rate_limit import limiter
from app.main import app
from app.models.usuario import Usuario


@pytest.fixture
def enforced_limits(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Isolate counters and enforce even with RATE_LIMIT_ENABLED=false."""
    monkeypatch.setattr(limiter, "enabled", True)
    limiter.reset()
    try:
        yield
    finally:
        limiter.reset()


async def test_dead_dispatch_route_and_openapi(client: AsyncClient) -> None:
    response = await client.get("/api/v1/dispatches")
    assert response.status_code == 404
    assert response.headers["content-type"] == "application/problem+json"
    schema = app.openapi()
    assert not any(path.startswith("/api/v1/dispatches") for path in schema["paths"])
    assert not any(
        "dispatches" in operation.get("tags", [])
        for path in schema["paths"].values()
        for operation in path.values()
    )


async def test_eleventh_login_is_rate_limited(client: AsyncClient, enforced_limits: None) -> None:
    # Failed attempts must consume the limit too; no tokens are written.
    body = {"email": f"missing-{uuid.uuid4().hex}@test.dev", "password": "incorrect"}
    for _ in range(10):
        assert (await client.post("/api/v1/auth/login", json=body)).status_code == 401
    response = await client.post("/api/v1/auth/login", json=body)
    assert response.status_code == 429
    assert response.headers["content-type"] == "application/problem+json"
    assert response.json() == {
        "type": "rate_limited",
        "title": "Límite de Solicitudes Excedido",
        "status": 429,
        "detail": "Demasiadas solicitudes. Intenta más tarde.",
    }


async def test_default_limit_is_enforced(
    client: AsyncClient,
    enforced_limits: None,
    as_user: Callable[[Usuario], None],
    viewer_user: Usuario,
) -> None:
    as_user(viewer_user)
    for _ in range(300):
        assert (await client.get("/api/v1/categories")).status_code == 200
    response = await client.get("/api/v1/categories")
    assert response.status_code == 429
    assert response.headers["content-type"] == "application/problem+json"
    assert response.json()["type"] == "rate_limited"

    # Both aliases stay available beyond the default limit for healthcheck polling.
    for path in ("/health", "/api/v1/health"):
        for _ in range(301):
            assert (await client.get(path)).status_code == 200


async def test_ingress_both_costs_returns_validation_problem(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    operator_user: Usuario,
) -> None:
    as_user(operator_user)
    response = await client.post(
        "/api/v1/stock-ingress",
        json={
            "productoId": str(uuid.uuid4()),
            "cantidadCajas": 1,
            "costoTotal": "10.00",
            "costoUnitario": "10.00",
        },
    )
    assert response.status_code == 422
    assert response.headers["content-type"] == "application/problem+json"
    assert response.json() == {
        "type": "validation_error",
        "title": "Error de Validación",
        "status": 422,
        "detail": "Los datos de la solicitud no son válidos.",
        "instance": "/api/v1/stock-ingress",
        "errors": [
            {
                "field": "body",
                "message": "Value error, Proporciona solo costo_total o costo_unitario, no ambos.",
            }
        ],
    }


async def test_missing_login_fields_return_field_errors(client: AsyncClient) -> None:
    response = await client.post("/api/v1/auth/login", json={})
    assert response.status_code == 422
    assert response.headers["content-type"] == "application/problem+json"
    assert response.json()["type"] == "validation_error"
    assert response.json()["errors"] == [
        {"field": "body.email", "message": "Field required"},
        {"field": "body.password", "message": "Field required"},
    ]
