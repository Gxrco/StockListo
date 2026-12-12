"""Kardex per-product endpoint with running-balance window function."""

from __future__ import annotations

import csv
import io
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell

from app.core.clock import (
    DateFilter,
    business_tz,
    date_range,
    export_disposition,
    export_filename,
    export_timestamp,
)
from app.core.policy import load_policy
from app.core.problems import not_found, validation_error
from app.core.security import CurrentUser, get_current_user
from app.db.uow import AsyncUnitOfWork
from app.repositories.report_repo import decode_cursor, encode_cursor

router = APIRouter()
AnyAuth = Annotated[CurrentUser, Depends(get_current_user)]

_DEFAULT_FROM = "2000-01-01T00:00:00+00:00"
_DEFAULT_TO = "2099-12-31T23:59:59+00:00"


@router.get("/products/{product_id}")
async def get_kardex(
    product_id: uuid.UUID,
    _: AnyAuth,
    from_: Annotated[DateFilter | None, Query(alias="from")] = None,
    to: DateFilter | None = None,
    show_balance: bool = Query(default=True, alias="showBalance"),
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
) -> dict:
    async with AsyncUnitOfWork() as uow:
        p = await uow.productos.find_by_id(product_id)
        if not p:
            raise not_found("Producto")

        tz = business_tz(await load_policy(uow))
        start, end = date_range(from_, to, tz)
        from_dt = start or datetime.fromisoformat(_DEFAULT_FROM)
        to_dt = end or datetime.now(UTC)
        cursor_dt: tuple[datetime, uuid.UUID] | datetime | None = None
        if cursor:
            try:
                # Accept timestamp-only cursors from existing callers.
                cursor_dt = datetime.fromisoformat(cursor)
            except ValueError:
                value, row_id = decode_cursor(cursor)
                try:
                    cursor_dt = (datetime.fromisoformat(value), row_id)
                except ValueError as exc:
                    raise validation_error("Cursor inválido.") from exc
        from_dt = from_dt.replace(tzinfo=UTC) if from_dt.tzinfo is None else from_dt
        to_dt = to_dt.replace(tzinfo=UTC) if to_dt.tzinfo is None else to_dt
        if from_dt > to_dt:
            raise validation_error("from debe ser anterior a to.")

        rows = await uow.kardex.list_with_running_balance(
            producto_id=product_id,
            from_dt=from_dt,
            to_dt=to_dt,
            cursor=cursor_dt,
            limit=limit + 1,
        )
        next_cursor = None
        if len(rows) > limit:
            rows = rows[:limit]
            last = rows[-1]
            next_cursor = encode_cursor(last["fecha_movimiento"].isoformat(), str(last["id"]))
        for row in rows:
            row["costo_unitario"] = str(row["costo_unitario"])
        return {
            "data": rows,
            "meta": {
                "productoId": str(product_id),
                "productoNombre": p.nombre,
                "saldoInicial": await uow.kardex.get_opening_balance(product_id, from_dt),
                "limit": limit,
                "nextCursor": next_cursor,
            },
        }


_EXPORT_COLUMNS = {
    "fecha": "Fecha", "tipo": "Tipo", "referencia": "Referencia", "lote": "Lote",
    "usuario": "Usuario", "autorizo": "Autorizó", "cantidad": "Cantidad", "saldo": "Saldo",
    "costo": "Costo unitario",
}


