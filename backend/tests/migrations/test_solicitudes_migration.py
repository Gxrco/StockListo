"""Real legacy rows, every state, and replay fidelity after 0010 conversion."""

import copy
import importlib.util
import json
import uuid
from collections import Counter
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

import pytest
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from app.models import Base
from app.models.alerta_sistema import AlertaSistema
from app.models.categoria import Categoria
from app.models.despacho import Despacho, DespachoLinea
from app.models.lote import Lote
from app.models.producto import Producto
from app.models.proveedor import Proveedor
from app.models.solicitud import Solicitud, SolicitudLinea, SolicitudVersion
from app.repositories.solicitud_repo import replay

spec = importlib.util.spec_from_file_location(
    "migration_0010", Path(__file__).resolve().parents[2] / "alembic/versions/0010_solicitudes.py"
)
assert spec and spec.loader
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)


def legacy_payloads(user, product, lots, supplier, note, note_line):
    ingress = {
        "tipo": "INGRESO",
        "usuarioId": str(user),
        "productoId": str(product),
        "productoNombre": "Legado",
        "proveedorId": str(supplier),
        "cantidadCajas": 3,
        "unidadesPorCaja": 2,
        "costoTotal": "7.50",
        "costoUnitario": None,
        "fechaVencimiento": None,
        "numeroFactura": "F-LEGADO",
        "descripcion": "Ingreso antiguo",
    }
    batch = {
        "version": 2,
        "tipo": "INGRESO_LOTE",
        "usuarioId": str(user),
        "header": {"proveedorId": str(supplier), "numeroFactura": "F-LOTE", "fecha": "2026-01-01"},
        "lineas": [
            {
                k: v
                for k, v in ingress.items()
                if k
                in (
                    "productoId",
                    "cantidadCajas",
                    "unidadesPorCaja",
                    "costoTotal",
                    "fechaVencimiento",
                    "descripcion",
                )
            },
            {
                "productoId": str(product),
                "cantidadCajas": 2,
                "unidadesPorCaja": 5,
                "costoUnitario": "0.1250",
            },
        ],
    }
    dispatch = {
        "tipo": "DESPACHO",
        "usuarioId": str(user),
        "cartId": str(uuid.uuid4()),
        "productoNombre": "Legado",
        "totalUnidades": 8,
        "totalCosto": "10.0000",
        "items": [
            {
                "lineId": "uno",
                "productoId": str(product),
                "productoNombre": "Legado",
                "cantidad": 6,
                "unit": "caja",
                "expiresAt": 1794650000.125,
                "lotes": [
                    {"loteId": str(lots[0]), "cantidad": 2, "costoUnitario": "1.2500"},
                    {"loteId": str(lots[1]), "cantidad": 4, "costoUnitario": "1.2500"},
                ],
            },
            {
                "lineId": "dos",
                "productoId": str(product),
                "productoNombre": "Legado",
                "cantidad": 2,
                "lotes": [{"loteId": str(lots[0]), "cantidad": 2, "costoUnitario": "1.2500"}],
            },
        ],
    }
    dispatch2 = copy.deepcopy(dispatch)
    dispatch2.update(version=2, despachoId=str(note), destino="Clínica", observaciones="Frágil")
    dispatch2["items"][0].update(cantidadSolicitada=2, manual=True, permitirVencido=False)
    for entry, pack in zip(dispatch2["items"][0]["lotes"], (2, 4), strict=True):
        entry.update(unidadesPorCaja=pack, cantidadPresentacion=1)
    adjustment = {
        "version": 2,
        "tipo": "AJUSTE",
        "usuarioId": str(user),
        "productoId": str(product),
        "productoNombre": "Legado",
        "loteId": str(lots[0]),
        "cantidad": -2,
        "motivo": "DANO",
        "detalle": "Conteo",
        "costoUnitario": "1.2500",
        "totalUnidades": -2,
        "totalCosto": "-2.5000",
    }
    returned = {
        **adjustment,
        "tipo": "DEVOLUCION",
        "cantidad": 2,
        "totalUnidades": 2,
        "totalCosto": "2.5000",
        "despachoId": str(note),
        "lineaId": str(note_line),
        "motivo": "Sobrante",
    }
    returned.pop("detalle")
    return {
        "INGRESO": ingress,
        "INGRESO_LOTE": batch,
        "DESPACHO_V1": dispatch,
        "DESPACHO_V2": dispatch2,
        "AJUSTE": adjustment,
        "DEVOLUCION": returned,
    }


