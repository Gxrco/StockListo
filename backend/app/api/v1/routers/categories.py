from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import AfterValidator, Field
from sqlalchemy.exc import IntegrityError

from app.core.problems import conflict, not_found
from app.core.security import CurrentUser, get_current_user, require_role
from app.db.uow import AsyncUnitOfWork
from app.models.categoria import Categoria
from app.schemas.common import CamelModel

router = APIRouter()
AnyAuth = Annotated[CurrentUser, Depends(get_current_user)]
AdminOnly = Annotated[CurrentUser, Depends(require_role("ADMIN"))]


def _prefijo(value: str) -> str:
    value = " ".join(value.split()).upper()
    if not value:
        raise ValueError("El prefijo no puede estar vacío")
    if value[-1].isdigit():
        raise ValueError("El prefijo no puede terminar en número")
    return value


Prefijo = Annotated[str, Field(max_length=20), AfterValidator(_prefijo)]


async def _ensure_prefijo_free(
    uow: AsyncUnitOfWork, prefijo: str, own_id: uuid.UUID | None = None
) -> None:
    used_by = await uow.categorias.find_by_prefijo(prefijo)
    if used_by and used_by.id != own_id:
        raise conflict(f"El prefijo {prefijo} ya lo usa la categoría «{used_by.nombre}».")


class CategoriaCreate(CamelModel):
    nombre: str
    descripcion: str | None = None
    prefijo_codigo: Prefijo | None = None


class CategoriaUpdate(CamelModel):
    nombre: str | None = None
    descripcion: str | None = None
    # Only future codes change; existing products keep theirs.
    prefijo_codigo: Prefijo | None = None
    activo: bool | None = None


@router.get("")
async def list_categories(
    _: AnyAuth,
    search: str | None = None,
    limit: int | None = Query(default=None, ge=1, le=10000),
) -> dict:
    async with AsyncUnitOfWork() as uow:
        cats = await uow.categorias.list_active(search=search, limit=limit)
        return {
            "data": [
                {
                    "id": str(c.id),
                    "nombre": c.nombre,
                    "descripcion": c.descripcion,
                    "prefijoCodigo": c.prefijo_codigo,
                }
                for c in cats
            ]
        }


@router.post("", status_code=201)
async def create_category(body: CategoriaCreate, _: AdminOnly) -> dict:
    async with AsyncUnitOfWork() as uow:
        if await uow.categorias.find_by_nombre(body.nombre):
            raise conflict("Ya existe una categoría con ese nombre.")
        if body.prefijo_codigo:
            await _ensure_prefijo_free(uow, body.prefijo_codigo)
        cat = Categoria(
            nombre=body.nombre, descripcion=body.descripcion, prefijo_codigo=body.prefijo_codigo
        )
        try:
            await uow.categorias.add(cat)
            await uow.commit()
        except IntegrityError as exc:
            raise conflict("Ya existe una categoría con ese nombre.") from exc
        return {"data": {"id": str(cat.id), "nombre": cat.nombre}}


@router.patch("/{cat_id}")
async def update_category(cat_id: uuid.UUID, body: CategoriaUpdate, _: AdminOnly) -> dict:
    async with AsyncUnitOfWork() as uow:
        cat = await uow.categorias.find_by_id(cat_id)
        if not cat:
            raise not_found("Categoría")
        if body.nombre is not None:
            duplicate = await uow.categorias.find_by_nombre(body.nombre)
            if duplicate and duplicate.id != cat.id:
                raise conflict("Ya existe una categoría con ese nombre.")
            cat.nombre = body.nombre
        if body.descripcion is not None:
            cat.descripcion = body.descripcion
        if body.prefijo_codigo is not None:
            await _ensure_prefijo_free(uow, body.prefijo_codigo, cat.id)
            cat.prefijo_codigo = body.prefijo_codigo
        if body.activo is not None:
            cat.activo = body.activo
        try:
            await uow.commit()
        except IntegrityError as exc:
            raise conflict("Ya existe una categoría con ese nombre.") from exc
        return {"data": {"id": str(cat.id), "nombre": cat.nombre}}


@router.delete("/{cat_id}", status_code=204)
async def delete_category(cat_id: uuid.UUID, _: AdminOnly) -> None:
    async with AsyncUnitOfWork() as uow:
        cat = await uow.categorias.find_by_id(cat_id)
        if not cat:
            raise not_found("Categoría")
        cat.activo = False
        await uow.commit()