@router.get("/products/{product_id}/export")
async def export_kardex(
    product_id: uuid.UUID,
    _: AnyAuth,
    format_: Literal["csv", "xlsx"] = Query(default="csv", alias="format"),
    from_: Annotated[DateFilter | None, Query(alias="from")] = None,
    to: DateFilter | None = None,
    columns: str | None = None,
) -> StreamingResponse:
    selected = set(_EXPORT_COLUMNS) if columns is None else set(columns.split(","))
    if selected - _EXPORT_COLUMNS.keys():
        raise validation_error("Columnas desconocidas en la exportación.")
    selected.update(("fecha", "cantidad", "saldo"))
    keys = [key for key in _EXPORT_COLUMNS if key in selected]
    async with AsyncUnitOfWork() as uow:
        product = await uow.productos.find_with_categoria(product_id)
        if not product:
            raise not_found("Producto")
        tz = business_tz(await load_policy(uow))
        start, end = date_range(from_, to, tz)
        start = start or datetime.fromisoformat(_DEFAULT_FROM)
        end = end or datetime.now(UTC)
        if start > end:
            raise validation_error("from debe ser anterior a to.")
        filename = export_filename("kardex", tz, product.codigo, format_)
        product_header = [
            ["StockListo", "Kardex"],
            ["Código", product.codigo],
            ["Producto", product.nombre],
            ["Categoría", product.categoria.nombre if product.categoria else "—"],
            ["Unidad", product.unidad_base],
            ["Desde", export_timestamp(start, tz)],
            ["Hasta", export_timestamp(end, tz)],
        ]

    headers = [_EXPORT_COLUMNS[key] for key in keys]
    if "lote" in selected:
        headers.append("Lote ID")

    async def rows() -> AsyncIterator[list]:
        # Own the session until streaming finishes; no list-page cap or cursor truncation.
        async with AsyncUnitOfWork() as uow:
            async for row in uow.kardex.export_with_running_balance(product_id, start, end):
                quantity = row["cantidad"]
                lot_id = str(row["id_lote"] or "")
                invoice = (row["lote_numero_factura"] or "").strip()
                ingress = row["lote_fecha_ingreso"]
                expiry = row["lote_fecha_vencimiento"]
                lot_label = ""
                if lot_id:
                    identity = (
                        f"Fact. {invoice}"
                        if invoice
                        else f"Ingreso {ingress.astimezone(tz):%d/%m/%Y}"
                        if ingress
                        else lot_id[:8]
                    )
                    lot_label = (
                        f"{identity} · vence {expiry:%d/%m/%Y}"
                        if expiry
                        else f"{identity} · sin vencimiento"
                    )
                values = {
                    "fecha": export_timestamp(row["fecha_movimiento"], tz),
                    "tipo": row["tipo"], "referencia": row["referencia"] or "", "lote": lot_label,
                    "usuario": row["usuario_nombre"] or "", "autorizo": row["autorizador_nombre"] or "",
                    "cantidad": quantity, "saldo": row["saldo_calculado"],
                    "costo": str(row["costo_unitario"]),
                }
                yield [values[key] for key in keys] + ([lot_id] if "lote" in selected else [])

    attachment = {"Content-Disposition": export_disposition(filename)}
    if format_ == "csv":

        async def chunks() -> AsyncIterator[str]:
            buffer = io.StringIO(newline="")
            writer = csv.writer(buffer)
            writer.writerow(headers)
            yield buffer.getvalue()
            async for row in rows():
                buffer.seek(0)
                buffer.truncate(0)
                # Spreadsheet applications must treat user-entered values as text.
                writer.writerow(
                    [
                        "'" + value
                        if isinstance(value, str)
                        and value.startswith(("=", "+", "-", "@", "\t", "\r", "\n"))
                        else value
                        for value in row
                    ]
                )
                yield buffer.getvalue()

        return StreamingResponse(chunks(), media_type="text/csv", headers=attachment)

    workbook = Workbook(write_only=True)
    sheet = workbook.create_sheet("Kardex")
    sheet.freeze_panes = "A10"

    def append(values: list) -> None:
        cells = []
        for value in values:
            cell = WriteOnlyCell(sheet, value=value)
            if isinstance(value, str):
                cell.data_type = "s"
            cells.append(cell)
        sheet.append(cells)

    for header in product_header:
        append(header)
    append([])
    append(headers)
    async for row in rows():
        append(row)
    buffer = io.BytesIO()
    workbook.save(buffer)
    workbook.close()
    buffer.seek(0)
    return StreamingResponse(
        iter(lambda: buffer.read(65536), b""),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=attachment,
    )
