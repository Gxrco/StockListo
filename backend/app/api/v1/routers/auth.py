"""Auth endpoints: login, refresh, logout, me."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request

from app.core.policy import load_policy
from app.core.rate_limit import limiter
from app.core.security import CurrentUser, get_current_user
from app.db.uow import AsyncUnitOfWork
from app.schemas.auth import LoginRequest, LogoutRequest, RefreshRequest, UserRead
from app.services.auth_service import AuthService

router = APIRouter()


@router.post("/login", response_model=dict)
@limiter.limit("10/minute")
async def login(request: Request, body: LoginRequest) -> dict:
    async with AsyncUnitOfWork() as uow:
        return await AuthService(uow).login(body.email, body.password)


@router.post("/refresh", response_model=dict)
async def refresh(body: RefreshRequest) -> dict:
    async with AsyncUnitOfWork() as uow:
        return await AuthService(uow).refresh(body.refreshToken)


@router.post("/logout", status_code=204)
async def logout(body: LogoutRequest) -> None:
    async with AsyncUnitOfWork() as uow:
        await AuthService(uow).logout(body.refreshToken)


class SessionUserRead(UserRead):
    zonaHoraria: str


@router.get("/me", response_model=SessionUserRead)
async def me(current_user: Annotated[CurrentUser, Depends(get_current_user)]) -> dict:
    import uuid as _uuid

    async with AsyncUnitOfWork() as uow:
        user = await uow.usuarios.find_by_id(_uuid.UUID(current_user.id))
        if not user:
            from app.core.problems import not_found

            raise not_found("Usuario")
        policy = await load_policy(uow)
        return {
            "id": str(user.id), "email": user.email, "rol": user.rol, "nombre": user.nombre,
            "zonaHoraria": policy.zona_horaria,
        }
