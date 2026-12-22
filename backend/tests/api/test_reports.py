"""Report regressions: uncapped exports, SQL filters, business-day chart, legacy shapes."""

from __future__ import annotations

import csv
import io
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from httpx import AsyncClient
from openpyxl import load_workbook
from sqlalchemy import event

import app.core.clock as clock
from app.db.uow import AsyncUnitOfWork
from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.models.usuario import Usuario


async def seed_reports(
    uow: AsyncUnitOfWork, user: Usuario, now: datetime | None = None
) -> tuple[Categoria, list[Producto]]:
    stamp = now or datetime.now(UTC)
    category = await uow.categorias.add(Categoria(nombre=f"Report-{uuid.uuid4()}"))
    products = []
    for i in range(3):
        product = await uow.productos.add(
            Producto(
                codigo=f"R-{uuid.uuid4()}",
                nombre=f"Report {i}",
                unidad_base="unidad",
                stock_actual=10,
                stock_minimo=1,
                costo_promedio_ponderado=Decimal("1.2345"),
                id_categoria=category.id,
            )
        )
        products.append(product)
        uow.session.add(
            Lote(
                id_producto=product.id,
                cantidad_inicial=10,
                cantidad_actual=10,
                costo_total=Decimal("12.3450"),
                costo_unitario=Decimal("1.2345"),
                fecha_vencimiento=stamp.date(),
            )
        )
        uow.session.add(
            MovimientoKardex(
                id_producto=product.id,
                id_usuario=user.id,
                tipo="INGRESO",
                cantidad=10,
                costo_unitario=Decimal("1.2345"),
                saldo_post_movimiento=10,
                fecha_movimiento=stamp - timedelta(minutes=i + 1),
            )
        )
    await uow.commit()
    return category, products


