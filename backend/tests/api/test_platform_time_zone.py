"""Platform setting, business-day filters, exports and expiry near UTC midnight."""

import csv
import io
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from openpyxl import load_workbook
from sqlalchemy import select

from app.core.clock import business_today, business_tz, export_filename, filename_slug
from app.core.policy import POLICY_CACHE_KEY, load_policy
from app.models.alerta_sistema import AlertaSistema
from app.models.categoria import Categoria
from app.models.despacho import Despacho
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.services.ingress_service import IngressService
from app.tasks.expiring_lots import _run as evaluate_expiry
from app.tasks.low_stock import run_low_stock_evaluation


async def test_zone_config_and_me(client, uow, as_user, admin_user, operator_user, redis_client):
    as_user(admin_user)
    assert (await client.get("/api/v1/config")).json()["data"]["zonaHoraria"] == "America/Guatemala"
    assert (await client.get("/api/v1/auth/me")).json()["zonaHoraria"] == "America/Guatemala"
    await load_policy(uow)
    for invalid in ("Mars/Olympus", "../UTC", "", "A" * 65):
        response = await client.patch("/api/v1/config", json={"zonaHoraria": invalid})
        assert response.status_code == 422
        assert response.json()["type"] == "validation_error"
    response = await client.patch("/api/v1/config", json={"zonaHoraria": "America/New_York"})
    assert response.status_code == 200
    assert response.json()["data"]["zonaHoraria"] == "America/New_York"
    assert not await redis_client.exists(POLICY_CACHE_KEY)
    # The test's UoW may hold the pre-PATCH singleton in its identity map.
    cfg = await uow.config.get_or_create()
    await uow.session.refresh(cfg)
    assert (await load_policy(uow)).zona_horaria == "America/New_York"
    assert (await load_policy(uow)).zona_horaria == "America/New_York"  # cached
    as_user(operator_user)
    assert (await client.get("/api/v1/auth/me")).json()["zonaHoraria"] == "America/New_York"
    assert (await client.patch("/api/v1/config", json={"zonaHoraria": "UTC"})).status_code == 403


async def seed_product(uow):
    category = await uow.categorias.add(Categoria(nombre=f"Regional {uuid.uuid4()}"))
    return await uow.productos.add(Producto(
        codigo=uuid.uuid4().hex, nombre="Regional", id_categoria=category.id,
        stock_actual=10, stock_minimo=20,
    ))


async def test_filters_and_exports_include_late_business_day(client, uow, as_user, admin_user):
    product = await seed_product(uow)
    timestamps = [
        datetime(2026, 12, 8, 5, 59, 59, 999999, tzinfo=UTC),
        datetime(2026, 12, 8, 6, tzinfo=UTC),
        datetime(2026, 12, 9, 5, 30, tzinfo=UTC),
        datetime(2026, 12, 9, 5, 59, 59, 999999, tzinfo=UTC),
        datetime(2026, 12, 9, 6, tzinfo=UTC),
    ]
    movement_ids, dispatch_ids, request_ids = [], [], []
    for stamp in timestamps:
        movement = await uow.kardex.add(MovimientoKardex(
            id_producto=product.id, id_usuario=admin_user.id, tipo="INGRESO", cantidad=1,
            costo_unitario=Decimal("1.25"), saldo_post_movimiento=1, fecha_movimiento=stamp,
        ))
        # These rows exercise list dates without executing stock operations.
        dispatch = Despacho(
            estado="EJECUTADO", id_usuario=admin_user.id, destino="Regional",
            total_unidades=1, total_costo=Decimal("1.25"), created_at=stamp,
        )
        uow.session.add(dispatch)
        alert = await uow.alertas.create_auth_alert(
            tipo="DESPACHO_PENDIENTE", severidad="INFO", detalle="Regional",
            payload={"items": [], "usuarioId": str(admin_user.id)},
            id_usuario_solicitante=admin_user.id,
        )
        request = await uow.solicitudes.for_alert(alert.id)
        request.created_at = stamp
        request.fecha_resolucion = stamp
        movement_ids.append(str(movement.id))
        dispatch_ids.append(str(dispatch.id))
        request_ids.append(str(request.id))
    await uow.commit()
    as_user(admin_user)
    params = {"from": "2026-12-08", "to": "2026-12-08"}
    for path, expected in [
        (f"/api/v1/kardex/products/{product.id}", movement_ids),
        ("/api/v1/reports/movements", movement_ids),
    ]:
        response = await client.get(path, params=params)
        assert response.status_code == 200
        assert {r["id"] for r in response.json()["data"]} == set(expected[1:4])
        exact = await client.get(path, params={"from": timestamps[1].isoformat(), "to": timestamps[1].isoformat()})
        assert [r["id"] for r in exact.json()["data"]] == [expected[1]]
        # Midnight-aware timestamps remain instants, rather than full calendar days.
        midnight = await client.get(path, params={"from": "2026-12-09T00:00:00Z", "to": "2026-12-09T00:00:00Z"})
        assert midnight.json()["data"] == []
    day_params = {"desde": "2026-12-08", "hasta": "2026-12-08"}
    for path, expected in [("despachos", dispatch_ids), ("solicitudes", request_ids)]:
        response = await client.get(f"/api/v1/{path}", params=day_params)
        assert response.status_code == 200
        assert {r["id"] for r in response.json()["data"]} == set(expected[1:4])
    csv_response = await client.get("/api/v1/reports/movements/export", params=params)
    rows = list(csv.DictReader(io.StringIO(csv_response.text)))
    assert {r["id"] for r in rows} == set(movement_ids[1:4])
    assert all(r["fecha"].endswith("-06:00") for r in rows)
    assert any(r["fecha"] == "2026-12-08T23:30:00-06:00" for r in rows)
    xlsx_response = await client.get("/api/v1/reports/movements/export", params={**params, "format": "xlsx"})
    workbook = load_workbook(io.BytesIO(xlsx_response.content), read_only=True)
    values = list(workbook.active.values)
    fecha_index = values[0].index("fecha")
    assert {r[fecha_index] for r in values[1:]} == {r["fecha"] for r in rows}
    workbook.close()
    exported = await client.get("/api/v1/solicitudes/export", params=day_params)
    requests = list(csv.DictReader(io.StringIO(exported.text.lstrip("\ufeff"))))
    assert len(requests) == 3
    assert all(r["Creada"].endswith("-06:00") and r["Resuelta"].endswith("-06:00") for r in requests)
    await client.patch("/api/v1/config", json={"zonaHoraria": "UTC"})
    utc_rows = (await client.get("/api/v1/reports/movements", params=params)).json()["data"]
    assert {r["id"] for r in utc_rows} == set(movement_ids[:2])


