"""Request link fields through both dispatch read routes, without external services."""

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.dialects import postgresql

from app.api.v1.routers import despachos
from app.core.security import CurrentUser, get_current_user
from app.main import app
from app.repositories.despacho_repo import DespachoRepository


@pytest.fixture(scope="session", autouse=True)
def engine():
    yield None


@pytest.fixture(autouse=True)
def redis_client():
    yield None


@pytest.mark.parametrize("linked", [True, False])
async def test_dispatch_list_and_detail_expose_nullable_request_link(monkeypatch, linked):
    user_id = uuid.uuid4()
    note = SimpleNamespace(
        id=uuid.uuid4(), numero=42, estado="PENDIENTE", id_usuario=user_id,
        id_usuario_autoriza=None, destino="Hospital", observaciones=None,
        total_unidades=2, total_costo=Decimal("2.5000"), id_alerta=None,
        created_at=datetime(2026, 12, 8, 12, tzinfo=UTC), fecha_ejecucion=None,
    )
    request = SimpleNamespace(id=uuid.uuid4(), numero=87, autoaprobada=False) if linked else None
    session = SimpleNamespace(
        get=AsyncMock(return_value=SimpleNamespace(nombre="Olga")),
        scalar=AsyncMock(return_value=request),
        execute=AsyncMock(return_value=SimpleNamespace(all=lambda: [])),
    )
    repo = DespachoRepository(session)
    repo.get = AsyncMock(return_value=note)

    async def page(**kwargs):
        assert kwargs["owner"] == user_id
        return [await repo.header(note)], 1

    repo.page = page

    class FakeUow:
        async def __aenter__(self):
            return SimpleNamespace(despachos=repo, session=session)

        async def __aexit__(self, *args):
            pass

    monkeypatch.setattr(despachos, "AsyncUnitOfWork", FakeUow)
    monkeypatch.setattr(despachos, "load_business_tz", AsyncMock(return_value=None))
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=str(user_id), role="OPERATOR", email="o@test.dev"
    )
    try:
        async with AsyncClient(transport=ASGITransport(app), base_url="http://test") as client:
            listing = await client.get("/api/v1/despachos")
            detail = await client.get(f"/api/v1/despachos/{note.id}")
        assert listing.status_code == detail.status_code == 200
        for header in (listing.json()["data"][0], detail.json()["data"]):
            assert header["solicitudId"] == (str(request.id) if linked else None)
            assert header["solicitudReferencia"] == ("SOL-87" if linked else None)
        # Returns can reference the same note; only its DESPACHO request is linked.
        for call in session.scalar.await_args_list:
            statement = call.args[0].compile(dialect=postgresql.dialect())
            assert "solicitudes.id_despacho =" in str(statement)
            assert "DESPACHO" in statement.params.values()
    finally:
        app.dependency_overrides.pop(get_current_user, None)
