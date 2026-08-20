"""RBAC matrix: ADMIN / OPERATOR / VIEWER against every router prefix.

Each test hits one representative endpoint per prefix and asserts the status code
the role should get per `require_role(...)` / `get_current_user` in the router
(see CLAUDE.md's role table). Where a prefix has no route reachable without seed
data, we assert "not 403" for allowed roles rather than a specific success code —
the goal here is authorization, not business behaviour.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable

from httpx import AsyncClient

from app.models.usuario import Usuario


async def test_users_admin_only(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    admin_user: Usuario,
    operator_user: Usuario,
    viewer_user: Usuario,
) -> None:
    as_user(admin_user)
    assert (await client.get("/api/v1/users")).status_code == 200

    as_user(operator_user)
    assert (await client.get("/api/v1/users")).status_code == 403

    as_user(viewer_user)
    assert (await client.get("/api/v1/users")).status_code == 403


async def test_categories_any_authenticated_role(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    admin_user: Usuario,
    operator_user: Usuario,
    viewer_user: Usuario,
) -> None:
    for user in (admin_user, operator_user, viewer_user):
        as_user(user)
        assert (await client.get("/api/v1/categories")).status_code == 200


async def test_suppliers_any_authenticated_role(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    admin_user: Usuario,
    operator_user: Usuario,
    viewer_user: Usuario,
) -> None:
    for user in (admin_user, operator_user, viewer_user):
        as_user(user)
        assert (await client.get("/api/v1/suppliers")).status_code == 200


async def test_products_any_authenticated_role(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    admin_user: Usuario,
    operator_user: Usuario,
    viewer_user: Usuario,
) -> None:
    for user in (admin_user, operator_user, viewer_user):
        as_user(user)
        assert (await client.get("/api/v1/products")).status_code == 200


async def test_stock_ingress_operator_and_admin_not_viewer(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    admin_user: Usuario,
    operator_user: Usuario,
    viewer_user: Usuario,
) -> None:
    as_user(admin_user)
    assert (await client.post("/api/v1/stock-ingress", json={})).status_code != 403

    as_user(operator_user)
    assert (await client.post("/api/v1/stock-ingress", json={})).status_code != 403

    as_user(viewer_user)
    assert (await client.post("/api/v1/stock-ingress", json={})).status_code == 403


async def test_dispatch_carts_operator_and_admin_not_viewer(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    admin_user: Usuario,
    operator_user: Usuario,
    viewer_user: Usuario,
) -> None:
    as_user(admin_user)
    assert (await client.post("/api/v1/dispatch-carts")).status_code == 201

    as_user(operator_user)
    assert (await client.post("/api/v1/dispatch-carts")).status_code == 201

    as_user(viewer_user)
    assert (await client.post("/api/v1/dispatch-carts")).status_code == 403


async def test_dispatches_operator_and_admin_not_viewer(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    admin_user: Usuario,
    operator_user: Usuario,
    viewer_user: Usuario,
) -> None:
    as_user(admin_user)
    assert (await client.get("/api/v1/dispatches")).status_code != 403

    as_user(operator_user)
    assert (await client.get("/api/v1/dispatches")).status_code != 403

    as_user(viewer_user)
    assert (await client.get("/api/v1/dispatches")).status_code == 403


async def test_kardex_any_authenticated_role(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    admin_user: Usuario,
    operator_user: Usuario,
    viewer_user: Usuario,
) -> None:
    missing_product = uuid.uuid4()
    for user in (admin_user, operator_user, viewer_user):
        as_user(user)
        resp = await client.get(f"/api/v1/kardex/products/{missing_product}")
        assert resp.status_code != 403
        assert resp.status_code == 404


async def test_reports_admin_only(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    admin_user: Usuario,
    operator_user: Usuario,
    viewer_user: Usuario,
) -> None:
    as_user(admin_user)
    assert (await client.get("/api/v1/reports/dashboard")).status_code == 200

    as_user(operator_user)
    assert (await client.get("/api/v1/reports/dashboard")).status_code == 403

    as_user(viewer_user)
    assert (await client.get("/api/v1/reports/dashboard")).status_code == 403


async def test_alerts_admin_only(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    admin_user: Usuario,
    operator_user: Usuario,
    viewer_user: Usuario,
) -> None:
    as_user(admin_user)
    assert (await client.get("/api/v1/alerts")).status_code == 200

    as_user(operator_user)
    assert (await client.get("/api/v1/alerts")).status_code == 403

    as_user(viewer_user)
    assert (await client.get("/api/v1/alerts")).status_code == 403


async def test_config_admin_only(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    admin_user: Usuario,
    operator_user: Usuario,
    viewer_user: Usuario,
) -> None:
    as_user(admin_user)
    assert (await client.get("/api/v1/config")).status_code == 200

    as_user(operator_user)
    assert (await client.get("/api/v1/config")).status_code == 403

    as_user(viewer_user)
    assert (await client.get("/api/v1/config")).status_code == 403


async def test_unauthenticated_request_is_rejected(client: AsyncClient) -> None:
    resp = await client.get("/api/v1/users")
    assert resp.status_code == 401
