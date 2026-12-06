"""Complete list traversal, full-set totals and explicit request detail loading."""

from __future__ import annotations

import base64
import json
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import event, inspect

from app.db.uow import AsyncUnitOfWork
from app.devtools.seed_scale import scale_url
from app.models.alerta_sistema import AlertaSistema
from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.models.proveedor import Proveedor
from app.models.solicitud import SolicitudLinea, SolicitudVersion
from app.models.usuario import Usuario
from app.repositories.report_repo import encode_cursor


async def products(uow, count=7):
    category = await uow.categorias.add(Categoria(nombre=f"Paging-{uuid.uuid4()}"))
    rows = [
        Producto(
            codigo=f"PAGING-{uuid.uuid4()}",
            nombre="Mismo nombre",
            id_categoria=category.id,
            stock_actual=i + 1,
            costo_promedio_ponderado=Decimal("1.2345"),
        )
        for i in range(count)
    ]
    uow.session.add_all(rows)
    await uow.commit()
    return rows


async def traverse(client, url, params=None, valuation=False):
    query = {**(params or {}), "limit": 3}
    seen = []
    for _ in range(100):
        response = await client.get(url, params=query)
        assert response.status_code == 200, response.text
        body = response.json()
        rows = body["data"]["detalle"] if valuation else body["data"]
        seen.extend(row.get("id", row.get("loteId")) for row in rows)
        cursor = body["meta"]["nextCursor"]
        if cursor is None:
            assert len(seen) == len(set(seen))
            return seen
        # Every new token is a URL-safe base64 JSON pair, including tied keys.
        assert "|" not in cursor and "+" not in cursor and "/" not in cursor
        assert len(json.loads(base64.urlsafe_b64decode(cursor))) == 2
        query["cursor"] = cursor
    pytest.fail("Cursor traversal did not terminate")


async def test_alert_severity_before_limit_and_exact_tied_traversal(
    client, uow, as_user, admin_user
):
    now = datetime.now(UTC)
    expected = []
    for i in range(15):
        critical = i < 8
        alert = AlertaSistema(
            tipo="STOCK_MINIMO",
            severidad="CRITICAL" if critical else "WARNING",
            detalle="Paging alert",
            created_at=now if critical else now + timedelta(hours=1),
            fecha_evaluacion_dia=now.date(),
            estado="PENDIENTE",
            leida=False,
        )
        uow.session.add(alert)
        if critical:
            expected.append(alert)
    uow.session.add(
        AlertaSistema(
            tipo="STOCK_MINIMO",
            severidad="CRITICAL",
            detalle="Archived",
            fecha_evaluacion_dia=now.date(),
            estado="RESUELTA",
            leida=True,
        )
    )
    await uow.commit()
    as_user(admin_user)
    body = (await client.get("/api/v1/alerts", params={"limit": 2, "severidad": "CRITICAL"})).json()
    assert len(body["data"]) == 2
    assert all(row["severidad"] == "CRITICAL" for row in body["data"])
    assert body["meta"] == {"total": 8, "unreadCount": 15, "nextCursor": body["meta"]["nextCursor"]}
    assert body["meta"]["nextCursor"]
    seen = await traverse(client, "/api/v1/alerts", {"severidad": "CRITICAL"})
    assert seen == sorted((str(row.id) for row in expected), reverse=True)
    archived = (await client.get("/api/v1/alerts", params={"archived": True})).json()
    assert archived["meta"]["total"] == 1
    assert archived["meta"]["nextCursor"] is None
    empty = (await client.get("/api/v1/alerts", params={"severidad": "INFO"})).json()
    assert empty["data"] == [] and empty["meta"]["total"] == 0
    assert empty["meta"]["nextCursor"] is None