async def test_expiry_today_and_alert_day_use_business_date(client, uow, as_user, admin_user, monkeypatch):
    import app.core.clock as clock
    import app.repositories.report_repo as report_module

    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 12, 9, 5, 30, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(clock, "datetime", FrozenDateTime)
    monkeypatch.setattr(report_module, "datetime", FrozenDateTime)
    product = await seed_product(uow)
    lot = await uow.lotes.add(Lote(
        id_producto=product.id, cantidad_inicial=10, cantidad_actual=10,
        costo_total=Decimal("10"), costo_unitario=Decimal("1"),
        fecha_vencimiento=date(2026, 12, 8),
    ))
    tomorrow = await uow.lotes.add(Lote(
        id_producto=product.id, cantidad_inicial=10, cantidad_actual=10,
        costo_total=Decimal("10"), costo_unitario=Decimal("1"),
        fecha_vencimiento=date(2026, 12, 9),
    ))
    await uow.commit()
    # A lot expiring today is still eligible; tomorrow's expiry is valid ingress.
    today = business_today(business_tz(await load_policy(uow)))
    assert lot.id in {
        row.id for row in await uow.lotes.list_active_for_product(product.id, today=today)
    }
    await IngressService(uow)._validate_ingress(
        1, 1, Decimal("1"), None, date(2026, 12, 9), today=today
    )
    await uow.kardex.add(MovimientoKardex(
        id_producto=product.id, id_usuario=admin_user.id, tipo="INGRESO", cantidad=3,
        costo_unitario=Decimal("1"), saldo_post_movimiento=3,
        fecha_movimiento=datetime(2026, 12, 9, 5, 30, tzinfo=UTC),
    ))
    await uow.commit()
    as_user(admin_user)
    personal = (await client.get("/api/v1/reports/my-dashboard")).json()["data"]
    assert personal["movimientosHoy"] == 1
    dashboard = (await client.get("/api/v1/reports/dashboard")).json()["data"]
    assert dashboard["chartData"][-1] == {"fecha": "2026-12-08", "ingresos": 3, "despachos": 0}
    lots = (await client.get(f"/api/v1/products/{product.id}/lots", params={"include": "all"})).json()["data"]
    assert next(r for r in lots if r["id"] == str(lot.id))["estadoLote"] == "ACTIVO"
    await evaluate_expiry()
    await run_low_stock_evaluation()
    alerts = (await uow.session.scalars(select(AlertaSistema).where(AlertaSistema.id_producto == product.id))).all()
    assert {a.tipo for a in alerts} == {"STOCK_MINIMO", "VENCIMIENTO"}
    assert all(a.fecha_evaluacion_dia == date(2026, 12, 8) for a in alerts)
    expiry = {a.id_lote: a.detalle for a in alerts if a.tipo == "VENCIMIENTO"}
    assert "vence en 0 días" in expiry[lot.id]
    assert "vence en 1 día" in expiry[tomorrow.id]
    report = (await client.get("/api/v1/reports/expiry", params={"withinDays": 0})).json()["data"]
    assert str(lot.id) in {r["loteId"] for r in report}
    assert str(tomorrow.id) not in {r["loteId"] for r in report}


def test_export_filename_uses_business_zone_and_bounded_ascii_slug(monkeypatch: pytest.MonkeyPatch) -> None:
    import app.core.clock as clock

    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz: ZoneInfo | None = None) -> datetime:
            return datetime(2026, 12, 13, 5, 30, 45, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(clock, "datetime", FrozenDateTime)
    assert export_filename("kardex", ZoneInfo("America/Guatemala"), "Café / Ñ-1", "xlsx") == "stocklisto_kardex_Cafe-N-1_2026-12-12_233045.xlsx"
    assert export_filename("solicitudes", ZoneInfo("UTC")) == "stocklisto_solicitudes_2026-12-13_053045.csv"
    assert filename_slug("á" * 50) == "a" * 40
    assert filename_slug(" / ") == ""
    assert filename_slug("A💊B") == "A-B"
