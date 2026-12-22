"""Suggested product codes, code checks, similar names and category prefixes."""

from __future__ import annotations

import importlib.util
import uuid
from collections.abc import Callable
from pathlib import Path

import pytest
import sqlalchemy as sa
from httpx import AsyncClient

from app.db.uow import AsyncUnitOfWork
from app.models.categoria import Categoria
from app.models.producto import Producto
from app.models.usuario import Usuario
from app.repositories.producto_repo import next_code

PRODUCTS = "/api/v1/products"
CATEGORIES = "/api/v1/categories"


async def make_category(uow: AsyncUnitOfWork, prefijo: str | None) -> Categoria:
    return await uow.categorias.add(
        Categoria(nombre=f"Cat {uuid.uuid4().hex}", prefijo_codigo=prefijo)
    )


async def make_product(
    uow: AsyncUnitOfWork, cat: Categoria, codigo: str, nombre: str = "Producto", activo: bool = True
) -> Producto:
    return await uow.productos.add(
        Producto(
            codigo=codigo, nombre=nombre, unidad_base="unidad", id_categoria=cat.id, activo=activo
        )
    )


@pytest.mark.parametrize(
    ("prefijo", "latest", "expected"),
    [
        ("INM", ["INM0067", "INM0066"], "INM0068"),
        ("CONSUM", ["CONSUM99"], "CONSUM100"),
        ("3RA OP", ["3RA OP003"], "3RA OP004"),
        ("BACT", ["BACT61", "BACT060"], "BACT062"),
        ("NUEVA", [], "NUEVA001"),
    ],
)
def test_next_code_keeps_padding(prefijo: str, latest: list[str], expected: str) -> None:
    assert next_code(prefijo, latest) == expected


async def test_suggestion_follows_the_highest_code(
    uow: AsyncUnitOfWork, client: AsyncClient, as_user: Callable, operator_user: Usuario
) -> None:
    cat = await make_category(uow, "ZQT")
    await make_product(uow, cat, "ZQT0009")
    await make_product(uow, cat, "ZQT0012", "El último", activo=False)
    # Another series and a code without number never count.
    await make_product(uow, cat, "ZQTX0500")
    await make_product(uow, cat, "ZQT-VARIOS")
    as_user(operator_user)
    data = (await client.get(f"{PRODUCTS}/next-code?categoryId={cat.id}")).json()["data"]
    assert data["siguiente"] == "ZQT0013"
    assert data["ultimos"] == [
        {"codigo": "ZQT0012", "nombre": "El último"},
        {"codigo": "ZQT0009", "nombre": "Producto"},
    ]
    without = await make_category(uow, None)
    data = (await client.get(f"{PRODUCTS}/next-code?categoryId={without.id}")).json()["data"]
    assert data == {"prefijo": None, "siguiente": None, "ultimos": []}
    missing = await client.get(f"{PRODUCTS}/next-code?categoryId={uuid.uuid4()}")
    assert missing.status_code == 404


async def test_code_check_ignores_case_and_spaces(
    uow: AsyncUnitOfWork, client: AsyncClient, as_user: Callable, operator_user: Usuario
) -> None:
    cat = await make_category(uow, "ZQT")
    product = await make_product(uow, cat, "ZQT0067", "Reactivo")
    as_user(operator_user)
    for codigo in ("ZQT0067", "zqt0067", " zqt 0067 "):
        found = await client.get(f"{PRODUCTS}/check-code", params={"codigo": codigo})
        assert found.json()["data"]["producto"]["id"] == str(product.id)
    free = await client.get(f"{PRODUCTS}/check-code", params={"codigo": "ZQT0068"})
    assert free.json()["data"]["producto"] is None

    body = {"codigo": "zqt0067", "nombre": "Otro", "idCategoria": str(cat.id)}
    response = await client.post(PRODUCTS, json=body)
    assert response.status_code == 409
    assert "ZQT0067" in response.json()["detail"]
    created = await client.post(PRODUCTS, json={**body, "codigo": "  ZQT0068 "})
    assert created.json()["data"]["codigo"] == "ZQT0068"
    assert (await client.post(PRODUCTS, json={**body, "codigo": "   "})).status_code == 422


