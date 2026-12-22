from __future__ import annotations

import uuid
from collections.abc import Awaitable
from datetime import date
from typing import Annotated, Literal, cast

from fastapi import APIRouter, Depends, Query
from sqlalchemy.exc import IntegrityError

from app.core.clock import business_today, load_business_tz
from app.core.policy import load_policy
from app.core.problems import conflict, forbidden, not_found
from app.core.redis import get_redis
from app.core.security import CurrentUser, get_current_user, require_role
from app.db.uow import AsyncUnitOfWork
from app.models.lote import Lote
from app.models.producto import Producto
from app.repositories.producto_repo import next_code
from app.schemas.producto import LoteRead, LoteUpdate, ProductoCreate, ProductoRead, ProductoUpdate

router = APIRouter()
AnyAuth = Annotated[CurrentUser, Depends(get_current_user)]
AdminOrOp = Annotated[CurrentUser, Depends(require_role("ADMIN", "OPERATOR"))]


@router.get("")
async def list_products(
    _: AnyAuth,
    q: str | None = None,
    search: str | None = None,
    category: uuid.UUID | None = None,
    status: str | None = None,
    page: int = Query(default=1, ge=1),
    per_page: int = Query(default=50, ge=1, le=500, alias="perPage"),
    sort: Literal["nombre", "codigo", "stock", "costo"] = "nombre",
    order: Literal["asc", "desc"] = "asc",
) -> dict:
    async with AsyncUnitOfWork() as uow:
        skip = (page - 1) * per_page
        products, total = await uow.productos.list_paginated(
            q=search if search is not None else q,
            categoria_id=category,
            status=status,
            skip=skip,
            limit=per_page,
            sort=sort,
            descending=order == "desc",
        )
        pages = (total + per_page - 1) // per_page
        return {
            "data": [ProductoRead.model_validate(p).model_dump(by_alias=True) for p in products],
            "meta": {"total": total, "page": page, "perPage": per_page, "pages": pages},
        }


@router.post("", status_code=201)
async def create_product(body: ProductoCreate, _: AdminOrOp) -> dict:
    async with AsyncUnitOfWork() as uow:
        existing = await uow.productos.find_by_codigo(body.codigo)
        if existing:
            raise conflict(f"Ya existe un producto con código '{existing.codigo}'.")
        cat = await uow.categorias.find_by_id(body.id_categoria)
        if not cat:
            raise not_found("Categoría")
        product = Producto(**body.model_dump(by_alias=False))
        try:
            await uow.productos.add(product)
            await uow.commit()
        except IntegrityError as exc:
            # Someone else took the same suggested code first.
            raise conflict(f"Ya existe un producto con código '{body.codigo}'.") from exc
        return {"data": {"id": str(product.id), "codigo": product.codigo, "nombre": product.nombre}}


@router.get("/next-code")
async def suggest_code(
    _: AdminOrOp, category_id: Annotated[uuid.UUID, Query(alias="categoryId")]
) -> dict:
    """The code that follows in a category (null when suggestions are off), and the latest ones."""
    async with AsyncUnitOfWork() as uow:
        cat = await uow.categorias.find_by_id(category_id)
        if not cat:
            raise not_found("Categoría")
        prefijo = cat.prefijo_codigo
        latest = await uow.productos.latest_codes(prefijo) if prefijo else []
        suggest = bool(prefijo) and (await load_policy(uow)).sugerir_codigo
        return {
            "data": {
                "prefijo": prefijo,
                "siguiente": next_code(prefijo, [c for c, _ in latest])
                if prefijo and suggest
                else None,
                "ultimos": [{"codigo": c, "nombre": n} for c, n in latest],
            }
        }


@router.get("/check-code")
async def check_code(
    _: AdminOrOp, codigo: Annotated[str, Query(min_length=1, max_length=60)]
) -> dict:
    """The product already using a code, if any."""
    async with AsyncUnitOfWork() as uow:
        return {"data": {"producto": _match(await uow.productos.find_by_codigo(codigo))}}


@router.get("/similar")
async def similar_products(
    _: AdminOrOp, nombre: Annotated[str, Query(min_length=3, max_length=200)]
) -> dict:
    async with AsyncUnitOfWork() as uow:
        return {"data": [_match(p) for p in await uow.productos.find_similar(nombre.strip())]}


def _match(product: Producto | None) -> dict | None:
    if product is None:
        return None
    return {
        "id": str(product.id),
        "codigo": product.codigo,
        "nombre": product.nombre,
        "activo": product.activo,
    }


@router.get("/{product_id}")
async def get_product(product_id: uuid.UUID, _: AnyAuth) -> dict:
    async with AsyncUnitOfWork() as uow:
        p = await uow.productos.find_with_categoria(product_id)
        if not p:
            raise not_found("Producto")
        return {"data": ProductoRead.model_validate(p).model_dump(by_alias=True)}