@pytest.mark.parametrize("report", ["stock", "movements", "expiry", "valuation"])
async def test_report_traversal_with_equal_keys_and_default_metadata(
    client, uow, as_user, admin_user, report
):
    rows = await products(uow)
    now = datetime.now(UTC)
    ids = []
    for product in rows:
        row = (
            Lote(
                id_producto=product.id,
                cantidad_inicial=1,
                cantidad_actual=1,
                costo_total=Decimal("1.2345"),
                costo_unitario=Decimal("1.2345"),
                fecha_vencimiento=now.date(),
            )
            if report == "expiry"
            else MovimientoKardex(
                id_producto=product.id,
                id_usuario=admin_user.id,
                tipo="INGRESO",
                cantidad=1,
                saldo_post_movimiento=1,
                costo_unitario=Decimal("1.2345"),
                fecha_movimiento=now,
            )
        )
        uow.session.add(row)
        ids.append(row)
    await uow.commit()
    as_user(admin_user)
    expected = (
        {str(row.id) for row in ids}
        if report in ("expiry", "movements")
        else {str(row.id) for row in rows}
    )
    seen = await traverse(client, f"/api/v1/reports/{report}", valuation=report == "valuation")
    assert set(seen) == expected
    default = (await client.get(f"/api/v1/reports/{report}")).json()
    assert default["meta"]["nextCursor"] is None
    assert default["meta"]["total"] == 7
    # A cursor past the matching set is a successful empty page.
    key = (now + timedelta(days=1)).date().isoformat() if report == "expiry" else "zzzz"
    if report == "movements":
        key = (now - timedelta(days=1)).isoformat()
    empty = (
        await client.get(
            f"/api/v1/reports/{report}", params={"cursor": encode_cursor(key, str(uuid.uuid4()))}
        )
    ).json()
    data = empty["data"]["detalle"] if report == "valuation" else empty["data"]
    assert data == [] and empty["meta"]["nextCursor"] is None
    assert empty["meta"]["total"] == 7


async def test_valuation_total_covers_more_than_default_cap(client, uow, as_user, admin_user):
    rows = await products(uow, 1003)
    expected = sum((row.stock_actual * row.costo_promedio_ponderado for row in rows), Decimal(0))
    as_user(admin_user)
    default = (await client.get("/api/v1/reports/valuation")).json()
    assert len(default["data"]["detalle"]) == 1000
    assert default["meta"]["nextCursor"]
    assert default["meta"]["total"] == default["data"]["productos"] == 1003
    assert isinstance(default["data"]["totalValuacion"], str)
    assert Decimal(default["data"]["totalValuacion"]) == expected
    tail = (
        await client.get(
            "/api/v1/reports/valuation",
            params={"cursor": default["meta"]["nextCursor"], "limit": 10},
        )
    ).json()
    assert len(tail["data"]["detalle"]) == 3 and tail["meta"]["nextCursor"] is None
    assert Decimal(tail["data"]["totalValuacion"]) == expected
    assert tail["data"]["productos"] == 1003


async def test_users_search_filters_and_paging(client, uow, as_user, admin_user):
    token = uuid.uuid4().hex
    rows = [
        Usuario(
            nombre=f"{token} Nombre {i:02}",
            email=f"{token}-{i}@paging.dev",
            hashed_password=admin_user.hashed_password,
            rol="VIEWER" if i == 54 else "OPERATOR",
            activo=i != 53,
        )
        for i in range(55)
    ]
    uow.session.add_all(rows)
    await uow.commit()
    as_user(admin_user)
    first = (await client.get("/api/v1/users", params={"search": token.upper()})).json()
    assert len(first["data"]) == 50
    assert first["meta"] == {"total": 55, "page": 1, "limit": 50}
    second = (await client.get("/api/v1/users", params={"search": token, "page": 2})).json()
    assert len(second["data"]) == 5
    assert {row["id"] for row in first["data"]}.isdisjoint(row["id"] for row in second["data"])
    email = (
        await client.get(
            "/api/v1/users",
            params={"search": f"{token}-54@PAGING.DEV", "rol": "VIEWER", "activo": True},
        )
    ).json()
    assert [row["id"] for row in email["data"]] == [str(rows[54].id)]
    inactive = (
        await client.get(
            "/api/v1/users", params={"search": token, "activo": False, "rol": "OPERATOR"}
        )
    ).json()
    assert [row["id"] for row in inactive["data"]] == [str(rows[53].id)]
    empty = (
        await client.get("/api/v1/users", params={"search": token, "page": 20, "limit": 200})
    ).json()
    assert empty == {"data": [], "meta": {"total": 55, "page": 20, "limit": 200}}


@pytest.mark.parametrize(
    "endpoint,maximum",
    [
        ("alerts", 200),
        ("alerts/mine", 200),
        ("users", 200),
        ("categories", 10000),
        ("suppliers", 10000),
        ("reports/stock", 10000),
        ("reports/movements", 10000),
        ("reports/expiry", 10000),
        ("reports/valuation", 10000),
    ],
)
async def test_limit_boundaries(client, as_user, admin_user, endpoint, maximum):
    as_user(admin_user)
    for limit in (0, -1, maximum + 1):
        assert (await client.get(f"/api/v1/{endpoint}", params={"limit": limit})).status_code == 422
    assert (await client.get(f"/api/v1/{endpoint}", params={"limit": maximum})).status_code == 200


