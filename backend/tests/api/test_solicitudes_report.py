"""HTTP export contract with in-process repositories; no DB/Redis/network required."""

import csv
import io
import uuid
from datetime import UTC, date, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient
from openpyxl import load_workbook

import app.core.clock as clock
from app.api.v1.routers import solicitudes
from app.core.security import CurrentUser, get_current_user
from app.main import app


# The shared suite starts external services automatically. This isolated HTTP test
# exercises the real router/guards but supplies every repository boundary in-process.
@pytest.fixture(scope="session", autouse=True)
def engine():
    yield None


@pytest.fixture(autouse=True)
def redis_client():
    yield None


@pytest.fixture
def report_session():
    return SimpleNamespace(scalar=AsyncMock(return_value="UTC"))


@pytest.fixture
def report_repo(monkeypatch, report_session):
    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz: ZoneInfo | None = None) -> datetime:
            return datetime(2026, 12, 13, 5, 30, 45, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(clock, "datetime", FrozenDateTime)
    supplier_id = uuid.uuid4()
    row = SimpleNamespace(
        id_proveedor=supplier_id,
        created_at=datetime(2026, 11, 14, 10, tzinfo=UTC),
        fecha_resolucion=None,
    )
    header = {
        "referencia": "SOL-33",
        "tipo": "INGRESO",
        "estado": "APROBADA",
        "solicitanteNombre": '=HYPERLINK("evil")',
        "proveedorId": str(supplier_id),
        "numeroFactura": 'F-33, "dos"\nsegunda línea',
        "totalUnidades": -2,
        "totalCosto": "9007199254740993.1234",
        "createdAt": "2026-11-14T10:00:00+00:00",
        "fechaResolucion": None,
        "resolutorNombre": "Admin",
        "motivoResolucion": "@SUM(1)",
        "versionActual": 2,
        "autoaprobada": True,
    }
    repo = SimpleNamespace(
        page=AsyncMock(return_value=([row], 1)), header=AsyncMock(return_value=header)
    )
    suppliers = SimpleNamespace(
        find_by_id=AsyncMock(return_value=SimpleNamespace(nombre="Proveedor Á"))
    )

    class FakeUow:
        async def __aenter__(self):
            return SimpleNamespace(solicitudes=repo, proveedores=suppliers, session=report_session)

        async def __aexit__(self, *args):
            pass

    monkeypatch.setattr(solicitudes, "AsyncUnitOfWork", FakeUow)
    return repo, row


@pytest.fixture
async def report_client():
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=str(uuid.uuid4()), role="ADMIN", email="admin@test.dev"
    )
    async with AsyncClient(transport=ASGITransport(app), base_url="http://test") as client:
        yield client
    app.dependency_overrides.pop(get_current_user, None)


async def test_csv_matches_filters_and_preserves_exact_money(report_client, report_repo):
    repo, _ = report_repo
    ids = {key: str(uuid.uuid4()) for key in ("solicitante", "proveedor", "producto")}
    response = await report_client.get(
        "/api/v1/solicitudes/export",
        params={
            "format": "csv",
            "numeroFactura": "F-33",
            "tipo": "INGRESO",
            "estado": "APROBADA",
            **ids,
            "desde": "2026-11-01",
            "hasta": "2026-11-14",
        },
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert response.headers["content-disposition"] == (
        'attachment; filename="stocklisto_solicitudes_2026-12-13_053045.csv"; '
        "filename*=UTF-8''stocklisto_solicitudes_2026-12-13_053045.csv"
    )
    rows = list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))
    assert len(rows) == 2
    assert rows[1] == [
        "SOL-33",
        "INGRESO",
        "APROBADA",
        '\'=HYPERLINK("evil")',
        "Proveedor Á",
        'F-33, "dos"\nsegunda línea',
        "-2",
        "9007199254740993.1234",
        "2026-11-14T10:00:00+00:00",
        "",
        "Admin",
        "'@SUM(1)",
        "2",
        "Sí",
    ]
    repo.page.assert_awaited_once_with(
        owner=None,
        numero_factura="F-33",
        tipo="INGRESO",
        estado="APROBADA",
        **{key: uuid.UUID(value) for key, value in ids.items()},
        desde=date(2026, 11, 1),
        hasta=date(2026, 11, 14),
        page=1,
        limit=200,
        tz=ZoneInfo("UTC"),
    )


async def test_csv_exports_beyond_first_page_and_empty_has_header(
    report_client, report_repo, report_session
):
    repo, row = report_repo
    repo.page.side_effect = [([row] * 200, 201), ([row], 201)]
    response = await report_client.get("/api/v1/solicitudes/export?format=csv")
    assert response.status_code == 200
    assert len(list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))) == 202
    assert [call.kwargs["page"] for call in repo.page.await_args_list] == [1, 2]
    report_session.scalar.assert_awaited_once()
    assert all(call.kwargs["tz"] == ZoneInfo("UTC") for call in repo.page.await_args_list)
    repo.page.side_effect = None
    repo.page.return_value = ([], 0)
    empty = await report_client.get("/api/v1/solicitudes/export")
    assert len(list(csv.reader(io.StringIO(empty.content.decode("utf-8-sig"))))) == 1


