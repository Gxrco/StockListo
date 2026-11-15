"""Shared fixtures against an isolated <db>_test database.

One Postgres connection per test, rolled back at teardown.

Every test runs inside a single outer transaction on one `AsyncConnection`. The
session factory used by `AsyncUnitOfWork` (both the `uow` fixture and every request
made through `client`, since routers construct `AsyncUnitOfWork()` themselves) is
monkeypatched to bind to that connection with `join_transaction_mode="create_savepoint"`,
so a service's `uow.commit()` only releases a SAVEPOINT — the outer transaction, and
everything written in it, is rolled back when the test ends. The `two_sessions` fixture
is the exception: it uses real commits and deletes its ORM rows during teardown.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from unittest.mock import patch

import asyncpg
import pytest
import pytest_asyncio
import redis.asyncio as aioredis
from alembic.config import Config
from httpx import ASGITransport, AsyncClient
from sqlalchemy import Table, event, inspect, select, text, update
from sqlalchemy.engine import URL, make_url
from sqlalchemy.ext.asyncio import (
    AsyncConnection,
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import Session

import app.core.redis as redis_module
import app.db.session as session_module
import app.db.uow as uow_module
import app.services.dispatch_service as dispatch_service_module
from alembic import command
from app.core.config import settings
from app.core.rate_limit import limiter
from app.core.security import CurrentUser, get_current_user, hash_password
from app.db.uow import AsyncUnitOfWork
from app.main import app
from app.models.alerta_sistema import AlertaSistema
from app.models.base import Base
from app.models.usuario import Usuario


@pytest.fixture(scope="session")
def test_database_url() -> URL:
    override = os.environ.get("TEST_DATABASE_URL")
    url = make_url(override if override is not None else settings.DATABASE_URL)
    if override is None and not (url.database or "").endswith("_test"):
        url = url.set(database=f"{url.database}_test")
    return url


@pytest_asyncio.fixture(scope="session")
async def test_database(test_database_url: URL) -> URL:
    maintenance_url = test_database_url.set(drivername="postgresql", database="postgres")
    connection = await asyncpg.connect(maintenance_url.render_as_string(hide_password=False))
    try:
        database = test_database_url.database
        assert database
        if not await connection.fetchval("SELECT 1 FROM pg_database WHERE datname = $1", database):
            quoted_name = '"' + database.replace('"', '""') + '"'
            # Another pytest process may create it after our existence check.
            with suppress(asyncpg.DuplicateDatabaseError):
                await connection.execute(f"CREATE DATABASE {quoted_name}")
    finally:
        await connection.close()

    def migrate() -> None:
        backend = Path(__file__).resolve().parents[1]
        cfg = Config(str(backend / "alembic.ini"))
        cfg.set_main_option("script_location", str(backend / "alembic"))
        cfg.attributes["database_url"] = test_database_url.render_as_string(hide_password=False)
        command.upgrade(cfg, "head")

    await asyncio.to_thread(migrate)
    return test_database_url


@pytest_asyncio.fixture(scope="session", autouse=True)
async def engine(test_database: URL) -> AsyncIterator[AsyncEngine]:
    eng = create_async_engine(test_database, pool_pre_ping=True)
    factory = async_sessionmaker(eng, expire_on_commit=False)
    with (
        patch.object(session_module, "engine", eng),
        patch.object(session_module, "async_session_factory", factory),
        patch.object(uow_module, "async_session_factory", factory),
    ):
        try:
            yield eng
        finally:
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


@pytest.fixture(autouse=True)
def reset_rate_limits() -> Iterator[None]:
    """Fresh rate-limit counters per test.

    The limiter stays enforced (its own tests rely on that), but its counters are
    in-process: without a reset, a suite that sends more than 300 requests within a
    minute starts receiving 429s in whichever tests happen to run last.
    """
    limiter.reset()
    yield
    limiter.reset()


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
            for connection in (first, second):
                await connection.execute(text("SET lock_timeout = '5s'"))
                await connection.execute(text("SET statement_timeout = '15s'"))
                await connection.commit()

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

                async def release_connections() -> None:
                    async def close_session(session: AsyncSession) -> None:
                        try:
                            await asyncio.wait_for(session.close(), timeout=5)
                        except Exception:
                            await session.invalidate()

                    try:
                        await asyncio.gather(
                            *(close_session(session) for session in sessions),
                            return_exceptions=True,
                        )
                    finally:

                        async def close_connection(connection: AsyncConnection) -> None:
                            try:
                                await asyncio.wait_for(connection.rollback(), timeout=5)
                            except Exception:
                                await connection.invalidate()
                            finally:
                                await connection.close()

                        results = await asyncio.gather(
                            close_connection(first),
                            close_connection(second),
                            return_exceptions=True,
                        )
                        for result in results:
                            if isinstance(result, BaseException):
                                raise result

                release = asyncio.create_task(release_connections())
                try:
                    await asyncio.shield(release)
                except asyncio.CancelledError:
                    await release
                    raise
    finally:
        event.remove(TrackedSession, "after_flush", track_inserts)
        async with engine.begin() as connection:
            await connection.execute(text("SET LOCAL lock_timeout = '5s'"))
            await connection.execute(text("SET LOCAL statement_timeout = '15s'"))

            request_ids = created.get("solicitudes", set())
            if request_ids:
                await connection.execute(
                    update(AlertaSistema)
                    .where(AlertaSistema.id_solicitud.in_(request_ids))
                    .values(id_solicitud=None)
                )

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
    bulk/Core inserts, before their parents, all in one transaction. Existing test
    rows unrelated to the tracked inserts are preserved. Use ORM inserts for root
    rows, and do not modify pre-existing rows: their changes cannot be undone.
    Close each UoW before reusing its factory; use the other factory concurrently.
    """
    async with _two_sessions(engine) as factories:
        yield factories