@pytest.mark.parametrize(
    "endpoint",
    [
        "alerts",
        "alerts/mine",
        "reports/stock",
        "reports/movements",
        "reports/expiry",
        "reports/valuation",
    ],
)
@pytest.mark.parametrize(
    "cursor", ["garbage", "e30=", "W10=", "bnVsbA==", "bmFu", "2026-01-01|bad-id"]
)
async def test_invalid_cursors_are_problems(client, as_user, admin_user, endpoint, cursor):
    as_user(admin_user)
    response = await client.get(f"/api/v1/{endpoint}", params={"cursor": cursor})
    assert response.status_code == 422
    assert response.headers["content-type"] == "application/problem+json"


async def test_catalogue_search_limit_and_product_code_or_name(client, uow, as_user, admin_user):
    token = uuid.uuid4().hex
    categories = [Categoria(nombre=f"{token} Categoría {i}", activo=i != 3) for i in range(4)]
    suppliers = [Proveedor(nombre=f"{token} Proveedor {i}", activo=i != 3) for i in range(4)]
    uow.session.add_all(categories + suppliers)
    await uow.session.flush()
    by_code = Producto(
        codigo=f"{token}-CODE", nombre="Sin coincidencia", id_categoria=categories[0].id
    )
    by_name = Producto(
        codigo=str(uuid.uuid4()), nombre=f"{token} Nombre", id_categoria=categories[0].id
    )
    uow.session.add_all([by_code, by_name])
    await uow.commit()
    as_user(admin_user)
    for endpoint in ("categories", "suppliers"):
        all_rows = (await client.get(f"/api/v1/{endpoint}")).json()["data"]
        assert len([row for row in all_rows if token in row["nombre"]]) == 3
        limited = (
            await client.get(f"/api/v1/{endpoint}", params={"search": token.upper(), "limit": 2})
        ).json()["data"]
        assert len(limited) == 2 and all(token in row["nombre"] for row in limited)
        assert (
            await client.get(f"/api/v1/{endpoint}", params={"search": "no-such-catalogue"})
        ).json()["data"] == []
    for param in ("search", "q"):
        found = (await client.get("/api/v1/products", params={param: token.upper()})).json()
        assert {row["id"] for row in found["data"]} == {str(by_code.id), str(by_name.id)}


