"""Shared fixtures: one Postgres connection per test, rolled back at teardown.

Every test runs inside a single outer transaction on one `AsyncConnection`. The
session factory used by `AsyncUnitOfWork` (both the `uow` fixture and every request
made through `client`, since routers construct `AsyncUnitOfWork()` themselves) is
monkeypatched to bind to that connection with `join_transaction_mode="create_savepoint"`,
so a service's `uow.commit()` only releases a SAVEPOINT — the outer transaction, and
everything written in it, is rolled back when the test ends. The `two_sessions` fixture
is the exception: it uses real commits and deletes its ORM rows during teardown.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from unittest.mock import patch

import pytest
import pytest_asyncio
import redis.asyncio as aioredis
from httpx import ASGITransport, AsyncClient
from sqlalchemy import Table, event, inspect, select
from sqlalchemy.ext.asyncio import (
    AsyncConnection,
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import Session

import app.core.redis as redis_module
import app.db.uow as uow_module
import app.services.dispatch_service as dispatch_service_module
from app.core.config import settings
from app.core.security import CurrentUser, get_current_user, hash_password
from app.db.uow import AsyncUnitOfWork
from app.main import app
from app.models.base import Base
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


@pytest_asyncio.fixture(autouse=True)
async def redis_client(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[aioredis.Redis]:
    """A Redis client on a non-default db index, flushed before and after the test.

    Both the shared client and the legacy dispatch client use this isolated db
    automatically, including requests made through `client`.
    """
    base = settings.REDIS_URL.rsplit("/", 1)[0]
    test_client = aioredis.from_url(f"{base}/15", decode_responses=True)
    monkeypatch.setattr(redis_module, "_redis", test_client)
    monkeypatch.setattr(dispatch_service_module, "_redis", test_client)
    try:
        await test_client.flushdb()
        yield test_client
    finally:
        try:
            await test_client.flushdb()
        finally:
            await test_client.aclose()


@asynccontextmanager
async def _two_sessions(
    engine: AsyncEngine,
) -> AsyncIterator[tuple[Callable[[], AsyncUnitOfWork], Callable[[], AsyncUnitOfWork]]]:
    created: dict[str, set] = {}
    sessions: list[AsyncSession] = []

    class TrackedSession(Session):
        pass

    def track_inserts(session: Session, flush_context: object) -> None:
        for obj in session.new:
            table = inspect(obj).mapper.local_table
            created.setdefault(table.name, set()).add(obj.id)

    event.listen(TrackedSession, "after_flush", track_inserts)
    try:
        async with engine.connect() as first, engine.connect() as second:

            def factory(connection: AsyncConnection) -> Callable[[], AsyncUnitOfWork]:
                session_maker = async_sessionmaker(
                    bind=connection,
                    expire_on_commit=False,
                    sync_session_class=TrackedSession,
                )

                class BoundUnitOfWork(AsyncUnitOfWork):
                    async def __aenter__(self) -> BoundUnitOfWork:
                        # UoW setup does not suspend or perform database IO.
                        with patch.object(uow_module, "async_session_factory", session_maker):
                            await super().__aenter__()
                        sessions.append(self.session)
                        return self

                return BoundUnitOfWork

            try:
                yield factory(first), factory(second)
            finally:
                for session in sessions:
                    await session.close()
                await first.rollback()
                await second.rollback()
    finally:
        event.remove(TrackedSession, "after_flush", track_inserts)
        async with engine.begin() as connection:

            async def delete_with_children(table: Table, ids: set) -> None:
                for child in Base.metadata.tables.values():
                    for fk in child.foreign_keys:
                        if fk.column.table is table:
                            child_ids = set(
                                (
                                    await connection.scalars(
                                        select(child.c.id).where(fk.parent.in_(ids))
                                    )
                                ).all()
                            )
                            if child_ids:
                                await delete_with_children(child, child_ids)
                await connection.execute(table.delete().where(table.c.id.in_(ids)))

            for table in reversed(Base.metadata.sorted_tables):
                ids = created.get(table.name)
                if ids:
                    await delete_with_children(table, ids)


@pytest_asyncio.fixture
async def two_sessions(
    engine: AsyncEngine,
) -> AsyncIterator[tuple[Callable[[], AsyncUnitOfWork], Callable[[], AsyncUnitOfWork]]]:
    """Two UoW factories on separate connections, with real commits.

    This breaks the default "nothing persists" rollback rule. Teardown tracks ORM
    inserts at flush and recursively deletes rows referencing those IDs, including
    bulk/Core inserts, before their parents, all in one transaction. Existing dev
    rows unrelated to the tracked inserts are preserved. Use ORM inserts for root
    rows, and do not modify pre-existing rows: their changes cannot be undone.
    Close each UoW before reusing its factory; use the other factory concurrently.
    """
    async with _two_sessions(engine) as factories:
        yield factories
