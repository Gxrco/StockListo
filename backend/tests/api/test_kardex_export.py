"""Real database checks for exports, role access, date bounds and full-ledger balances."""

from __future__ import annotations

import csv
import io
import uuid
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from httpx import AsyncClient
from openpyxl import load_workbook

from app.db.uow import AsyncUnitOfWork
from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.models.usuario import Usuario


@pytest.mark.parametrize("role", ["ADMIN", "OPERATOR", "VIEWER"])
@pytest.mark.parametrize("format_", ["csv", "xlsx"])
async def test_kardex_export_complete_range_and_roles(
    uow: AsyncUnitOfWork,
    client: AsyncClient,
    as_user: Callable,
    admin_user: Usuario,
    operator_user: Usuario,
    viewer_user: Usuario,
    role: str,
    format_: str,
) -> None:
    category = await uow.categorias.add(Categoria(nombre=f"Kardex export-{uuid.uuid4()}"))
    product = await uow.productos.add(
        Producto(
            codigo=f"EXP-{uuid.uuid4()}",
            nombre="=Producto de exportación",
            unidad_base="unidad",
            id_categoria=category.id,
            costo_promedio_ponderado=Decimal("2.1234"),
        )
    )
    lot = await uow.lotes.add(
        Lote(
            id_producto=product.id,
            numero_factura="FAC-2026-12",
            fecha_vencimiento=date(2027, 1, 13),
            activo=False,
            cantidad_inicial=1000,
            cantidad_actual=1000,
            unidades_por_caja=1,
            costo_total=Decimal("2123.4"),
            costo_unitario=Decimal("2.1234"),
        )
    )
    start = datetime(2026, 12, 1, 6, tzinfo=UTC)
    # 1005 tied rows exceed both the list's 200-row limit and the stream's fetch size.
    quantities = [20] + [2 if i % 2 == 0 else -1 for i in range(1005)] + [50]
    balance = 0
    for index, quantity in enumerate(quantities):
        balance += quantity
        uow.session.add(
            MovimientoKardex(
                id=uuid.UUID(int=(product.id.int >> 32 << 32) + index),
                id_producto=product.id,
                id_lote=lot.id,
                id_usuario=operator_user.id,
                id_usuario_autoriza=admin_user.id,
                cantidad=quantity,
                tipo="INGRESO" if quantity > 0 else "DESPACHO",
                referencia=f"REF-{index}",
                costo_unitario=Decimal("2.1234"),
                saldo_post_movimiento=balance,
                fecha_movimiento=start - timedelta(microseconds=1)
                if index == 0
                else start + timedelta(days=1)
                if index == len(quantities) - 1
                else start,
            )
        )
    await uow.commit()
    as_user({"ADMIN": admin_user, "OPERATOR": operator_user, "VIEWER": viewer_user}[role])
    url = f"/api/v1/kardex/products/{product.id}"
    filters = {"from": "2026-12-01", "to": "2026-12-01"}
    response = await client.get(f"{url}/export", params={**filters, "format": format_})
    assert response.status_code == 200
    assert response.headers["content-disposition"].startswith('attachment; filename="stocklisto_kardex_EXP-')
    assert response.headers["content-disposition"].endswith(f".{format_}")
    if format_ == "csv":
        assert response.headers["content-type"].startswith("text/csv")
        rows = list(csv.DictReader(io.StringIO(response.text)))
    else:
        assert "spreadsheetml" in response.headers["content-type"]
        workbook = load_workbook(io.BytesIO(response.content))
        sheet = workbook.active
        assert sheet is not None
        assert sheet["B2"].value == product.codigo
        assert sheet["B3"].value == product.nombre
        assert sheet["B3"].data_type == "s"
        assert sheet["B4"].value == category.nombre
        assert sheet["B5"].value == "unidad"
        values = list(sheet.values)
        rows = [dict(zip(values[8], row, strict=True)) for row in values[9:]]
        workbook.close()
    assert len(rows) == 1005
    assert rows[0]["Fecha"] == "2026-12-01T00:00:00-06:00"
    assert rows[0]["Usuario"] == operator_user.nombre
    assert rows[0]["Autorizó"] == admin_user.nombre
    assert rows[0]["Lote"] == "Fact. FAC-2026-12 · vence 13/01/2027"
    assert rows[0]["Lote ID"] == str(lot.id)
    assert list(rows[0])[-1] == "Lote ID"
    assert rows[0]["Costo unitario"] == "2.1234"
    assert int(rows[0]["Cantidad"]) == 2
    assert int(rows[1]["Cantidad"]) == -1
    assert int(rows[0]["Saldo"]) == 22
    assert [row["Referencia"] for row in rows] == [f"REF-{i}" for i in range(1, 1006)]
    expected = 20
    for row, quantity in zip(rows, quantities[1:-1], strict=True):
        expected += quantity
        assert int(row["Saldo"]) == expected
    first_page = (await client.get(url, params=filters)).json()
    assert first_page["meta"]["saldoInicial"] == 20
    assert first_page["data"][0]["saldo_calculado"] == int(rows[0]["Saldo"])
    empty = (await client.get(url, params={"from": "2026-12-03"})).json()
    assert empty["data"] == []
    assert empty["meta"]["saldoInicial"] == balance


@pytest.mark.parametrize("format_", ["csv", "xlsx"])
async def test_kardex_export_unknown_product(
    client: AsyncClient, as_user: Callable, viewer_user: Usuario, format_: str
) -> None:
    as_user(viewer_user)
    response = await client.get(
        f"/api/v1/kardex/products/{uuid.uuid4()}/export", params={"format": format_}
    )
    assert response.status_code == 404


async def test_kardex_export_requires_auth(client: AsyncClient) -> None:
    response = await client.get(f"/api/v1/kardex/products/{uuid.uuid4()}/export")
    assert response.status_code == 401
