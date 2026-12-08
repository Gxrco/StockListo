"""DB-free HTTP/serialization checks; run with pytest --noconftest on this file."""

from __future__ import annotations

import csv
import io
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from openpyxl import load_workbook

from app.api.v1.routers import kardex
from app.core.problems import Problem, problem_exception_handler
from app.core.security import CurrentUser, get_current_user


@pytest.fixture
async def export_client(monkeypatch: pytest.MonkeyPatch):
    product = SimpleNamespace(
        codigo="=P-1",
        nombre="Medicamento",
        unidad_base="unidad",
        categoria=SimpleNamespace(nombre="Medicinas"),
    )
    products = SimpleNamespace(find_with_categoria=AsyncMock(return_value=product))
    bounds = []

    async def export_rows(product_id, start, end):
        bounds.append((start, end))
        yield {
            "fecha_movimiento": datetime(2026, 12, 1, 6, tzinfo=UTC),
            "tipo": "INGRESO",
            "referencia": "=formula",
            "id_lote": None,
            "usuario_nombre": "Operadora",
            "autorizador_nombre": None,
            "cantidad": 3,
            "saldo_calculado": 23,
            "costo_unitario": Decimal("2.1234"),
        }
        yield {
            "fecha_movimiento": datetime(2026, 12, 2, 5, tzinfo=UTC),
            "tipo": "DESPACHO",
            "referencia": "REF-2",
            "id_lote": None,
            "usuario_nombre": "Operadora",
            "autorizador_nombre": "Administradora",
            "cantidad": -2,
            "saldo_calculado": 21,
            "costo_unitario": Decimal("2.1234"),
        }

    @asynccontextmanager
    async def unit_of_work():
        yield SimpleNamespace(
            productos=products,
            kardex=SimpleNamespace(export_with_running_balance=export_rows),
        )

    monkeypatch.setattr(kardex, "AsyncUnitOfWork", unit_of_work)
    monkeypatch.setattr(
        kardex,
        "load_policy",
        AsyncMock(return_value=SimpleNamespace(zona_horaria="America/Guatemala")),
    )
    app = FastAPI()
    app.include_router(kardex.router, prefix="/kardex")
    app.add_exception_handler(Problem, problem_exception_handler)
    async with AsyncClient(transport=ASGITransport(app), base_url="http://test") as client:
        yield client, app, products, bounds


@pytest.mark.parametrize("role", ["ADMIN", "OPERATOR", "VIEWER"])
@pytest.mark.parametrize("format_", ["csv", "xlsx"])
async def test_export_serialization_and_any_role(export_client, role: str, format_: str) -> None:
    client, app, _, bounds = export_client
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=str(uuid.uuid4()), email="user@example.com", role=role
    )
    response = await client.get(
        f"/kardex/products/{uuid.uuid4()}/export",
        params={
            "from": "2026-12-01",
            "to": "2026-12-01",
            "format": format_,
        },
    )
    assert response.status_code == 200
    assert bounds == [
        (datetime(2026, 12, 1, 6, tzinfo=UTC), datetime(2026, 12, 2, 5, 59, 59, 999999, tzinfo=UTC))
    ]
    if format_ == "csv":
        rows = list(csv.DictReader(io.StringIO(response.text)))
        assert rows[0]["referencia"] == "'=formula"
    else:
        workbook = load_workbook(io.BytesIO(response.content))
        sheet = workbook.active
        assert sheet is not None
        assert sheet["B2"].value == "=P-1"
        assert sheet["B2"].data_type == "s"
        values = list(sheet.values)
        # Header rows have 2 columns; movement rows have 10.
        rows = [dict(zip(values[8], row, strict=True)) for row in values[9:]]
        assert rows[0]["referencia"] == "=formula"
        assert sheet["C10"].data_type == "s"
        workbook.close()
    assert len(rows) == 2
    assert rows[0]["fecha"] == "2026-12-01T00:00:00-06:00"
    assert rows[0]["costoUnitario"] == "2.1234"
    assert int(rows[0]["entrada"]) == 3 and int(rows[0]["salida"]) == 0
    assert int(rows[1]["salida"]) == 2 and int(rows[1]["saldo"]) == 21


async def test_export_errors_are_resolved_before_streaming(export_client) -> None:
    client, app, products, bounds = export_client
    url = f"/kardex/products/{uuid.uuid4()}/export"
    response = await client.get(url)
    assert response.status_code == 401
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=str(uuid.uuid4()), email="v@example.com", role="VIEWER"
    )
    for params in ({"format": "pdf"}, {"from": "bad"}, {"from": "2026-12-02", "to": "2026-12-01"}):
        assert (await client.get(url, params=params)).status_code == 422
    products.find_with_categoria.return_value = None
    for format_ in ("csv", "xlsx"):
        assert (await client.get(url, params={"format": format_})).status_code == 404
    assert bounds == []
