"""Calendar boundaries, DST and compatibility with timestamp filters."""

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from pydantic import TypeAdapter

from app.core.clock import (
    DateFilter,
    business_today,
    business_tz,
    date_range,
    day_bounds,
    export_timestamp,
)
from app.core.policy import SystemPolicy
from app.core.problems import Problem


def test_guatemala_day_includes_next_utc_day() -> None:
    tz = business_tz(SystemPolicy())
    start, end = day_bounds(date(2026, 12, 8), tz)
    late = datetime(2026, 12, 9, 5, 30, tzinfo=UTC)  # 23:30 Guatemala
    assert start == datetime(2026, 12, 8, 6, tzinfo=UTC)
    assert start <= late < end
    assert end == datetime(2026, 12, 9, 6, tzinfo=UTC)
    assert export_timestamp(late, tz) == "2026-12-08T23:30:00-06:00"


@pytest.mark.parametrize("day,hours", [(date(2026, 3, 8), 23), (date(2026, 11, 1), 25)])
def test_day_bounds_follow_dst(day: date, hours: int) -> None:
    start, end = day_bounds(day, ZoneInfo("America/New_York"))
    assert end - start == timedelta(hours=hours)


def test_business_today_uses_zone(monkeypatch) -> None:
    import app.core.clock as clock

    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 12, 9, 5, 30, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(clock, "datetime", FrozenDateTime)
    assert business_today(ZoneInfo("America/Guatemala")) == date(2026, 12, 8)
    assert business_today(ZoneInfo("UTC")) == date(2026, 12, 9)


@pytest.mark.parametrize("value", ["2026-12-08T00:00:00Z", "2026-12-08T23:30:00-06:00"])
def test_aware_filters_remain_instants_even_at_midnight(value: str) -> None:
    parsed = TypeAdapter(DateFilter).validate_python(value)
    expected = datetime.fromisoformat(value)
    assert isinstance(parsed, datetime)
    assert date_range(parsed, parsed, ZoneInfo("America/Guatemala")) == (expected, expected)


def test_plain_filter_is_inclusive_calendar_day() -> None:
    parsed = TypeAdapter(DateFilter).validate_python("2026-12-08")
    start, end = date_range(parsed, parsed, ZoneInfo("America/Guatemala"))
    assert start == datetime(2026, 12, 8, 6, tzinfo=UTC)
    assert end == datetime(2026, 12, 9, 5, 59, 59, 999999, tzinfo=UTC)
    with pytest.raises(Problem):
        date_range(date(2026, 12, 9), date(2026, 12, 8), ZoneInfo("UTC"))