@pytest.mark.parametrize("report", ["stock", "movements", "expiry", "valuation"])
@pytest.mark.parametrize("format_", ["csv", "xlsx"])
async def test_export_ignores_page_cap(
    uow: AsyncUnitOfWork,
    client: AsyncClient,
    as_user: Callable,
    admin_user: Usuario,
    report: str,
    format_: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    category, products = await seed_reports(uow, admin_user, datetime(2026, 12, 13, 5, 30, 45, tzinfo=UTC))
    as_user(admin_user)

    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz: ZoneInfo | None = None) -> datetime:
            return datetime(2026, 12, 13, 5, 30, 45, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(clock, "datetime", FrozenDateTime)
    params = {"category": str(category.id)} if report == "stock" else {}
    response = await client.get(f"/api/v1/reports/{report}", params={**params, "limit": 1})
    assert response.status_code == 200
    body = response.json()
    details = body["data"]["detalle"] if report == "valuation" else body["data"]
    assert len(details) == 1
    assert body["meta"]["nextCursor"]
    response = await client.get(
        f"/api/v1/reports/{report}/export", params={**params, "format": format_}
    )
    assert response.status_code == 200
    resource = {"stock": "reporte-stock", "movements": "reporte-movimientos", "expiry": "reporte-vencimientos", "valuation": "reporte-valuacion"}[report]
    filename = f"stocklisto_{resource}_2026-12-12_233045.{format_}"
    assert response.headers["content-disposition"] == (
        f"attachment; filename=\"{filename}\"; filename*=UTF-8''{filename}"
    )
    if format_ == "csv":
        rows = list(csv.DictReader(io.StringIO(response.text)))
    else:
        workbook = load_workbook(io.BytesIO(response.content), read_only=True)
        values = list(workbook.active.values)
        rows = [dict(zip(values[0], row, strict=True)) for row in values[1:]]
        workbook.close()
    assert len(rows) > len(details)
    field = "productoId" if report in ("movements", "expiry") else "id"
    assert {str(p.id) for p in products} <= {r[field] for r in rows}
    money = "costoUnitario" if report == "movements" else "costoPromedio"
    if report != "expiry":
        assert all(isinstance(r[money], str) for r in rows)


async def test_type_filter_precedes_latest_500(
    uow: AsyncUnitOfWork,
    client: AsyncClient,
    as_user: Callable,
    admin_user: Usuario,
) -> None:
    _, products = await seed_reports(uow, admin_user)
    now = datetime.now(UTC)
    uow.session.add_all(
        [
            MovimientoKardex(
                id_producto=products[0].id,
                id_usuario=admin_user.id,
                tipo="DESPACHO",
                cantidad=-1,
                costo_unitario=Decimal("1.2345"),
                saldo_post_movimiento=0,
                fecha_movimiento=now + timedelta(microseconds=i),
            )
            for i in range(501)
        ]
    )
    await uow.commit()
    as_user(admin_user)
    response = await client.get("/api/v1/reports/movements", params={"type": "INGRESO"})
    assert response.status_code == 200
    assert set(response.json()) == {"data", "meta"}
    rows = response.json()["data"]
    assert rows and all(r["tipo"] == "INGRESO" for r in rows)
    assert {str(p.id) for p in products} <= {r["productoId"] for r in rows}


async def test_dashboard_business_day_chart_and_two_queries(
    uow: AsyncUnitOfWork,
    client: AsyncClient,
    as_user: Callable,
    admin_user: Usuario,
) -> None:
    as_user(admin_user)
    now = datetime.now(UTC)
    today = now.astimezone(ZoneInfo("America/Guatemala")).date()
    before = (await client.get("/api/v1/reports/dashboard")).json()["data"]
    _, products = await seed_reports(uow, admin_user, now)
    products[0].activo = False
    await uow.commit()
    statements = []
    connection = await uow.session.connection()

    def capture(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    event.listen(connection.sync_connection, "before_cursor_execute", capture)
    try:
        response = await client.get("/api/v1/reports/dashboard")
    finally:
        event.remove(connection.sync_connection, "before_cursor_execute", capture)
    assert len(statements) == 2
    after = response.json()["data"]
    assert after["totalProductos"] == before["totalProductos"] + 2
    assert Decimal(after["totalValorInventario"]) == Decimal(
        before["totalValorInventario"]
    ) + Decimal("37.0350")
    chart = after["chartData"]
    assert len(chart) == 30
    assert [r["fecha"] for r in chart] == [
        (today - timedelta(days=29 - i)).isoformat() for i in range(30)
    ]
    # Existing dev rows may populate any day; compare seeded increments instead of global zeroes.
    assert sum(r["ingresos"] for r in chart) == sum(r["ingresos"] for r in before["chartData"]) + 30


@pytest.mark.parametrize("report", ["stock", "movements", "expiry", "valuation"])
async def test_default_shape_and_export_admin_only(
    client: AsyncClient,
    as_user: Callable,
    admin_user: Usuario,
    viewer_user: Usuario,
    report: str,
) -> None:
    as_user(admin_user)
    body = (await client.get(f"/api/v1/reports/{report}")).json()
    assert set(body) == {"data", "meta"}
    assert "nextCursor" in body["meta"]
    if report == "valuation":
        assert set(body["data"]) == {"totalValuacion", "productos", "detalle"}
    else:
        assert isinstance(body["data"], list)
    as_user(viewer_user)
    assert (await client.get(f"/api/v1/reports/{report}/export")).status_code == 403


async def test_stock_pagination_and_invalid_inputs(
    uow: AsyncUnitOfWork,
    client: AsyncClient,
    as_user: Callable,
    admin_user: Usuario,
) -> None:
    category, products = await seed_reports(uow, admin_user)
    as_user(admin_user)
    cursor = None
    ids = []
    for _ in range(3):
        params = {"category": str(category.id), "limit": 1}
        if cursor:
            params["cursor"] = cursor
        body = (await client.get("/api/v1/reports/stock", params=params)).json()
        ids.extend(row["id"] for row in body["data"])
        cursor = body["meta"]["nextCursor"]
    assert cursor is None
    assert ids == [str(p.id) for p in products]
    for suffix in ("stock?limit=0", "stock?cursor=broken", "movements?from=invalid"):
        response = await client.get(f"/api/v1/reports/{suffix}")
        assert response.status_code == 422
        assert response.json()["type"] == "validation_error"


async def test_exports_cross_default_cap_and_internal_batch(
    uow: AsyncUnitOfWork,
    client: AsyncClient,
    as_user: Callable,
    admin_user: Usuario,
) -> None:
    category = await uow.categorias.add(Categoria(nombre=f"Bulk-{uuid.uuid4()}"))
    products = [
        Producto(
            codigo=f"B-{uuid.uuid4()}",
            nombre=f"Bulk {i:04}",
            unidad_base="unidad",
            stock_actual=1,
            stock_minimo=0,
            costo_promedio_ponderado=Decimal("0.1234"),
            id_categoria=category.id,
        )
        for i in range(1001)
    ]
    uow.session.add_all(products)
    await uow.commit()
    as_user(admin_user)
    stock = await client.get("/api/v1/reports/stock", params={"category": str(category.id)})
    assert len(stock.json()["data"]) == 500
    for report in ("stock", "valuation"):
        response = await client.get(
            f"/api/v1/reports/{report}/export",
            params={"category": str(category.id), "format": "csv"},
        )
        assert response.status_code == 200
        rows = list(csv.DictReader(io.StringIO(response.text)))
        assert {str(p.id) for p in products} <= {row["id"] for row in rows}
        assert len(rows) >= 1001


async def test_chart_zero_fill_uses_platform_zone_independent_of_session(
    uow: AsyncUnitOfWork,
    client: AsyncClient,
    as_user: Callable,
    admin_user: Usuario,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from sqlalchemy import func, select

    import app.core.clock as clock_module
    import app.repositories.report_repo as report_module

    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2080, 5, 16, 12, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(report_module, "datetime", FrozenDateTime)
    monkeypatch.setattr(clock_module, "datetime", FrozenDateTime)
    await uow.session.execute(select(func.set_config("TimeZone", "UTC", True)))
    _, products = await seed_reports(uow, admin_user)
    as_user(admin_user)
    before = (await client.get("/api/v1/reports/dashboard")).json()["data"]["chartData"]
    uow.session.add(
        MovimientoKardex(
            id_producto=products[0].id,
            id_usuario=admin_user.id,
            tipo="INGRESO",
            cantidad=7,
            costo_unitario=Decimal("1"),
            saldo_post_movimiento=7,
            # UTC May 15; Guatemala May 14. The platform day wins.
            fecha_movimiento=datetime(2080, 5, 15, 0, 30, tzinfo=UTC),
        )
    )
    await uow.commit()
    after = (await client.get("/api/v1/reports/dashboard")).json()["data"]["chartData"]
    assert len(after) == 30
    assert after[0]["fecha"] == "2080-04-17"
    assert after[-1]["fecha"] == "2080-05-16"
    for old, new in zip(before, after, strict=True):
        expected = dict(old)
        if expected["fecha"] == "2080-05-14":
            expected["ingresos"] += 7
        assert new == expected
    # Empty days remain explicit points, rather than disappearing from the series.
    for point in after:
        assert set(point) == {"fecha", "ingresos", "despachos"}
        assert isinstance(point["ingresos"], int) and isinstance(point["despachos"], int)


@pytest.mark.parametrize("report", ["stock", "movements", "expiry", "valuation"])
async def test_each_report_cursor_matches_unpaged_order(
    uow: AsyncUnitOfWork,
    client: AsyncClient,
    as_user: Callable,
    admin_user: Usuario,
    report: str,
) -> None:
    await seed_reports(uow, admin_user)
    as_user(admin_user)
    url = f"/api/v1/reports/{report}"
    full = (await client.get(url)).json()["data"]
    first = (await client.get(url, params={"limit": 1})).json()
    second = (
        await client.get(
            url,
            params={
                "limit": 1,
                "cursor": first["meta"]["nextCursor"],
            },
        )
    ).json()

    def detail(data):
        return data["detalle"] if report == "valuation" else data

    assert detail(first["data"]) + detail(second["data"]) == detail(full)[:2]


async def test_chart_has_thirty_explicit_zero_days_without_movements() -> None:
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, Mock

    from app.repositories.report_repo import ReportRepository

    aggregate = Mock()
    aggregate.one.return_value = SimpleNamespace(
        productos=0,
        valor=Decimal(0),
        bajo=0,
        despachos=0,
        alertas=0,
    )
    chart = Mock()
    chart.all.return_value = []
    session = AsyncMock()
    session.execute.side_effect = [aggregate, chart]
    data = await ReportRepository(session).dashboard()
    assert len(data["chartData"]) == 30
    assert all(row["ingresos"] == row["despachos"] == 0 for row in data["chartData"])
