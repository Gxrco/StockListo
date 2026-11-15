from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import Field

from app.core.security import CurrentUser, require_role
from app.db.uow import AsyncUnitOfWork
from app.schemas.common import CamelModel
from app.services.dispatch_service import DispatchService

router = APIRouter()
OperatorOrAdmin = Annotated[CurrentUser, Depends(require_role("ADMIN", "OPERATOR"))]


class LotPick(CamelModel):
    lote_id: uuid.UUID
    cantidad: int = Field(ge=1, strict=True)


class AddItemRequest(CamelModel):
    product_id: uuid.UUID
    cantidad: int = Field(ge=1)
    unit: Literal["unidad", "caja"] = "unidad"
    lotes: list[LotPick] | None = Field(default=None, min_length=1)
    permitir_vencido: bool = False


class CheckoutRequest(CamelModel):
    destino: str = Field(default="", max_length=160)
    observaciones: str | None = Field(default=None, max_length=500)


@router.post("", status_code=201)
async def create_cart(current_user: OperatorOrAdmin) -> dict:
    import uuid as _uuid

    async with AsyncUnitOfWork() as uow:
        return {"data": await DispatchService(uow).create_cart(_uuid.UUID(current_user.id))}


@router.get("/{cart_id}")
async def get_cart(cart_id: str, current_user: OperatorOrAdmin) -> dict:
    async with AsyncUnitOfWork() as uow:
        return {
            "data": await DispatchService(uow).get_cart(
                cart_id, uuid.UUID(current_user.id), current_user.role
            )
        }


@router.delete("/{cart_id}", status_code=204)
async def delete_cart(cart_id: str, current_user: OperatorOrAdmin) -> None:
    async with AsyncUnitOfWork() as uow:
        await DispatchService(uow).delete_cart(
            cart_id, uuid.UUID(current_user.id), current_user.role
        )


@router.post("/{cart_id}/items", status_code=201)
async def add_item(cart_id: str, body: AddItemRequest, current_user: OperatorOrAdmin) -> dict:
    import uuid as _uuid

    async with AsyncUnitOfWork() as uow:
        result = await DispatchService(uow).add_item(
            cart_id=cart_id,
            producto_id=body.product_id,
            cantidad=body.cantidad,
            unit=body.unit,
            usuario_id=_uuid.UUID(current_user.id),
            usuario_role=current_user.role,
            lotes=[{"loteId": str(p.lote_id), "cantidad": p.cantidad} for p in body.lotes]
            if body.lotes is not None
            else None,
            permitir_vencido=body.permitir_vencido,
        )
        return {"data": result}


@router.delete("/{cart_id}/items/{line_id}", status_code=204)
async def remove_item(cart_id: str, line_id: str, current_user: OperatorOrAdmin) -> None:
    async with AsyncUnitOfWork() as uow:
        await DispatchService(uow).remove_item(
            cart_id, line_id, uuid.UUID(current_user.id), current_user.role
        )


@router.post("/{cart_id}/checkout")
async def checkout(
    cart_id: str, current_user: OperatorOrAdmin, body: CheckoutRequest | None = None
) -> dict:
    import uuid as _uuid

    async with AsyncUnitOfWork() as uow:
        result = await DispatchService(uow).checkout(
            cart_id,
            _uuid.UUID(current_user.id),
            current_user.role,
            destino=body.destino if body else "",
            observaciones=body.observaciones if body else None,
        )
        return {"data": result}
