from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy.exc import IntegrityError

from app.core.problems import conflict, not_found
from app.core.security import CurrentUser, hash_password, require_role
from app.db.uow import AsyncUnitOfWork
from app.models.usuario import Usuario

router = APIRouter()
AdminOnly = Annotated[CurrentUser, Depends(require_role("ADMIN"))]


class UserCreate(BaseModel):
    nombre: str
    email: EmailStr
    password: str = Field(min_length=10)
    rol: Literal["ADMIN", "OPERATOR", "VIEWER"] = "OPERATOR"

    @field_validator("password")
    @classmethod
    def password_cannot_be_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("La contraseña no puede estar vacía.")
        return value


class UserUpdate(BaseModel):
    nombre: str | None = None
    rol: Literal["ADMIN", "OPERATOR", "VIEWER"] | None = None
    activo: bool | None = None
    password: str | None = Field(default=None, min_length=10)

    @field_validator("password")
    @classmethod
    def password_cannot_be_blank(cls, value: str | None) -> str:
        if value is None or not value.strip():
            raise ValueError("La contraseña no puede estar vacía.")
        return value

    @field_validator("rol")
    @classmethod
    def role_cannot_be_null(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("El rol debe ser ADMIN, OPERATOR o VIEWER.")
        return value


@router.get("")
async def list_users(
    _: AdminOnly,
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=50, ge=1, le=200),
    search: str | None = None,
    rol: Literal["ADMIN", "OPERATOR", "VIEWER"] | None = None,
    activo: bool | None = None,
) -> dict:
    async with AsyncUnitOfWork() as uow:
        users, total = await uow.usuarios.page(page, limit, search, rol, activo)
        return {
            "data": [
                {
                    "id": str(u.id),
                    "nombre": u.nombre,
                    "email": u.email,
                    "rol": u.rol,
                    "activo": u.activo,
                }
                for u in users
            ],
            "meta": {"total": total, "page": page, "limit": limit},
        }


@router.post("", status_code=201)
async def create_user(body: UserCreate, _: AdminOnly) -> dict:
    async with AsyncUnitOfWork() as uow:
        if await uow.usuarios.find_by_email(str(body.email)):
            raise conflict("Ya existe un usuario con ese email.")

        user = Usuario(
            nombre=body.nombre,
            email=body.email,
            hashed_password=hash_password(body.password),
            rol=body.rol,
        )
        try:
            await uow.usuarios.add(user)
            await uow.commit()
        except IntegrityError as exc:
            raise conflict("Ya existe un usuario con ese email.") from exc
        return {"data": {"id": str(user.id), "email": user.email, "rol": user.rol}}


@router.patch("/{user_id}")
async def update_user(user_id: uuid.UUID, body: UserUpdate, current: AdminOnly) -> dict:
    async with AsyncUnitOfWork() as uow:
        user = await uow.usuarios.find_by_id(user_id)
        if not user:
            raise not_found("Usuario")
        await _protect_admin(uow, user, current, body)
        if body.nombre is not None:
            user.nombre = body.nombre
        if body.rol is not None:
            user.rol = body.rol
        if body.activo is not None:
            user.activo = body.activo
        if body.password is not None:
            user.hashed_password = hash_password(body.password)
            await uow.refresh_tokens.revoke_all_for_user(user.id)
        await uow.commit()
        return {"data": {"id": str(user.id), "email": user.email, "activo": user.activo}}


@router.delete("/{user_id}", status_code=204)
async def delete_user(user_id: uuid.UUID, current: AdminOnly) -> None:
    async with AsyncUnitOfWork() as uow:
        user = await uow.usuarios.find_by_id(user_id)
        if not user:
            raise not_found("Usuario")
        await _protect_admin(uow, user, current, UserUpdate(activo=False))
        user.activo = False
        await uow.commit()


async def _protect_admin(
    uow: AsyncUnitOfWork, user: Usuario, current: CurrentUser, body: UserUpdate
) -> None:
    removing = body.activo is False or (body.rol is not None and body.rol != "ADMIN")
    if not removing:
        return
    if str(user.id) == current.id:
        raise conflict("No puedes desactivarte ni cambiar tu propio rol de administrador.")

    # Lock the active admins in a stable order before checking their current state.
    # Repository queries stay in the repository; refresh supplies row locking without
    # introducing router SQL. There is deliberately no 50-user list-page cap here.
    admins = [
        candidate
        for candidate in await uow.usuarios.list_all(limit=2**31 - 1)
        if candidate.activo and candidate.rol == "ADMIN"
    ]
    for admin in sorted(admins, key=lambda candidate: candidate.id):
        await uow.session.refresh(admin, with_for_update=True)
    await uow.session.refresh(user, with_for_update=True)
    if (
        user.activo
        and user.rol == "ADMIN"
        and not any(
            admin.id != user.id and admin.activo and admin.rol == "ADMIN" for admin in admins
        )
    ):
        raise conflict("No se puede desactivar ni cambiar el rol del último administrador activo.")
