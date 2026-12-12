"""Dispatch notes, scoped to the requester for operators."""

from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.core.clock import load_business_tz
from app.core.problems import not_found, validation_error
from app.core.security import CurrentUser, require_role
from app.db.uow import AsyncUnitOfWork

router = APIRouter()
DispatchReader = Annotated[CurrentUser, Depends(require_role("ADMIN", "OPERATOR"))]


@router.get("")
async def list_despachos(
    current_user: DispatchReader,
    estado: Literal["EJECUTADO", "PENDIENTE", "RECHAZADO", "CANCELADO", "VENCIDO"] | None = None,
    desde: date | None = None,
    hasta: date | None = None,
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=200),
) -> dict:
    if desde and hasta and desde > hasta:
        raise validation_error("Desde no puede ser posterior a hasta.")
    async with AsyncUnitOfWork() as uow:
        rows, total = await uow.despachos.page(
            owner=UUID(current_user.id) if current_user.role != "ADMIN" else None,
            estado=estado,
            desde=desde,
            hasta=hasta,
            page=page,
            limit=limit,
            tz=await load_business_tz(uow.session),
        )
        return {"data": rows, "meta": {"page": page, "limit": limit, "total": total}}


@router.get("/{despacho_id}")
async def get_despacho(despacho_id: UUID, current_user: DispatchReader) -> dict:
    async with AsyncUnitOfWork() as uow:
        row = await uow.despachos.get(despacho_id)
        if not row or (current_user.role != "ADMIN" and row.id_usuario != UUID(current_user.id)):
            raise not_found("Despacho")
        return {"data": await uow.despachos.detail(row)}
