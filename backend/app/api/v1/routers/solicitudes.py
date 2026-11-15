"""Scoped, filterable access to authorization requests and their version history."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query

from app.core.problems import forbidden, not_found, validation_error
from app.core.security import CurrentUser, require_role
from app.db.uow import AsyncUnitOfWork

router = APIRouter()
RequestUser = Annotated[CurrentUser, Depends(require_role("ADMIN", "OPERATOR"))]


@router.get("")
async def list_requests(
    current_user: RequestUser,
    tipo: Literal["INGRESO", "DESPACHO", "AJUSTE", "DEVOLUCION"] | None = None,
    estado: Literal["PENDIENTE", "APROBADA", "RECHAZADA", "CANCELADA", "VENCIDA"] | None = None,
    solicitante: uuid.UUID | None = None,
    proveedor: uuid.UUID | None = None,
    producto: uuid.UUID | None = None,
    desde: date | None = None,
    hasta: date | None = None,
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict:
    if desde and hasta and desde > hasta:
        raise validation_error("desde debe ser anterior o igual a hasta.")
    async with AsyncUnitOfWork() as uow:
        rows, total = await uow.solicitudes.page(
            owner=uuid.UUID(current_user.id) if current_user.role != "ADMIN" else None,
            tipo=tipo,
            estado=estado,
            solicitante=solicitante,
            proveedor=proveedor,
            producto=producto,
            desde=desde,
            hasta=hasta,
            page=page,
            limit=limit,
        )
        return {
            "data": [await uow.solicitudes.header(row) for row in rows],
            "meta": {"page": page, "limit": limit, "total": total},
        }


@router.get("/{solicitud_id}")
async def request_detail(solicitud_id: uuid.UUID, current_user: RequestUser) -> dict:
    async with AsyncUnitOfWork() as uow:
        request = await uow.solicitudes.get(solicitud_id)
        if not request:
            raise not_found("Solicitud")
        if current_user.role != "ADMIN" and str(request.id_usuario_solicitante) != current_user.id:
            raise forbidden("Solo el solicitante o un administrador puede ver esta solicitud.")
        return {"data": await uow.solicitudes.detail(request)}
