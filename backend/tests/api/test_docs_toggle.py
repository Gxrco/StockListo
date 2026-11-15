"""Documentation routes follow the app setting at factory creation time."""

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import settings
from app.main import create_app


@pytest.mark.parametrize("enabled", [True, False])
async def test_docs_toggle(monkeypatch, enabled):
    monkeypatch.setattr(settings, "API_DOCS_ENABLED", enabled)
    app = create_app()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for path in ("/api/docs", "/api/redoc", "/api/openapi.json"):
            response = await client.get(path)
            assert response.status_code == (200 if enabled else 404)
        assert (await client.get("/health")).status_code == 200