def assert_snapshot(expected, actual):
    """Null optional keys may normalize to absence; supplied replay values cannot change."""
    if isinstance(expected, dict):
        for key, value in expected.items():
            if value is None:
                assert actual.get(key) is None
            else:
                assert key in actual, (key, actual)
                assert_snapshot(value, actual[key])
    elif isinstance(expected, list):
        assert len(expected) == len(actual)
        for before, after in zip(expected, actual, strict=True):
            assert_snapshot(before, after)
    else:
        assert expected == actual


@pytest.mark.parametrize("state", ["PENDIENTE", "APROBADA", "RECHAZADA", "CANCELADA", "VENCIDA"])
@pytest.mark.parametrize(
    "kind", ["INGRESO", "INGRESO_LOTE", "DESPACHO_V1", "DESPACHO_V2", "AJUSTE", "DEVOLUCION"]
)
def test_pure_conversion_retains_replay_and_resolution(kind, state):
    ids = [uuid.uuid4() for _ in range(7)]
    payload = legacy_payloads(ids[0], ids[1], ids[2:4], ids[4], ids[5], ids[6])[kind]
    now = datetime.now(UTC)
    alert = {
        "id": uuid.uuid4(),
        "tipo": "INGRESO_PENDIENTE"
        if kind.startswith("INGRESO")
        else ("DESPACHO_PENDIENTE" if kind.startswith("DESPACHO") else "AJUSTE_PENDIENTE"),
        "estado": state,
        "id_usuario_solicitante": ids[0],
        "id_usuario_resolutor": ids[0] if state != "PENDIENTE" else None,
        "fecha_resolucion": now if state != "PENDIENTE" else None,
        "motivo_resolucion": "Histórico",
        "created_at": now,
    }
    header, version, entries = migration.convertir_payload(payload, alert)
    request = Solicitud(**header)
    request.versiones = [SolicitudVersion(**version)]
    request.versiones[0].lineas = [SolicitudLinea(**entry) for entry in entries]
    assert_snapshot(payload, replay(request))
    assert request.estado == state
    assert request.created_at == now and request.fecha_resolucion == alert["fecha_resolucion"]
    assert request.id_usuario_resolutor == alert["id_usuario_resolutor"]
    assert request.motivo_resolucion == "Histórico"
    assert request.version_actual == 1 and version["numero"] == 1


