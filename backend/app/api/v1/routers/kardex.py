"""Kardex per-product endpoint with running-balance window function."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.core.clock import DateFilter, business_tz, date_range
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
                "limit": limit,
                "nextCursor": next_cursor,
            },
        }