@router.patch("/{product_id}")
async def update_product(product_id: uuid.UUID, body: ProductoUpdate, user: AdminOrOp) -> dict:
    async with AsyncUnitOfWork() as uow:
        p = await uow.productos.find_by_id(product_id)
        if not p:
            raise not_found("Producto")
        if body.activo is not None and user.role != "ADMIN":
            raise forbidden("Solo ADMIN puede cambiar el estado del producto.")
        if body.id_categoria is not None and not await uow.categorias.find_by_id(body.id_categoria):
            raise not_found("Categoría")
        for field, val in body.model_dump(exclude_none=True, by_alias=False).items():
            setattr(p, field, val)
        await uow.commit()
        return {"data": {"id": str(p.id), "nombre": p.nombre, "activo": p.activo}}


@router.delete("/{product_id}", status_code=204)
async def delete_product(
    product_id: uuid.UUID, _: Annotated[CurrentUser, Depends(require_role("ADMIN"))]
) -> None:
    async with AsyncUnitOfWork() as uow:
        p = await uow.productos.find_by_id(product_id)
        if not p:
            raise not_found("Producto")
        if p.stock_actual > 0:
            raise conflict("No se puede desactivar un producto con stock activo.")
        p.activo = False
        await uow.commit()


@router.get("/{product_id}/stock")
async def get_product_stock(product_id: uuid.UUID, _: AnyAuth) -> dict:
    async with AsyncUnitOfWork() as uow:
        p = await uow.productos.find_by_id(product_id)
        if not p:
            raise not_found("Producto")
        today = business_today(await load_business_tz(uow.session))
        lotes = await uow.lotes.list_active_for_product(product_id, today=today)
        return {
            "data": {
                "stockActual": p.stock_actual,
                "costoPromedio": str(p.costo_promedio_ponderado),
                "lotesActivos": len(lotes),
            }
        }


@router.get("/{product_id}/lots")
async def get_product_lots(
    product_id: uuid.UUID,
    _: AnyAuth,
    active_only: bool = Query(default=True, alias="activeOnly"),
    include: Literal["all"] | None = None,
) -> dict:
    async with AsyncUnitOfWork() as uow:
        p = await uow.productos.find_by_id(product_id)
        if not p:
            raise not_found("Producto")
        lotes = await uow.lotes.list_for_product(
            product_id, active_only=False if include == "all" else active_only
        )
        today = business_today(await load_business_tz(uow.session))
        return {"data": [_lot_response(lote, today) for lote in lotes]}


def _lot_response(lote: Lote, today: date) -> dict:
    estado: Literal["ACTIVO", "AGOTADO", "VENCIDO", "INACTIVO"] = (
        "INACTIVO"
        if not lote.activo
        else "AGOTADO"
        if lote.cantidad_actual == 0
        else "VENCIDO"
        if lote.fecha_vencimiento and lote.fecha_vencimiento < today
        else "ACTIVO"
    )
    return LoteRead(
        id=lote.id,
        cantidad_actual=lote.cantidad_actual,
        cantidad_inicial=lote.cantidad_inicial,
        unidades_por_caja=lote.unidades_por_caja,
        costo_unitario=lote.costo_unitario,
        fecha_vencimiento=lote.fecha_vencimiento,
        fecha_ingreso=lote.fecha_ingreso,
        numero_factura=lote.numero_factura,
        descripcion=lote.descripcion,
        activo=lote.activo,
        proveedor_nombre=lote.proveedor.nombre if lote.proveedor else None,
        estado_lote=estado,
    ).model_dump(by_alias=True, mode="json")


@router.patch("/{product_id}/lots/{lote_id}")
async def update_lot(
    product_id: uuid.UUID,
    lote_id: uuid.UUID,
    body: LoteUpdate,
    _: Annotated[CurrentUser, Depends(require_role("ADMIN"))],
) -> dict:
    async with AsyncUnitOfWork() as uow:
        lote = await uow.lotes.get_for_update(lote_id)
        if not lote or lote.id_producto != product_id:
            raise not_found("Lote")
        if body.activo is False:
            redis = get_redis()
            reservations = await cast(Awaitable[dict], redis.hgetall(f"reserva:lote:{lote_id}"))
            live_carts = 0
            for cart_id, units in reservations.items():
                if isinstance(cart_id, bytes):
                    cart_id = cart_id.decode()
                if int(units) > 0 and await redis.exists(f"cart:{cart_id}:meta"):
                    live_carts += 1
            if live_carts:
                raise conflict(f"El lote tiene reservas activas en {live_carts} carrito(s).")
        for field, value in body.model_dump(exclude_unset=True).items():
            setattr(lote, field, value)
        await uow.commit()
        # Load supplier through the repository, avoiding async lazy relationship access.
        lotes = await uow.lotes.list_for_product(product_id)
        today = business_today(await load_business_tz(uow.session))
        return {"data": _lot_response(next(item for item in lotes if item.id == lote_id), today)}