async def test_raw_legacy_rows_convert_all_37_requests(uow, operator_user, admin_user):
    category = await uow.categorias.add(Categoria(nombre=str(uuid.uuid4())))
    supplier = await uow.proveedores.add(Proveedor(nombre="Legado"))
    product = await uow.productos.add(
        Producto(codigo=str(uuid.uuid4()), nombre="Legado", id_categoria=category.id)
    )
    lots = [
        await uow.lotes.add(
            Lote(
                id_producto=product.id,
                cantidad_inicial=20,
                cantidad_actual=20,
                unidades_por_caja=pack,
                costo_unitario=Decimal("1.2500"),
                costo_total=Decimal("25"),
            )
        )
        for pack in (2, 4)
    ]
    note = await uow.despachos.add(
        Despacho(
            estado="EJECUTADO",
            id_usuario=operator_user.id,
            destino="Clínica",
            total_unidades=8,
            total_costo=Decimal("10"),
        ),
        [],
    )
    note_line = DespachoLinea(
        id_despacho=note.id,
        id_producto=product.id,
        id_lote=lots[0].id,
        cantidad=8,
        unidad_presentacion="unidad",
        cantidad_presentacion=8,
        costo_unitario=Decimal("1.25"),
    )
    uow.session.add(note_line)
    await uow.session.flush()
    samples = legacy_payloads(
        operator_user.id, product.id, [lot.id for lot in lots], supplier.id, note.id, note_line.id
    )
    now = datetime.now(UTC)
    raw_rows, expected = [], {}
    distribution = {
        "INGRESO": 12,
        "INGRESO_LOTE": 3,
        "DESPACHO_V1": 2,
        "DESPACHO_V2": 16,
        "AJUSTE": 2,
        "DEVOLUCION": 2,
    }
    for kind, count in distribution.items():
        for i in range(count):
            payload = copy.deepcopy(samples[kind])
            # Some historical v2 snapshots have a note linked only by id_alerta.
            if kind == "DESPACHO_V2" and i == 0:
                payload.pop("despachoId")
            if kind == "INGRESO" and i == 0:
                payload.pop("unidadesPorCaja")
            if kind == "INGRESO" and i == 1:
                payload.update(costoTotal=None, costoUnitario="0.12345670")
            if kind == "DESPACHO_V2" and i == 1:
                payload["items"][0]["lotes"][0].update(
                    unidadesPorCaja=None, cantidadPresentacion=None
                )
            state = ("PENDIENTE", "APROBADA", "RECHAZADA", "CANCELADA", "VENCIDA")[i % 5]
            alert_id = uuid.uuid4()
            raw_rows.append(
                dict(
                    id=alert_id,
                    tipo="INGRESO_PENDIENTE"
                    if kind.startswith("INGRESO")
                    else (
                        "DESPACHO_PENDIENTE" if kind.startswith("DESPACHO") else "AJUSTE_PENDIENTE"
                    ),
                    estado=state,
                    severidad="INFO",
                    detalle=f"Legado {kind}",
                    fecha_evaluacion_dia=now.date(),
                    created_at=now,
                    leida=state != "PENDIENTE",
                    id_usuario_solicitante=operator_user.id,
                    id_usuario_resolutor=admin_user.id if state != "PENDIENTE" else None,
                    fecha_resolucion=now if state != "PENDIENTE" else None,
                    motivo_resolucion="Histórico",
                    payload_json=json.dumps(payload),
                )
            )
            expected[alert_id] = (kind, state, payload)
            if kind == "DESPACHO_V2" and i == 0:
                note.id_alerta = alert_id
    connection = await uow.session.connection()

    def insert_legacy(sync):
        alerts = sa.Table("alertas_sistema", sa.MetaData(), autoload_with=sync)
        sync.execute(alerts.insert(), raw_rows)

    # Seed the inbox first, then its existing note, then run the actual conversion.
    await connection.run_sync(insert_legacy)
    await uow.session.flush()
    await connection.run_sync(migration.convertir_alertas)
    await connection.run_sync(migration.convertir_alertas)  # Idempotent.
    linked_request = await uow.solicitudes.for_alert(note.id_alerta)
    assert linked_request.id_despacho == note.id
    counts = Counter()
    for alert_id, (kind, state, payload) in expected.items():
        request = await uow.solicitudes.for_alert(alert_id)
        alert = await uow.alertas.find_by_id(alert_id)
        assert alert.id_solicitud == request.id
        assert request.estado == alert.estado == state
        assert request.id_usuario_resolutor == alert.id_usuario_resolutor
        assert request.fecha_resolucion == alert.fecha_resolucion
        assert len(request.versiones) == 1 and request.version_actual == 1
        assert_snapshot(payload, replay(request))
        counts[alert.tipo] += 1
        if kind.startswith("DESPACHO"):
            assert len(request.versiones[0].lineas) == 3
            assert [row.grupo for row in request.versiones[0].lineas] == [0, 0, 1]
        if kind == "AJUSTE":
            assert request.total_unidades == -2
    assert counts == {"INGRESO_PENDIENTE": 15, "DESPACHO_PENDIENTE": 18, "AJUSTE_PENDIENTE": 4}
    assert len(expected) == 37


