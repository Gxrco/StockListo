"""Contracts the UI relies on: read alerts, session policy, product sort, expiry window."""

import uuid
from datetime import timedelta
from decimal import Decimal

import pytest

from app.core.clock import business_today, business_tz
from app.core.policy import load_policy
from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.producto import Producto
from app.repositories.producto_repo import is_low_stock


async def seed(uow, *specs):
    category = await uow.categorias.add(Categoria(nombre=f"Usability-{uuid.uuid4()}"))
    rows = [
        Producto(
            codigo=f"USA-{i}-{uuid.uuid4()}",
            nombre=f"Usabilidad {i}",
            id_categoria=category.id,
            stock_actual=stock,
            stock_minimo=5,
            costo_promedio_ponderado=cost,
        )
        for i, (stock, cost) in enumerate(specs)
    ]
    uow.session.add_all(rows)
    await uow.commit()
    return rows


async def test_read_stock_alert_stays_active_until_stock_recovers(client, uow, as_user, admin_user):
    [product] = await seed(uow, (0, Decimal("1")))
    as_user(admin_user)
    result = (await client.post("/api/v1/alerts/evaluate")).json()["data"]
    assert result == {"status": "evaluated", "stockBajo": 1, "porVencer": 0}
    alert = (await client.get("/api/v1/alerts?tipo=STOCK_MINIMO")).json()["data"][0]
    assert (await client.post(f"/api/v1/alerts/{alert['id']}/read")).status_code == 204

    active = (await client.get("/api/v1/alerts")).json()
    assert [(a["id"], a["leida"], a["archivada"]) for a in active["data"]] == [
        (alert["id"], True, False)
    ]
    assert active["meta"]["unreadCount"] == 0
    assert (await client.get("/api/v1/alerts?status=unread")).json()["data"] == []
    assert (await client.get("/api/v1/alerts?archived=true")).json()["data"] == []
    # Re-evaluating the same condition does not nag.
    await client.post("/api/v1/alerts/evaluate")
    assert (await client.get("/api/v1/alerts")).json()["meta"]["unreadCount"] == 0

    await uow.session.refresh(product)
    product.stock_actual = 50
    await uow.commit()
    await client.post("/api/v1/alerts/evaluate")
    assert (await client.get("/api/v1/alerts")).json()["data"] == []
    archived = (await client.get("/api/v1/alerts?archived=true")).json()["data"]
    assert [a["id"] for a in archived] == [alert["id"]]


async def test_me_exposes_the_authorization_policy(client, as_user, admin_user, operator_user):
    as_user(admin_user)
    config = (await client.get("/api/v1/config")).json()["data"]
    as_user(operator_user)
    policy = (await client.get("/api/v1/auth/me")).json()["autorizaciones"]
    assert policy["ingresoOperador"] is config["requerirAuthIngresoOperador"]
    assert policy["despacho"] is config["requerirAuthDespacho"]
    assert policy["umbralUnidades"] == config["despachoAuthUmbralUnidades"]
    assert isinstance(policy["umbralMonto"], str)
    assert Decimal(policy["umbralMonto"]) == Decimal(str(config["despachoAuthUmbralMonto"]))


@pytest.mark.parametrize(
    ("sort", "ascending"),
    [("stock", [1, 2, 0]), ("costo", [2, 0, 1]), ("codigo", [0, 1, 2]), ("nombre", [0, 1, 2])],
)
async def test_products_sort_over_the_whole_list(
    client, uow, as_user, viewer_user, sort, ascending
):
    rows = await seed(uow, (30, Decimal("2")), (1, Decimal("3")), (9, Decimal("1")))
    as_user(viewer_user)
    for order, expected in (("asc", ascending), ("desc", ascending[::-1])):
        seen = []
        for page in (1, 2, 3):
            params = {"q": "Usabilidad", "sort": sort, "order": order, "page": page, "perPage": 1}
            seen += (await client.get("/api/v1/products", params=params)).json()["data"]
        assert [p["id"] for p in seen] == [str(rows[i].id) for i in expected]
    assert (await client.get("/api/v1/products?sort=id")).status_code == 422


async def test_expiry_report_defaults_to_the_configured_window(client, uow, as_user, admin_user):
    [product] = await seed(uow, (10, Decimal("1")))
    policy = await load_policy(uow)
    window = policy.dias_anticipacion_vencimiento
    today = business_today(business_tz(policy))
    lots = [
        Lote(
            id_producto=product.id,
            cantidad_inicial=1,
            cantidad_actual=1,
            costo_total=Decimal("1"),
            costo_unitario=Decimal("1"),
            fecha_vencimiento=today + timedelta(days=days),
        )
        for days in (window, window + 1)
    ]
    uow.session.add_all(lots)
    await uow.commit()
    as_user(admin_user)
    default = (await client.get("/api/v1/reports/expiry")).json()
    assert default["meta"]["withinDays"] == window
    assert [row["loteId"] for row in default["data"]] == [str(lots[0].id)]
    wider = (await client.get(f"/api/v1/reports/expiry?withinDays={window + 1}")).json()
    assert len(wider["data"]) == 2
    export = (await client.get("/api/v1/reports/expiry/export?format=csv")).text
    assert len(export.strip().splitlines()) == 2


@pytest.mark.parametrize("password", ["corta1234", " " * 12])
async def test_new_users_need_a_real_password(client, as_user, admin_user, password):
    as_user(admin_user)
    response = await client.post(
        "/api/v1/users",
        json={"nombre": "Nuevo", "email": "nuevo@test.dev", "password": password},
    )
    assert response.status_code == 422


async def test_a_product_without_minimum_is_never_low(client, uow, as_user, admin_user):
    without, low = await seed(uow, (0, Decimal("1")), (0, Decimal("1")))
    as_user(admin_user)
    await client.post("/api/v1/alerts/evaluate")
    assert (await client.get("/api/v1/alerts")).json()["meta"]["total"] == 2

    await uow.session.refresh(without)
    without.stock_minimo = 0
    await uow.commit()
    result = (await client.post("/api/v1/alerts/evaluate")).json()["data"]
    assert result["stockBajo"] == 1
    active = (await client.get("/api/v1/alerts")).json()["data"]
    assert [a["productoId"] for a in active] == [str(low.id)]
    # Its earlier alert is archived, not lost.
    archived = (await client.get("/api/v1/alerts?archived=true")).json()["data"]
    assert [a["productoId"] for a in archived] == [str(without.id)]

    low_ids = [p["id"] for p in (await client.get("/api/v1/products?status=low")).json()["data"]]
    assert low_ids == [str(low.id)]
    out = (await client.get("/api/v1/products?status=out")).json()["data"]
    assert {p["id"] for p in out} == {str(without.id), str(low.id)}
    dashboard = (await client.get("/api/v1/reports/dashboard")).json()["data"]
    assert dashboard["productosStockBajo"] == 1
    mine = (await client.get("/api/v1/reports/my-dashboard")).json()["data"]
    assert [p["id"] for p in mine["productosStockBajo"]] == [str(low.id)]


@pytest.mark.parametrize(
    ("activo", "stock", "minimo", "expected"),
    [
        (True, 0, 0, False),
        (True, 0, 5, True),
        (True, 5, 5, True),
        (True, 6, 5, False),
        (False, 0, 5, False),
    ],
)
def test_is_low_stock(activo, stock, minimo, expected):
    product = Producto(activo=activo, stock_actual=stock, stock_minimo=minimo)
    assert is_low_stock(product) is expected
