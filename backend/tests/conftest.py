"""Shared fixtures: one Postgres connection per test, rolled back at teardown.

Every test runs inside a single outer transaction on one `AsyncConnection`. The
session factory used by `AsyncUnitOfWork` (both the `uow` fixture and every request
made through `client`, since routers construct `AsyncUnitOfWork()` themselves) is
monkeypatched to bind to that connection with `join_transaction_mode="create_savepoint"`,
so a service's `uow.commit()` only releases a SAVEPOINT — the outer transaction, and
everything written in it, is rolled back when the test ends. Nothing here ever commits
to the real database.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Callable

import pytest
import pytest_asyncio
import redis.asyncio as aioredis
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import (
    AsyncConnection,
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

import app.db.uow as uow_module
import app.services.dispatch_service as dispatch_service_module
from app.core.config import settings
from app.core.security import CurrentUser, get_current_user, hash_password
from app.db.uow import AsyncUnitOfWork
from app.main import app
from app.models.usuario import Usuario


@pytest_asyncio.fixture(scope="session")
async def engine() -> AsyncIterator[AsyncEngine]:
    eng = create_async_engine(settings.DATABASE_URL, pool_pre_ping=True)
    yield eng
    await eng.dispose()


@pytest_asyncio.fixture
async def db_connection(engine: AsyncEngine) -> AsyncIterator[AsyncConnection]:
    async with engine.connect() as conn:
        await conn.begin()
        yield conn
        await conn.rollback()


@pytest_asyncio.fixture
async def session_factory(
    db_connection: AsyncConnection, monkeypatch: pytest.MonkeyPatch
) -> async_sessionmaker[AsyncSession]:
    factory = async_sessionmaker(
        bind=db_connection,
        expire_on_commit=False,
        join_transaction_mode="create_savepoint",
    )
    monkeypatch.setattr(uow_module, "async_session_factory", factory)
    return factory


@pytest_asyncio.fixture
async def uow(
    session_factory: async_sessionmaker[AsyncSession],
) -> AsyncIterator[AsyncUnitOfWork]:
    async with AsyncUnitOfWork() as u:
        yield u


@pytest_asyncio.fixture
async def client(
    session_factory: async_sessionmaker[AsyncSession],
) -> AsyncIterator[AsyncClient]:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.pop(get_current_user, None)


@pytest.fixture
def as_user() -> Callable[[Usuario], None]:
    """Overrides `get_current_user` app-wide so `client` acts as the given user."""

    def _set(user: Usuario) -> None:
        app.dependency_overrides[get_current_user] = lambda: CurrentUser(
            id=str(user.id), role=user.rol, email=user.email
        )

    return _set


def _new_user(role: str) -> Usuario:
    suffix = uuid.uuid4().hex[:8]
    return Usuario(
        nombre=f"{role.title()} Test",
        email=f"{role.lower()}_{suffix}@test.dev",
        hashed_password=hash_password("Test1234!"),
        rol=role,
        activo=True,
    )


@pytest_asyncio.fixture
async def admin_user(uow: AsyncUnitOfWork) -> Usuario:
    user = await uow.usuarios.add(_new_user("ADMIN"))
    await uow.commit()
    return user


@pytest_asyncio.fixture
async def operator_user(uow: AsyncUnitOfWork) -> Usuario:
    user = await uow.usuarios.add(_new_user("OPERATOR"))
    await uow.commit()
    return user


@pytest_asyncio.fixture
async def viewer_user(uow: AsyncUnitOfWork) -> Usuario:
    user = await uow.usuarios.add(_new_user("VIEWER"))
    await uow.commit()
    return user


@pytest_asyncio.fixture
async def redis_client(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[aioredis.Redis]:
    """A Redis client on a non-default db index, flushed before and after the test.

    Also monkeypatches the module-level client `DispatchService` uses, so any test
    exercising carts/locks (T-04, T-07) gets this isolated db for free.
    """
    base = settings.REDIS_URL.rsplit("/", 1)[0]
    test_client = aioredis.from_url(f"{base}/15", decode_responses=True)
    await test_client.flushdb()
    monkeypatch.setattr(dispatch_service_module, "_redis", test_client)
    yield test_client
    await test_client.flushdb()
    await test_client.aclose()
