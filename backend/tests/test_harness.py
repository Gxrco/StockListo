"""Regression tests for Redis isolation and real database transactions."""

import uuid
from collections.abc import Callable

import pytest
import redis.asyncio as aioredis
from conftest import _two_sessions
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.config import settings
from app.core.redis import get_redis
from app.db.uow import AsyncUnitOfWork
from app.models.categoria import Categoria
from app.models.producto import Producto
from app.services.dispatch_service import CART_KEY, DispatchService


async def test_redis_writes_are_isolated(redis_client: aioredis.Redis) -> None:
    assert get_redis() is redis_client
    assert redis_client.connection_pool.connection_kwargs["db"] == 15
    cart = await DispatchService(AsyncUnitOfWork()).create_cart(uuid.uuid4())
    key = CART_KEY.format(cart_id=cart["cartId"])
    assert await redis_client.exists(key)
    base = settings.REDIS_URL.rsplit("/", 1)[0]
    async with aioredis.from_url(f"{base}/0", decode_responses=True) as default_client:
        assert not await default_client.exists(key)


async def test_two_sessions_commit_visibility(
    two_sessions: tuple[Callable[[], AsyncUnitOfWork], Callable[[], AsyncUnitOfWork]],
) -> None:
    first, second = two_sessions
    async with first() as writer, second() as reader:
        writer_pid = await writer.session.scalar(select(func.pg_backend_pid()))
        reader_pid = await reader.session.scalar(select(func.pg_backend_pid()))
        assert writer_pid != reader_pid
        categoria = Categoria(nombre=f"harness-{uuid.uuid4().hex}")
        writer.session.add(categoria)
        await writer.session.flush()
        assert await reader.session.get(Categoria, categoria.id) is None
        await writer.commit()
        assert await reader.session.get(Categoria, categoria.id) is not None


@pytest.mark.parametrize("fail", [False, True])
async def test_two_sessions_cleanup(engine: AsyncEngine, fail: bool) -> None:
    ids = []
    product_ids = []
    try:
        async with _two_sessions(engine) as (first, second):
            for factory in (first, second):
                async with factory() as uow:
                    categoria = Categoria(nombre=f"harness-cleanup-{uuid.uuid4().hex}")
                    uow.session.add(categoria)
                    await uow.commit()
                    ids.append(categoria.id)
                    producto = Producto(
                        codigo=f"harness-{uuid.uuid4().hex}",
                        nombre="Harness product",
                        id_categoria=categoria.id,
                    )
                    uow.session.add(producto)
                    await uow.commit()
                    product_ids.append(producto.id)
            if fail:
                raise RuntimeError("test failure")
    except RuntimeError as exc:
        if not fail or str(exc) != "test failure":
            raise
    async with engine.connect() as connection:
        assert not (
            await connection.execute(select(Categoria.id).where(Categoria.id.in_(ids)))
        ).all()
        assert not (
            await connection.execute(select(Producto.id).where(Producto.id.in_(product_ids)))
        ).all()
