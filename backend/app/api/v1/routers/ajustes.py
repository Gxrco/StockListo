import uuid
from typing import Annotated

from fastapi import APIRouter, Depends

from app.core.security import CurrentUser, require_role
from app.db.uow import AsyncUnitOfWork
from app.schemas.ajuste import AjusteCreate, DevolucionCreate
from app.services.adjustment_service import AdjustmentService

router = APIRouter()
Writer = Annotated[CurrentUser, Depends(require_role("ADMIN", "OPERATOR"))]


@router.post("/ajustes", status_code=201)
async def ajuste(body: AjusteCreate, user: Writer) -> dict:
    async with AsyncUnitOfWork() as uow:
        return {"data": await AdjustmentService(uow).register(body, uuid.UUID(user.id), user.role)}


@router.post("/devoluciones", status_code=201)
async def devolucion(body: DevolucionCreate, user: Writer) -> dict:
    async with AsyncUnitOfWork() as uow:
        return {"data": await AdjustmentService(uow).register(body, uuid.UUID(user.id), user.role)}
