"""Repository calendar inputs must not trigger hidden configuration queries."""

import uuid
from datetime import UTC, date, datetime
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, MagicMock
from zoneinfo import ZoneInfo

from app.repositories.despacho_repo import DespachoRepository
from app.repositories.lote_repo import LoteRepository
from app.repositories.solicitud_repo import SolicitudRepository


class BusinessCalendarRepositoryTests(IsolatedAsyncioTestCase):
    async def test_fefo_uses_supplied_date_without_reading_configuration(self):
        result = MagicMock()
        result.scalars.return_value.all.return_value = []
        session = SimpleNamespace(execute=AsyncMock(return_value=result), scalar=AsyncMock())
        today = date(2040, 12, 31)
        await LoteRepository(session).list_active_for_product(uuid.uuid4(), today=today)
        session.scalar.assert_not_awaited()
        session.execute.assert_awaited_once()
        params = session.execute.await_args.args[0].compile().params
        self.assertIn(today, params.values())

    async def test_list_filters_use_supplied_zone_with_only_count_and_page_queries(self):
        for repository in (DespachoRepository, SolicitudRepository):
            with self.subTest(repository=repository.__name__):
                rows = MagicMock()
                rows.all.return_value = []
                session = SimpleNamespace(
                    scalar=AsyncMock(return_value=0), scalars=AsyncMock(return_value=rows)
                )
                filters = dict(
                    owner=None,
                    estado=None,
                    desde=date(2026, 3, 8),
                    hasta=date(2026, 3, 8),
                    page=1,
                    limit=20,
                    tz=ZoneInfo("America/New_York"),
                )
                if repository is SolicitudRepository:
                    filters.update(tipo=None, solicitante=None, proveedor=None, producto=None)
                await repository(session).page(**filters)
                session.scalar.assert_awaited_once()
                session.scalars.assert_awaited_once()
                for query in (session.scalar, session.scalars):
                    statement = query.await_args.args[0]
                    self.assertNotIn("configuracion_sistema", str(statement))
                    values = statement.compile().params.values()
                    # The requested spring-forward day is 23 hours long in UTC.
                    self.assertIn(datetime(2026, 3, 8, 5, tzinfo=UTC), values)
                    self.assertIn(datetime(2026, 3, 9, 4, tzinfo=UTC), values)
