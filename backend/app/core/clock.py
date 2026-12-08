"""Platform calendar dates and UTC boundaries, independent of the host time zone."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from typing import TYPE_CHECKING, Annotated
from zoneinfo import ZoneInfo

from pydantic import BeforeValidator

from app.core.problems import validation_error

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.core.policy import SystemPolicy

DEFAULT_TIME_ZONE = "America/Guatemala"


def business_tz(policy: SystemPolicy) -> ZoneInfo:
    return ZoneInfo(policy.zona_horaria)


def business_today(tz: ZoneInfo) -> date:
    return datetime.now(tz).date()


def day_bounds(d: date, tz: ZoneInfo) -> tuple[datetime, datetime]:
    # Construct both local midnights: DST days need not be 24 hours long.
    start = datetime.combine(d, time.min, tz)
    end = datetime.combine(d + timedelta(days=1), time.min, tz)
    return start.astimezone(UTC), end.astimezone(UTC)


async def load_business_tz(session: AsyncSession) -> ZoneInfo:
    # Repositories have a session, not a UoW. Read the singleton in their transaction.
    from sqlalchemy import select

    from app.models.configuracion_sistema import ConfiguracionSistema

    name = await session.scalar(select(ConfiguracionSistema.zona_horaria))
    return ZoneInfo(name or DEFAULT_TIME_ZONE)


def parse_date_filter(value: object) -> date | datetime:
    # A midnight timestamp must stay an instant; the date union alone coerces it.
    if isinstance(value, (date, datetime)):
        return value
    if isinstance(value, str):
        return date.fromisoformat(value) if len(value) == 10 else datetime.fromisoformat(value)
    raise ValueError("Fecha inválida.")


DateFilter = Annotated[date | datetime, BeforeValidator(parse_date_filter)]


def date_range(
    from_: date | datetime | None, to: date | datetime | None, tz: ZoneInfo
) -> tuple[datetime | None, datetime | None]:
    """Normalize inclusive filters for repositories whose timestamp predicate is <=."""
    def bound(value: date | datetime | None, end: bool) -> datetime | None:
        if isinstance(value, datetime):
            return value.replace(tzinfo=UTC) if value.tzinfo is None else value
        if value is None:
            return None
        start, stop = day_bounds(value, tz)
        return stop - timedelta(microseconds=1) if end else start

    start, end = bound(from_, False), bound(to, True)
    if start and end and start > end:
        raise validation_error("from debe ser anterior o igual a to.")
    return start, end


def export_timestamp(value: datetime, tz: ZoneInfo) -> str:
    aware = value.replace(tzinfo=UTC) if value.tzinfo is None else value
    return aware.astimezone(tz).isoformat()
