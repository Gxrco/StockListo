"""ADMIN reports; existing JSON shapes and optional pagination metadata."""

from __future__ import annotations

import csv
import io
import uuid
from collections.abc import AsyncIterator
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell

from app.core.policy import load_policy
from app.core.problems import validation_error
from app.core.security import CurrentUser, get_current_user, require_role
from app.db.uow import AsyncUnitOfWork
from app.repositories.report_repo import ReportRepository

router = APIRouter()
AdminOnly = Annotated[CurrentUser, Depends(require_role("ADMIN"))]
Limit = Annotated[int | None, Query(ge=1, le=10000)]
Report = Literal["stock", "movements", "expiry", "valuation"]


def wire(row: dict) -> dict:
    return {
        key: value.isoformat()
        if isinstance(value, (date, datetime))
        else str(value)
        if isinstance(value, (Decimal, uuid.UUID))
        else value
        for key, value in row.items()
    }


def dates(from_: datetime | None, to: datetime | None) -> None:
    if from_ and to:
        # Naive input retains the old DB/session interpretation.
        if (from_.tzinfo is None) != (to.tzinfo is None):
            raise validation_error("Las fechas deben usar la misma zona horaria.")
        if from_ > to:
            raise validation_error("from debe ser anterior a to.")


async def page(report: Report, limit: int | None, cursor: str | None, **filters: object) -> dict:
    defaults = {"stock": 500, "movements": 500, "expiry": None, "valuation": 1000}
    async with AsyncUnitOfWork() as uow:
        rows, next_cursor = await ReportRepository(uow.session).page(
            report, limit if limit is not None else defaults[report], cursor, **filters
        )
    data: list | dict = [wire(row) for row in rows]
    if report == "valuation":
        data = {
            "totalValuacion": str(sum((r["valorTotal"] for r in rows), Decimal(0)))
            if rows
            else "0",
            "productos": len(rows),
            "detalle": data,
        }
    response = {"data": data}
    if limit is not None or cursor is not None:
        response["meta"] = {
            "limit": limit if limit is not None else defaults[report],
            "nextCursor": next_cursor,
        }
    return response


@router.get("/stock")
async def report_stock(
    _: AdminOnly,
    category: uuid.UUID | None = None,
    category_id: uuid.UUID | None = None,
    limit: Limit = None,
    cursor: str | None = None,
) -> dict:
    return await page("stock", limit, cursor, category=category_id or category)


@router.get("/movements")
async def report_movements(
    _: AdminOnly,
    from_: Annotated[datetime | None, Query(alias="from")] = None,
    to: datetime | None = None,
    type_: str | None = Query(default=None, alias="type"),
    limit: Limit = None,
    cursor: str | None = None,
) -> dict:
    dates(from_, to)
    return await page("movements", limit, cursor, from_dt=from_, to_dt=to, type_=type_)


@router.get("/expiry")
async def report_expiry(
    _: AdminOnly,
    within_days: int = Query(default=30, alias="withinDays"),
    limit: Limit = None,
    cursor: str | None = None,
) -> dict:
    return await page("expiry", limit, cursor, within_days=within_days)


@router.get("/valuation")
async def report_valuation(_: AdminOnly, limit: Limit = None, cursor: str | None = None) -> dict:
    return await page("valuation", limit, cursor)


@router.get("/dashboard")
async def report_dashboard(_: AdminOnly) -> dict:
    async with AsyncUnitOfWork() as uow:
        return {"data": await ReportRepository(uow.session).dashboard()}


@router.get("/my-dashboard")
async def report_my_dashboard(
    user: Annotated[CurrentUser, Depends(get_current_user)],
) -> dict:
    async with AsyncUnitOfWork() as uow:
        policy = await load_policy(uow)
        data = await ReportRepository(uow.session).my_dashboard(
            uuid.UUID(user.id), user.role, policy.dias_anticipacion_vencimiento
        )
    for key in ("productosStockBajo", "lotesPorVencer", "ultimasSolicitudes"):
        if key in data:
            data[key] = [wire(row) for row in data[key]]
    return {"data": data}


_HEADERS = {
    "stock": ["id", "codigo", "nombre", "stockActual", "costoPromedio", "valorTotal", "categoria"],
    "movements": [
        "id",
        "tipo",
        "productoId",
        "productoNombre",
        "cantidad",
        "costoUnitario",
        "saldo",
        "fecha",
    ],
    "expiry": ["loteId", "productoId", "productoNombre", "cantidadActual", "fechaVencimiento"],
    "valuation": ["id", "nombre", "stockActual", "costoPromedio", "valorTotal"],
}


async def export_rows(report: Report, filters: dict) -> AsyncIterator[dict]:
    # The generator owns its session throughout streaming; JSON caps do not apply.
    async with AsyncUnitOfWork() as uow:
        repo = ReportRepository(uow.session)
        cursor = None
        while True:
            rows, cursor = await repo.page(report, 1000, cursor, **filters)
            for row in rows:
                yield wire(row)
            if cursor is None:
                break


@router.get("/{report}/export")
async def export_report(
    report: Report,
    _: AdminOnly,
    format_: Literal["csv", "xlsx"] = Query(default="csv", alias="format"),
    category: uuid.UUID | None = None,
    category_id: uuid.UUID | None = None,
    from_: Annotated[datetime | None, Query(alias="from")] = None,
    to: datetime | None = None,
    type_: str | None = Query(default=None, alias="type"),
    within_days: int = Query(default=30, alias="withinDays"),
) -> StreamingResponse:
    dates(from_, to)
    filters = {
        "category": category_id or category,
        "from_dt": from_,
        "to_dt": to,
        "type_": type_,
        "within_days": within_days,
    }
    headers = _HEADERS[report]
    attachment = {"Content-Disposition": f'attachment; filename="{report}.{format_}"'}
    if format_ == "csv":

        async def chunks() -> AsyncIterator[str]:
            buffer = io.StringIO(newline="")
            writer = csv.DictWriter(buffer, fieldnames=headers)
            writer.writeheader()
            yield buffer.getvalue()
            async for row in export_rows(report, filters):
                buffer.seek(0)
                buffer.truncate(0)
                writer.writerow(row)
                yield buffer.getvalue()

        return StreamingResponse(chunks(), media_type="text/csv", headers=attachment)
    workbook = Workbook(write_only=True)
    sheet = workbook.create_sheet(report)
    sheet.append(headers)
    async for row in export_rows(report, filters):
        # Explicit string cells preserve money and avoid interpreting names as formulas.
        cells = []
        for key in headers:
            value = row[key]
            cell = WriteOnlyCell(sheet, value=value)
            if isinstance(value, str):
                cell.data_type = "s"
            cells.append(cell)
        sheet.append(cells)
    buffer = io.BytesIO()
    workbook.save(buffer)
    workbook.close()
    buffer.seek(0)
    return StreamingResponse(
        iter(lambda: buffer.read(65536), b""),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=attachment,
    )
