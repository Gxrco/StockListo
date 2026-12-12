"""DB-free HTTP/serialization checks; run with pytest --noconftest on this file."""

from __future__ import annotations

import csv
import io
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from openpyxl import load_workbook

import app.core.clock as clock
from app.api.v1.routers import kardex
from app.core.problems import Problem, problem_exception_handler
from app.core.security import CurrentUser, get_current_user

ExportClient = tuple[AsyncClient, FastAPI, SimpleNamespace, list[tuple[datetime, datetime]], list[dict]]


@pytest.fixture
async def export_client(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[ExportClient]:
    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz: ZoneInfo | None = None) -> datetime:
            return datetime(2026, 12, 13, 5, 30, 45, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(clock, "datetime", FrozenDateTime)
    product = SimpleNamespace(
        codigo="=P-1",
        nombre="Medicamento",
        unidad_base="unidad",
        categoria=SimpleNamespace(nombre="Medicinas"),
    )
    products = SimpleNamespace(find_with_categoria=AsyncMock(return_value=product))
    bounds: list[tuple[datetime, datetime]] = []

    records = [
        {
            "fecha_movimiento": datetime(2026, 12, 1, 6, tzinfo=UTC),
            "tipo": "INGRESO",
            "referencia": "=formula",
            "id_lote": uuid.UUID("12345678-abcd-4321-abcd-123456789012"),
            "lote_numero_factura": " FAC-12 ",
            "lote_fecha_ingreso": datetime(2026, 11, 1, 1, tzinfo=UTC),
            "lote_fecha_vencimiento": date(2027, 1, 13),
            "usuario_nombre": "Operadora",
            "autorizador_nombre": None,
            "cantidad": 3,
            "saldo_calculado": 23,
            "costo_unitario": Decimal("2.1234"),
        },
        {
            "fecha_movimiento": datetime(2026, 12, 2, 5, tzinfo=UTC),
            "tipo": "DESPACHO",
            "referencia": "REF-2",
            "id_lote": uuid.UUID("87654321-abcd-4321-abcd-123456789012"),
            "lote_numero_factura": "  ",
            "lote_fecha_ingreso": datetime(2026, 11, 1, 1, tzinfo=UTC),
            "lote_fecha_vencimiento": None,
            "usuario_nombre": "Operadora",
            "autorizador_nombre": "Administradora",
            "cantidad": -2,
            "saldo_calculado": 21,
            "costo_unitario": Decimal("2.1234"),
        },
    ]

    async def export_rows(product_id: uuid.UUID, start: datetime, end: datetime) -> AsyncIterator[dict]:
        bounds.append((start, end))
        for row in records:
            yield row

    @asynccontextmanager
    async def unit_of_work() -> AsyncIterator[SimpleNamespace]:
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
        yield client, app, products, bounds, records


@pytest.mark.parametrize("role", ["ADMIN", "OPERATOR", "VIEWER"])
@pytest.mark.parametrize("format_", ["csv", "xlsx"])
async def test_export_serialization_and_any_role(export_client: ExportClient, role: str, format_: str) -> None:
    client, app, _, bounds, _ = export_client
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
    filename = f"stocklisto_kardex_P-1_2026-12-12_233045.{format_}"
    assert response.headers["content-disposition"] == (
        f"attachment; filename=\"{filename}\"; filename*=UTF-8''{filename}"
    )
    if format_ == "csv":
        rows = list(csv.DictReader(io.StringIO(response.text)))
        assert rows[0]["Referencia"] == "'=formula"
    else:
        workbook = load_workbook(io.BytesIO(response.content))
        sheet = workbook.active
        assert sheet is not None
        assert sheet["B2"].value == "=P-1"
        assert sheet["B2"].data_type == "s"
        values = list(sheet.values)
        # Header rows have 2 columns; movement rows have 10.
        rows = [dict(zip(values[8], row, strict=True)) for row in values[9:]]
        assert rows[0]["Referencia"] == "=formula"
        assert sheet["C10"].data_type == "s"
        assert sheet["D10"].data_type == "s"
        assert sheet["J10"].data_type == "s"
        workbook.close()
    assert len(rows) == 2
    assert list(rows[0]) == ["Fecha", "Tipo", "Referencia", "Lote", "Usuario", "Autorizó", "Cantidad", "Saldo", "Costo unitario", "Lote ID"]
    assert list(rows[0])[-1] == "Lote ID"
    assert rows[0]["Lote"] == "Fact. FAC-12 · vence 13/01/2027"
    assert rows[1]["Lote"] == "Ingreso 31/10/2026 · sin vencimiento"
    assert rows[0]["Lote ID"] == "12345678-abcd-4321-abcd-123456789012"
    assert rows[0]["Fecha"] == "2026-12-01T00:00:00-06:00"
    assert rows[0]["Costo unitario"] == "2.1234"
    assert int(rows[0]["Cantidad"]) == 3
    assert int(rows[1]["Cantidad"]) == -2 and int(rows[1]["Saldo"]) == 21


async def test_export_errors_are_resolved_before_streaming(export_client: ExportClient) -> None:
    client, app, products, bounds, _ = export_client
    url = f"/kardex/products/{uuid.uuid4()}/export"
    response = await client.get(url)
    assert response.status_code == 401
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=str(uuid.uuid4()), email="v@example.com", role="VIEWER"
    )
    for params in ({"columns": "unknown"}, {"format": "pdf"}, {"from": "bad"}, {"from": "2026-12-02", "to": "2026-12-01"}):
        response = await client.get(url, params=params)
        assert response.status_code == 422
        if "columns" in params:
            assert response.json()["type"] == "validation_error"
    products.find_with_categoria.return_value = None
    for format_ in ("csv", "xlsx"):
        assert (await client.get(url, params={"format": format_})).status_code == 404
    assert bounds == []