async def test_products_inactive_status_filter(client, uow, as_user, admin_user):
    _, inactive = await products(uow, 2)
    inactive.activo = False
    await uow.commit()
    as_user(admin_user)
    response = await client.get("/api/v1/products", params={"status": "inactive"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert [row["id"] for row in body["data"]] == [str(inactive.id)]
    assert all(row["activo"] is False for row in body["data"])
    assert body["meta"]["total"] == 1


async def test_request_lists_skip_history_lines_and_details_keep_all_versions(
    client, uow, as_user, admin_user, operator_user
):
    product = (await products(uow, 1))[0]
    now = datetime.now(UTC)
    alerts = []
    request_ids = []
    for _ in range(7):
        alert = await uow.alertas.create_auth_alert(
            tipo="INGRESO_PENDIENTE",
            severidad="WARNING",
            detalle="Paging request",
            id_usuario_solicitante=operator_user.id,
            payload={
                "tipo": "INGRESO_LOTE",
                "header": {},
                "lineas": [
                    {
                        "productoId": str(product.id),
                        "productoNombre": "Original",
                        "cantidadCajas": 1,
                        "unidadesPorCaja": 1,
                        "costoTotal": "1.2345",
                    }
                ],
            },
        )
        alert.created_at = now
        request = await uow.solicitudes.for_alert(alert.id)
        request.version_actual = 2
        version = SolicitudVersion(
            id=uuid.uuid4(), id_solicitud=request.id, numero=2, id_usuario=operator_user.id
        )
        uow.session.add_all(
            [
                version,
                SolicitudVersion(
                    id_solicitud=request.id,
                    numero=-1,
                    id_usuario=admin_user.id,
                    comentario="Revisar",
                ),
            ]
        )
        await uow.session.flush()
        uow.session.add(
            SolicitudLinea(
                id_version=version.id,
                orden=0,
                grupo=0,
                id_producto=product.id,
                producto_nombre="Actual",
                cantidad=1,
                cantidad_presentacion=1,
                unidades_por_caja=1,
                costo_total=Decimal("1.2345"),
                costo_total_original=Decimal("1.2345"),
            )
        )
        alerts.append(alert)
        request_ids.append(request.id)
    await uow.commit()
    # Use fresh sessions so identity-map state cannot hide a missing eager load.
    async with AsyncUnitOfWork() as fresh:
        requests, total = await fresh.solicitudes.page(
            owner=None,
            tipo=None,
            estado=None,
            solicitante=None,
            proveedor=None,
            producto=None,
            desde=None,
            hasta=None,
            page=1,
            limit=10,
        )
        assert total == 7
        assert all([version.numero for version in row.versiones] == [-1] for row in requests)
        assert all(
            "lineas" in inspect(version).unloaded for row in requests for version in row.versiones
        )
    async with AsyncUnitOfWork() as fresh:
        mine = await fresh.alertas.list_for_requester(operator_user.id)
        assert len(mine) == 7
        assert all(
            [version.numero for version in row.solicitud.versiones] == [-1, 2] for row in mine
        )
        # Detail reload must restore all historical versions even in this same session.
        full = await fresh.solicitudes.for_alert(mine[0].id)
        assert [version.numero for version in full.versiones] == [-1, 1, 2]
        assert [len(version.lineas) for version in full.versiones] == [0, 1, 1]

    as_user(admin_user)
    inbox = (await client.get("/api/v1/alerts")).json()
    assert inbox["meta"]["total"] == 7
    assert all(row["productoNombre"] == "Actual" for row in inbox["data"])
    as_user(operator_user)
    seen = await traverse(client, "/api/v1/alerts/mine")
    assert seen == sorted((str(alert.id) for alert in alerts), reverse=True)
    body = (await client.get("/api/v1/alerts/mine")).json()
    assert all(
        row["productoNombre"] == "Actual" and row["comentarioDevolucion"] == "Revisar"
        for row in body["data"]
    )
    legacy = f"{now.isoformat()}|{min(alert.id for alert in alerts)}"
    assert (await client.get("/api/v1/alerts/mine", params={"cursor": legacy})).json()["data"] == []
    # Prove the header endpoint emits no line-table query at all.
    statements = []

    def capture(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    event.listen(uow.session.bind.sync_engine, "before_cursor_execute", capture)
    try:
        listing = await client.get("/api/v1/solicitudes")
    finally:
        event.remove(uow.session.bind.sync_engine, "before_cursor_execute", capture)
    assert listing.status_code == 200
    assert all(row["comentarioDevolucion"] == "Revisar" for row in listing.json()["data"])
    assert not any("solicitud_lineas" in statement for statement in statements)
    detail = (await client.get(f"/api/v1/solicitudes/{request_ids[0]}")).json()["data"]
    assert [version["numero"] for version in detail["versiones"]] == [-1, 1, 2]
    assert [len(version["lineas"]) for version in detail["versiones"]] == [0, 1, 1]
    assert detail["versiones"][-1]["lineas"][0]["costoTotal"] == "1.2345"
    alert_detail = (await client.get(f"/api/v1/alerts/{alerts[0].id}/detail")).json()["data"]
    assert alert_detail["totalCosto"] == "1.2345"
    assert alert_detail["comentarioDevolucion"] == "Revisar"


@pytest.mark.parametrize(
    "database", ["stocklisto", "stocklisto_test", "scale", "stocklisto_scale_backup", ""]
)
def test_scale_seed_refuses_other_database_names(database):
    with pytest.raises(ValueError, match="must end in _scale"):
        scale_url(f"postgresql+asyncpg://localhost/{database}")
    assert scale_url("postgresql://localhost/stocklisto_scale").database == "stocklisto_scale"


async def test_scale_seed_guard_precedes_connection(monkeypatch):
    from app.devtools import seed_scale

    def unexpected_engine(*args, **kwargs):
        pytest.fail("Unsafe seed attempted to create an engine")

    monkeypatch.setattr(seed_scale, "create_async_engine", unexpected_engine)
    for reset in (False, True):
        with pytest.raises(ValueError, match="must end in _scale"):
            await seed_scale.seed("postgresql://localhost/stocklisto", reset=reset)
    with pytest.raises(ValueError, match="query parameters"):
        await seed_scale.seed("postgresql://localhost/stocklisto_scale?database=stocklisto")


async def test_report_total_obeys_filters_before_paging(client, uow, as_user, admin_user):
    rows = await products(uow)
    await products(uow, 2)  # Outside the category filter.
    as_user(admin_user)
    stock = (
        await client.get(
            "/api/v1/reports/stock", params={"category": str(rows[0].id_categoria), "limit": 1}
        )
    ).json()
    assert stock["meta"]["total"] == 7 and len(stock["data"]) == 1
    absent = (
        await client.get("/api/v1/reports/stock", params={"category": str(uuid.uuid4())})
    ).json()
    assert absent["data"] == [] and absent["meta"]["total"] == 0
    assert absent["meta"]["nextCursor"] is None