async def test_taking_the_same_code_at_once_is_a_conflict(
    uow: AsyncUnitOfWork,
    client: AsyncClient,
    as_user: Callable,
    operator_user: Usuario,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cat = await make_category(uow, "ZQT")
    await make_product(uow, cat, "ZQT001")
    await uow.commit()

    async def not_seen_yet(*_: object) -> None:
        return None

    monkeypatch.setattr("app.repositories.producto_repo.ProductoRepository.find_by_codigo", not_seen_yet)
    as_user(operator_user)
    response = await client.post(
        PRODUCTS, json={"codigo": "ZQT001", "nombre": "Otro", "idCategoria": str(cat.id)}
    )
    assert response.status_code == 409
    assert response.json()["type"] == "conflict"


async def test_similar_names(
    uow: AsyncUnitOfWork, client: AsyncClient, as_user: Callable, operator_user: Usuario
) -> None:
    cat = await make_category(uow, None)
    await make_product(uow, cat, uuid.uuid4().hex, "ZUMOLITO DE PRUEBA FRASCO 250 ML")
    await make_product(uow, cat, uuid.uuid4().hex, "Guantes")
    as_user(operator_user)
    found = await client.get(f"{PRODUCTS}/similar", params={"nombre": "zumolito prueba"})
    assert [p["nombre"] for p in found.json()["data"]] == ["ZUMOLITO DE PRUEBA FRASCO 250 ML"]


async def test_viewer_cannot_use_the_creation_helpers(
    client: AsyncClient, as_user: Callable, viewer_user: Usuario
) -> None:
    as_user(viewer_user)
    for path in (f"next-code?categoryId={uuid.uuid4()}", "check-code?codigo=A", "similar?nombre=abc"):
        assert (await client.get(f"{PRODUCTS}/{path}")).status_code == 403


async def test_category_prefix_is_normalized_unique_and_editable(
    uow: AsyncUnitOfWork, client: AsyncClient, as_user: Callable, admin_user: Usuario
) -> None:
    as_user(admin_user)
    name = uuid.uuid4().hex
    created = await client.post(CATEGORIES, json={"nombre": name, "prefijoCodigo": " zqt "})
    assert created.status_code == 201
    cat_id = created.json()["data"]["id"]
    listed = (await client.get(CATEGORIES, params={"search": name})).json()["data"]
    assert listed[0]["prefijoCodigo"] == "ZQT"

    taken = await client.post(CATEGORIES, json={"nombre": uuid.uuid4().hex, "prefijoCodigo": "ZQT"})
    assert taken.status_code == 409
    assert name in taken.json()["detail"]
    for bad in ("ZQT1", "  ", "X" * 21):
        response = await client.post(
            CATEGORIES, json={"nombre": uuid.uuid4().hex, "prefijoCodigo": bad}
        )
        assert response.status_code == 422

    kept = await client.patch(f"{CATEGORIES}/{cat_id}", json={"prefijoCodigo": "ZQT"})
    assert kept.status_code == 200
    await client.patch(f"{CATEGORIES}/{cat_id}", json={"prefijoCodigo": "ZQW"})
    suggested = await client.get(f"{PRODUCTS}/next-code?categoryId={cat_id}")
    assert suggested.json()["data"]["siguiente"] == "ZQW001"


async def test_migration_backfills_the_most_common_prefix(uow: AsyncUnitOfWork) -> None:
    spec = importlib.util.spec_from_file_location(
        "migration_0014",
        Path(__file__).resolve().parents[2] / "alembic/versions/0014_prefijo_codigo.py",
    )
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    cat, plain = await make_category(uow, None), await make_category(uow, None)
    for codigo in ("zqt001", "ZQT002", "OTRO9", "SINNUMERO"):
        await make_product(uow, cat, codigo)
    await make_product(uow, plain, "12345")
    await uow.session.execute(sa.text(migration.BACKFILL))
    await uow.session.refresh(cat)
    await uow.session.refresh(plain)
    assert cat.prefijo_codigo == "ZQT"
    assert plain.prefijo_codigo is None


async def test_suggestions_can_be_turned_off(
    uow: AsyncUnitOfWork,
    client: AsyncClient,
    as_user: Callable,
    admin_user: Usuario,
    operator_user: Usuario,
) -> None:
    cat = await make_category(uow, "ZQS")
    await make_product(uow, cat, "ZQS004", "Referencia")
    url = f"{PRODUCTS}/next-code?categoryId={cat.id}"
    as_user(operator_user)
    assert (await client.get(url)).json()["data"]["siguiente"] == "ZQS005"

    as_user(admin_user)
    assert (await client.get("/api/v1/config")).json()["data"]["sugerirCodigo"] is True
    off = await client.patch("/api/v1/config", json={"sugerirCodigo": False})
    assert off.json()["data"]["sugerirCodigo"] is False

    as_user(operator_user)
    assert (await client.get(url)).json()["data"] == {
        "prefijo": "ZQS",
        "siguiente": None,
        "ultimos": [{"codigo": "ZQS004", "nombre": "Referencia"}],
    }