async def test_csv_uses_same_configured_zone_for_filters_and_timestamps(
    report_client, report_repo, report_session
):
    repo, row = report_repo
    report_session.scalar.return_value = "America/Guatemala"
    row.created_at = row.fecha_resolucion = datetime(2026, 12, 9, 5, 30, tzinfo=UTC)
    response = await report_client.get(
        "/api/v1/solicitudes/export?desde=2026-12-08&hasta=2026-12-08"
    )
    assert response.status_code == 200
    assert "stocklisto_solicitudes_2026-12-12_233045.csv" in response.headers["content-disposition"]
    rows = list(csv.DictReader(io.StringIO(response.content.decode("utf-8-sig"))))
    assert rows[0]["Creada"] == rows[0]["Resuelta"] == "2026-12-08T23:30:00-06:00"
    assert repo.page.await_args.kwargs["tz"] == ZoneInfo("America/Guatemala")
    report_session.scalar.assert_awaited_once()


@pytest.mark.parametrize("role", ["OPERATOR", "VIEWER"])
async def test_csv_is_admin_only(report_client, report_repo, role):
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=str(uuid.uuid4()), role=role, email="user@test.dev"
    )
    response = await report_client.get("/api/v1/solicitudes/export?format=csv")
    assert response.status_code == 403
    report_repo[0].page.assert_not_awaited()


async def test_csv_requires_authentication(report_client, report_repo):
    app.dependency_overrides.pop(get_current_user)
    response = await report_client.get("/api/v1/solicitudes/export?format=csv")
    assert response.status_code == 401
    report_repo[0].page.assert_not_awaited()


@pytest.mark.parametrize("role", ["ADMIN", "OPERATOR"])
async def test_existing_list_keeps_role_scope_and_envelope(report_client, report_repo, role):
    user_id = uuid.uuid4()
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=str(user_id), role=role, email="user@test.dev"
    )
    response = await report_client.get("/api/v1/solicitudes?tipo=INGRESO&page=2&limit=20")
    assert response.status_code == 200
    assert response.json() == {
        "data": [report_repo[0].header.return_value],
        "meta": {"page": 2, "limit": 20, "total": 1},
    }
    assert report_repo[0].page.await_args.kwargs["owner"] == (None if role == "ADMIN" else user_id)


@pytest.mark.parametrize(
    "query",
    [
        "desde=2026-11-14&hasta=2026-11-01",
        "format=pdf",
        "tipo=OTRO",
        "producto=invalid",
    ],
)
async def test_csv_rejects_invalid_filters_before_streaming(report_client, report_repo, query):
    response = await report_client.get(f"/api/v1/solicitudes/export?{query}")
    assert response.status_code == 422
    report_repo[0].page.assert_not_awaited()


async def test_xlsx_matches_csv_columns_every_row_and_exact_values(report_client, report_repo):
    repo, row = report_repo
    csv_response = await report_client.get("/api/v1/solicitudes/export?numeroFactura=F-33")
    csv_rows = list(csv.reader(io.StringIO(csv_response.content.decode("utf-8-sig"))))
    repo.page.reset_mock()
    repo.page.side_effect = [([row] * 200, 201), ([row], 201)]
    response = await report_client.get(
        "/api/v1/solicitudes/export?format=xlsx&numeroFactura=F-33"
    )
    assert response.status_code == 200
    assert response.headers["content-disposition"] == (
        'attachment; filename="stocklisto_solicitudes_2026-12-13_053045.xlsx"; '
        "filename*=UTF-8''stocklisto_solicitudes_2026-12-13_053045.xlsx"
    )
    assert response.headers["content-type"] == (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    workbook = load_workbook(io.BytesIO(response.content), read_only=True)
    rows = list(workbook.active.values)
    assert len(rows) == 202
    assert list(rows[0]) == csv_rows[0]
    assert [str(value) if value is not None else "" for value in rows[1]] == csv_rows[1]
    assert rows[-1][7] == "9007199254740993.1234"
    assert rows[-1][3].startswith("'=HYPERLINK")
    assert [call.kwargs["page"] for call in repo.page.await_args_list] == [1, 2]
    assert all(call.kwargs["numero_factura"] == "F-33" for call in repo.page.await_args_list)
    workbook.close()


async def test_list_passes_invoice_filter_to_shared_page_and_total(report_client, report_repo):
    response = await report_client.get("/api/v1/solicitudes?numeroFactura=F-33")
    assert response.status_code == 200
    assert response.json()["meta"]["total"] == 1
    assert report_repo[0].page.await_args.kwargs["numero_factura"] == "F-33"


async def test_invoice_predicate_is_literal_and_used_by_count_and_rows():
    from sqlalchemy.dialects import postgresql

    from app.repositories.solicitud_repo import SolicitudRepository

    session = SimpleNamespace(
        scalar=AsyncMock(return_value=0),
        scalars=AsyncMock(return_value=SimpleNamespace(all=lambda: [])),
    )
    rows, total = await SolicitudRepository(session).page(
        owner=None, tipo=None, estado=None, solicitante=None, proveedor=None,
        producto=None, desde=None, hasta=None, page=1, limit=20, numero_factura="F%_42",
    )
    assert rows == [] and total == 0
    for method in (session.scalar, session.scalars):
        statement = method.await_args.args[0].compile(dialect=postgresql.dialect())
        assert "solicitudes.numero_factura LIKE" in str(statement)
        assert "F/%/_42" in statement.params.values()
