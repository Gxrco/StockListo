from __future__ import annotations

import uuid
from collections.abc import Callable
from datetime import UTC, date, datetime

from httpx import AsyncClient

from app.db.uow import AsyncUnitOfWork
from app.models.alerta_sistema import AlertaSistema
from app.models.categoria import Categoria
from app.models.producto import Producto
from app.models.usuario import Usuario


async def test_mine_scoping_pagination_and_resolution(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    uow: AsyncUnitOfWork,
    operator_user: Usuario,
    admin_user: Usuario,
) -> None:
    other = await uow.usuarios.add(
        Usuario(
            nombre="Otro operador",
            email=f"other-{uuid.uuid4()}@test.dev",
            hashed_password=operator_user.hashed_password,
            rol="OPERATOR",
            activo=True,
        )
    )
    await uow.commit()
    now = datetime.now(UTC)
    cat = await uow.categorias.add(Categoria(nombre=str(uuid.uuid4())))
    product = await uow.productos.add(
        Producto(codigo=str(uuid.uuid4()), nombre="Arroz", id_categoria=cat.id)
    )
    own_ids = set()
    for requester, tipo in [
        (operator_user, "INGRESO_PENDIENTE"),
        (operator_user, "DESPACHO_PENDIENTE"),
        (other, "DESPACHO_PENDIENTE"),
        (operator_user, "STOCK_MINIMO"),
    ]:
        if tipo == "STOCK_MINIMO":
            alert = AlertaSistema(
                tipo=tipo,
                severidad="INFO",
                detalle="Stock",
                fecha_evaluacion_dia=date.today(),
                created_at=now,
            )
            uow.session.add(alert)
            await uow.session.flush()
        else:
            payload = (
                {
                    "productoId": str(product.id),
                    "productoNombre": "Arroz",
                    "cantidadCajas": 2,
                    "unidadesPorCaja": 3,
                    "costoUnitario": "1.2500",
                    "usuarioId": str(requester.id),
                }
                if tipo == "INGRESO_PENDIENTE"
                else {
                    "items": [],
                    "productoNombre": "Frijol",
                    "totalUnidades": 4,
                    "totalCosto": "8.0000",
                    "usuarioId": str(requester.id),
                }
            )
            alert = await uow.alertas.create_auth_alert(
                tipo=tipo,
                severidad="INFO",
                detalle="Solicitud de prueba",
                payload=payload,
                id_usuario_solicitante=requester.id,
            )
            alert.created_at = now
            (await uow.solicitudes.for_alert(alert.id)).created_at = now
            await uow.alertas.claim_for_resolution(
                alert.id, "RECHAZADA", admin_user.id, "Factura incorrecta"
            )
        if requester == operator_user and tipo != "STOCK_MINIMO":
            own_ids.add(str(alert.id))
    await uow.commit()
    as_user(operator_user)
    first = await client.get("/api/v1/alerts/mine?limit=1")
    assert first.status_code == 200
    page = first.json()
    second = (
        await client.get(
            "/api/v1/alerts/mine",
            params={
                "limit": 1,
                "cursor": page["meta"]["nextCursor"],
            },
        )
    ).json()
    rows = page["data"] + second["data"]
    assert {row["id"] for row in rows} == own_ids
    assert len(rows) == 2
    assert second["meta"]["nextCursor"] is None
    for row in rows:
        assert row["estado"] == "RECHAZADA"
        assert row["resolutorNombre"] == admin_user.nombre
        assert row["fechaResolucion"] is not None
        assert row["motivoResolucion"] == "Factura incorrecta"
        assert row["solicitudReferencia"].startswith("SOL-")
        assert row["productosCount"] == 1
        if row["tipo"] == "INGRESO_PENDIENTE":
            assert (row["productoNombre"], row["totalUnidades"], row["totalCosto"]) == (
                "Arroz",
                6,
                "7.5000",
            )
        else:
            assert (row["productoNombre"], row["totalUnidades"], row["totalCosto"]) == (
                "Frijol",
                4,
                "8.0000",
            )
    as_user(other)
    rows = (await client.get("/api/v1/alerts/mine")).json()["data"]
    assert len(rows) == 1
    assert rows[0]["id"] not in own_ids


async def test_mine_roles_and_admin_list(
    client: AsyncClient,
    as_user: Callable[[Usuario], None],
    viewer_user: Usuario,
    operator_user: Usuario,
    admin_user: Usuario,
) -> None:
    for user in (viewer_user, operator_user, admin_user):
        as_user(user)
        response = await client.get("/api/v1/alerts/mine")
        assert response.status_code == 200
        assert response.json() == {"data": [], "meta": {"limit": 50, "nextCursor": None}}
        assert (await client.get("/api/v1/alerts")).status_code == (
            200 if user.rol == "ADMIN" else 403
        )
    assert (await client.get("/api/v1/alerts/mine?cursor=invalid")).status_code == 422
    assert (await client.get("/api/v1/alerts/mine?limit=0")).status_code == 422


async def test_mine_requires_authentication(client: AsyncClient) -> None:
    assert (await client.get("/api/v1/alerts/mine")).status_code == 401


def test_request_product_names_are_distinct_and_ordered() -> None:
    from app.api.v1.routers.alerts import _payload_product_names

    first, second = str(uuid.uuid4()), str(uuid.uuid4())
    payload = {
        "productoNombre": "Agar, Bolsas, Agar",
        "lineas": [
            {"productoId": first, "productoNombre": "Agar"},
            {"productoId": second, "productoNombre": "Bolsas"},
            {"productoId": first, "productoNombre": "Agar"},
            "not a line",
        ]
    }
    assert _payload_product_names(payload) == ["Agar", "Bolsas"]
    assert _payload_product_names({"productoNombre": "Arroz"}) == ["Arroz"]
    assert _payload_product_names({}) == []