# Columns added to these tables by migrations after 0010. Each later migration that adds a
# column to a 0010 table must list it here, so this test keeps checking exactly what 0010
# itself creates.
ADDED_AFTER_0010 = {"solicitudes": {"autoaprobada"}}  # 0011_autoaprobacion


def _signature(table, *, as_of_0010=False):
    dialect = postgresql.dialect()
    skip = ADDED_AFTER_0010.get(table.name, set()) if as_of_0010 else set()
    return {
        "columns": [
            (
                c.name,
                str(c.type.compile(dialect=dialect)),
                c.nullable,
                c.primary_key,
                c.identity is not None,
                str(c.server_default.arg)
                if c.server_default is not None and c.identity is None
                else None,
                sorted(fk.target_fullname for fk in c.foreign_keys),
            )
            for c in table.c
            if c.name not in skip
        ],
        "unique": sorted(
            tuple(c.name for c in con.columns)
            for con in table.constraints
            if isinstance(con, sa.UniqueConstraint)
        ),
    }


def test_migration_and_models_define_identical_new_objects():
    with patch.object(migration, "op") as operations, patch.object(migration, "convertir_alertas"):
        migration.upgrade()
    created = {}
    for call in operations.create_table.call_args_list:
        name, *elements = call.args
        table = sa.Table(name, sa.MetaData(), *elements)
        assert _signature(table) == _signature(Base.metadata.tables[name], as_of_0010=True)
        created[name] = table
    assert set(created) == {"solicitudes", "solicitud_versiones", "solicitud_lineas"}
    indexes = {
        (call.args[0], call.args[1], tuple(call.args[2]))
        for call in operations.create_index.call_args_list
    }
    expected = {
        (idx.name, table.name, tuple(c.name for c in idx.columns))
        for table in created.values()
        for idx in Base.metadata.tables[table.name].indexes
    }
    expected.add(("ix_alertas_sistema_id_solicitud", "alertas_sistema", ("id_solicitud",)))
    assert indexes == expected
    alert_column = operations.add_column.call_args.args[1]
    assert alert_column.name == "id_solicitud" and alert_column.nullable
    assert Base.metadata.tables["alertas_sistema"].c.id_solicitud.nullable
    with patch.object(migration, "op") as operations:
        migration.downgrade()
    assert [call.args[0] for call in operations.drop_table.call_args_list] == [
        "solicitud_lineas",
        "solicitud_versiones",
        "solicitudes",
    ]
    operations.drop_column.assert_called_once_with("alertas_sistema", "id_solicitud")


def test_exact_decimal_inputs_survive_accounting_rounding():
    now = datetime.now(UTC)
    payload = {
        "tipo": "INGRESO",
        "usuarioId": str(uuid.uuid4()),
        "productoId": str(uuid.uuid4()),
        "cantidadCajas": 3,
        "unidadesPorCaja": 2,
        "costoUnitario": "0.12345670",
    }
    header, version, entries = migration.convertir_payload(
        payload, {"id": uuid.uuid4(), "tipo": "INGRESO_PENDIENTE", "created_at": now}
    )
    # Simulate the required Numeric(14,4) columns after a database round trip.
    header["total_costo"] = header["total_costo"].quantize(Decimal("0.0001"))
    entries[0]["costo_unitario"] = entries[0]["costo_unitario"].quantize(Decimal("0.0001"))
    request = Solicitud(**header)
    request.versiones = [SolicitudVersion(**version)]
    request.versiones[0].lineas = [SolicitudLinea(**entry) for entry in entries]
    assert_snapshot(payload, replay(request))
    assert request.total_costo_original == Decimal("0.74074020")
    assert replay(request)["costoUnitario"] == "0.12345670"


def test_legacy_column_is_schema_only():
    assert "payload_json" in AlertaSistema.__table__.c
    assert "payload_json" not in sa.inspect(AlertaSistema).column_attrs
    assert "payload_json" not in str(sa.select(AlertaSistema))