@pytest.mark.parametrize("format_", ["csv", "xlsx"])
@pytest.mark.parametrize("lot_id", [None, uuid.UUID("12345678-abcd-4321-abcd-123456789012")])
async def test_export_missing_lot_metadata(export_client: ExportClient, format_: str, lot_id: uuid.UUID | None) -> None:
    client, app, _, _, records = export_client
    records[0].update(
        id_lote=lot_id,
        lote_numero_factura=None,
        lote_fecha_ingreso=None,
        lote_fecha_vencimiento=None,
    )
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=str(uuid.uuid4()), email="v@example.com", role="VIEWER"
    )
    response = await client.get(
        f"/kardex/products/{uuid.uuid4()}/export", params={"format": format_}
    )
    assert response.status_code == 200
    if format_ == "csv":
        row = next(csv.DictReader(io.StringIO(response.text)))
    else:
        workbook = load_workbook(io.BytesIO(response.content))
        values = list(workbook.active.values)
        row = dict(zip(values[8], values[9], strict=True))
        workbook.close()
    assert (row["Lote"] or "") == ("12345678 · sin vencimiento" if lot_id else "")
    assert (row["Lote ID"] or "") == (str(lot_id) if lot_id else "")


@pytest.mark.parametrize("format_", ["csv", "xlsx"])
@pytest.mark.parametrize("columns", ["tipo", "lote,tipo", "saldo,fecha,cantidad,tipo,tipo"])
async def test_selected_columns_in_catalogue_order(export_client: ExportClient, format_: str, columns: str) -> None:
    client, app, _, _, _ = export_client
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=str(uuid.uuid4()), email="v@example.com", role="VIEWER"
    )
    response = await client.get(
        f"/kardex/products/{uuid.uuid4()}/export", params={"format": format_, "columns": columns}
    )
    assert response.status_code == 200
    if format_ == "csv":
        values = list(csv.reader(io.StringIO(response.text)))
        headers, rows = values[0], values[1:]
    else:
        workbook = load_workbook(io.BytesIO(response.content))
        sheet = workbook.active
        assert sheet is not None
        assert sheet["B2"].value == "=P-1"
        values = list(sheet.values)
        headers, rows = list(values[8]), values[9:]
        workbook.close()
    expected = ["Fecha", "Tipo"] + (["Lote"] if "lote" in columns else []) + ["Cantidad", "Saldo"] + (["Lote ID"] if "lote" in columns else [])
    assert list(headers) == expected
    quantity_index = headers.index("Cantidad")
    assert [int(row[quantity_index]) for row in rows] == [3, -2]


@pytest.mark.parametrize("format_", ["csv", "xlsx"])
async def test_accented_product_code_in_filename(export_client: ExportClient, format_: str) -> None:
    client, app, products, _, _ = export_client
    products.find_with_categoria.return_value.codigo = "Café / Ñ-1"
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=str(uuid.uuid4()), email="v@example.com", role="VIEWER"
    )
    response = await client.get(f"/kardex/products/{uuid.uuid4()}/export", params={"format": format_})
    assert response.status_code == 200
    assert f"stocklisto_kardex_Cafe-N-1_2026-12-12_233045.{format_}" in response.headers["content-disposition"]
