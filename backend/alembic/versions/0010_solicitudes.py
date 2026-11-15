"""Relational authorization requests and lossless legacy conversion."""

import json
import uuid
from datetime import date
from decimal import Decimal

import sqlalchemy as sa

from alembic import op

revision = "0010_solicitudes"
down_revision = "0009_devoluciones"
branch_labels = None
depends_on = None


def _uuid(value):
    return uuid.UUID(str(value)) if value else None


def _date(value):
    if isinstance(value, str):
        return date.fromisoformat(value) if value else None
    return value


def _decimal(value):
    return Decimal(str(value)) if value is not None else None


def convertir_payload(payload, alert):
    """Pure conversion: no stock reads, no application imports, no discarded lots.

    Missing presentation metadata stays NULL: legacy replay falls back to units,
    rather than guessing packaging from a lot that may have changed since creation.
    Only the cost supplied by an ingress is stored (replay accepts exactly one).
    """
    kind = {
        "INGRESO_PENDIENTE": "INGRESO",
        "DESPACHO_PENDIENTE": "DESPACHO",
        "AJUSTE_PENDIENTE": payload.get("tipo") or "AJUSTE",
    }[alert["tipo"]]
    batch = payload.get("tipo") == "INGRESO_LOTE"
    header = (payload.get("header") or {}) if batch else payload
    requester = _uuid(alert.get("id_usuario_solicitante") or payload.get("usuarioId"))
    if requester is None:
        raise ValueError(f"Solicitud {alert['id']} sin solicitante")
    request_id, version_id = uuid.uuid4(), uuid.uuid4()
    request = dict(
        id=request_id,
        tipo=kind,
        estado=alert.get("estado") or "PENDIENTE",
        id_usuario_solicitante=requester,
        id_usuario_resolutor=alert.get("id_usuario_resolutor"),
        fecha_resolucion=alert.get("fecha_resolucion"),
        motivo_resolucion=alert.get("motivo_resolucion"),
        id_proveedor=_uuid(header.get("proveedorId")) if kind == "INGRESO" else None,
        numero_factura=header.get("numeroFactura") if kind == "INGRESO" else None,
        fecha_documento=_date(header.get("fecha")) if kind == "INGRESO" else None,
        id_despacho=_uuid(payload.get("despachoId")),
        id_alerta=alert["id"],
        version_actual=1,
        version_origen=payload.get("version"),
        ingreso_lote=batch,
        id_carrito=payload.get("cartId"),
        destino=payload.get("destino"),
        observaciones=payload.get("observaciones"),
        producto_nombre=payload.get("productoNombre"),
        created_at=alert["created_at"],
        updated_at=alert["created_at"],
    )
    lines = []
    raw = (
        payload.get("items", [])
        if kind == "DESPACHO"
        else (payload.get("lineas", []) if batch else [payload])
    )
    total_units, total_cost = 0, Decimal(0)
    for group, item in enumerate(raw):
        pack = item.get("unidadesPorCaja") or 1
        units = (
            int(item.get("cantidadCajas", 0)) * pack if kind == "INGRESO" else int(item["cantidad"])
        )
        total_units += units
        entries = item.get("lotes") or [] if kind == "DESPACHO" else [item]
        for entry in entries:
            quantity = int(entry["cantidad"]) if kind == "DESPACHO" else units
            unit_cost = _decimal(entry.get("costoUnitario"))
            cost = _decimal(entry.get("costoTotal")) if kind == "INGRESO" else None
            if kind == "DESPACHO":
                cost = (unit_cost or Decimal(0)) * quantity
            elif kind != "INGRESO":
                cost = _decimal(item.get("totalCosto"))
            total_cost += cost if cost is not None else (unit_cost or Decimal(0)) * quantity
            lines.append(
                dict(
                    id=uuid.uuid4(),
                    id_version=version_id,
                    orden=len(lines),
                    grupo=group,
                    id_producto=_uuid(item.get("productoId")),
                    id_lote=_uuid(entry.get("loteId")),
                    cantidad=quantity,
                    unidad_presentacion=item.get("unit")
                    if kind == "DESPACHO"
                    else ("caja" if kind == "INGRESO" else "unidad"),
                    cantidad_presentacion=entry.get("cantidadPresentacion")
                    if kind == "DESPACHO"
                    else (item.get("cantidadCajas") if kind == "INGRESO" else units),
                    unidades_por_caja=entry.get("unidadesPorCaja") if kind == "DESPACHO" else pack,
                    costo_unitario=unit_cost,
                    costo_total=cost,
                    fecha_vencimiento=_date(item.get("fechaVencimiento")),
                    descripcion=item.get("descripcion")
                    if kind == "INGRESO"
                    else item.get("detalle"),
                    motivo=item.get("motivo"),
                    id_despacho_linea=_uuid(item.get("lineaId")),
                    producto_nombre=item.get("productoNombre"),
                    identificador_linea=item.get("lineId"),
                    cantidad_grupo=units,
                    cantidad_solicitada=item.get("cantidadSolicitada"),
                    manual=item.get("manual"),
                    permitir_vencido=item.get("permitirVencido"),
                    expira_en=item.get("expiresAt"),
                    costo_unitario_original=_decimal(entry.get("costoUnitario")),
                    costo_total_original=_decimal(
                        entry.get("costoTotal") if kind == "INGRESO" else cost
                    ),
                )
            )
    request["total_unidades"] = (
        payload.get("totalUnidades") if payload.get("totalUnidades") is not None else total_units
    )
    supplied_total = payload.get("totalCosto")
    request["total_costo"] = _decimal(supplied_total) if supplied_total is not None else total_cost
    request["total_costo_original"] = (
        _decimal(supplied_total) if supplied_total is not None else total_cost
    )
    version = dict(
        id=version_id,
        id_solicitud=request_id,
        numero=1,
        id_usuario=requester,
        comentario=None,
        created_at=alert["created_at"],
    )
    return request, version, lines


def convertir_alertas(connection):
    """Convert every state. Exposed separately so migration fixtures exercise real rows."""
    metadata = sa.MetaData()
    alerts = sa.Table("alertas_sistema", metadata, autoload_with=connection)
    requests = sa.Table("solicitudes", metadata, autoload_with=connection)
    versions = sa.Table("solicitud_versiones", metadata, autoload_with=connection)
    lines = sa.Table("solicitud_lineas", metadata, autoload_with=connection)
    notes = sa.Table("despachos", metadata, autoload_with=connection)
    rows = (
        connection.execute(
            sa.select(alerts)
            .where(
                alerts.c.tipo.in_(("INGRESO_PENDIENTE", "DESPACHO_PENDIENTE", "AJUSTE_PENDIENTE")),
                alerts.c.id_solicitud.is_(None),
            )
            .order_by(alerts.c.created_at, alerts.c.id)
        )
        .mappings()
        .all()
    )
    for alert in rows:
        payload = json.loads(alert["payload_json"] or "{}")
        request, version, entries = convertir_payload(payload, alert)
        if request["tipo"] == "DESPACHO" and request["id_despacho"] is None:
            request["id_despacho"] = connection.scalar(
                sa.select(notes.c.id).where(notes.c.id_alerta == alert["id"])
            )
        connection.execute(requests.insert().values(**request))
        connection.execute(versions.insert().values(**version))
        if entries:
            connection.execute(lines.insert(), entries)
        connection.execute(
            alerts.update().where(alerts.c.id == alert["id"]).values(id_solicitud=request["id"])
        )


def upgrade() -> None:
    op.create_table(
        "solicitudes",
        sa.Column("numero", sa.Integer(), sa.Identity(), nullable=False),
        sa.Column("tipo", sa.String(length=20), nullable=False),
        sa.Column("estado", sa.String(length=20), nullable=False),
        sa.Column(
            "id_usuario_solicitante", sa.UUID(), sa.ForeignKey("usuarios.id"), nullable=False
        ),
        sa.Column("id_usuario_resolutor", sa.UUID(), sa.ForeignKey("usuarios.id"), nullable=True),
        sa.Column("fecha_resolucion", sa.DateTime(timezone=True), nullable=True),
        sa.Column("motivo_resolucion", sa.String(length=500), nullable=True),
        sa.Column("id_proveedor", sa.UUID(), sa.ForeignKey("proveedores.id"), nullable=True),
        sa.Column("numero_factura", sa.String(length=60), nullable=True),
        sa.Column("fecha_documento", sa.Date(), nullable=True),
        sa.Column("id_despacho", sa.UUID(), sa.ForeignKey("despachos.id"), nullable=True),
        sa.Column("id_alerta", sa.UUID(), sa.ForeignKey("alertas_sistema.id"), nullable=True),
        sa.Column("version_actual", sa.Integer(), nullable=False),
        sa.Column("total_unidades", sa.Integer(), nullable=False),
        sa.Column("total_costo", sa.Numeric(precision=14, scale=4), nullable=False),
        sa.Column("version_origen", sa.Integer(), nullable=True),
        sa.Column("ingreso_lote", sa.Boolean(), nullable=False),
        sa.Column("id_carrito", sa.String(length=100), nullable=True),
        sa.Column("destino", sa.String(length=160), nullable=True),
        sa.Column("observaciones", sa.String(length=500), nullable=True),
        sa.Column("producto_nombre", sa.Text(), nullable=True),
        sa.Column("total_costo_original", sa.Numeric(), nullable=True),
        sa.Column(
            "id",
            sa.UUID(),
            primary_key=True,
            nullable=False,
            server_default=sa.func.gen_random_uuid(),
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("id_alerta"),
        sa.UniqueConstraint("numero"),
    )
    op.create_index("ix_solicitudes_estado", "solicitudes", ["estado"])
    op.create_index("ix_solicitudes_id_proveedor", "solicitudes", ["id_proveedor"])
    op.create_index(
        "ix_solicitudes_solicitante_created",
        "solicitudes",
        ["id_usuario_solicitante", "created_at"],
    )
    op.create_index("ix_solicitudes_tipo_estado", "solicitudes", ["tipo", "estado"])
    op.create_table(
        "solicitud_versiones",
        sa.Column("id_solicitud", sa.UUID(), sa.ForeignKey("solicitudes.id"), nullable=False),
        sa.Column("numero", sa.Integer(), nullable=False),
        sa.Column("id_usuario", sa.UUID(), sa.ForeignKey("usuarios.id"), nullable=False),
        sa.Column("comentario", sa.String(length=500), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "id",
            sa.UUID(),
            primary_key=True,
            nullable=False,
            server_default=sa.func.gen_random_uuid(),
        ),
        sa.UniqueConstraint("id_solicitud", "numero", name="uq_solicitud_version"),
    )
    op.create_table(
        "solicitud_lineas",
        sa.Column("id_version", sa.UUID(), sa.ForeignKey("solicitud_versiones.id"), nullable=False),
        sa.Column("orden", sa.Integer(), nullable=False),
        sa.Column("grupo", sa.Integer(), nullable=False),
        sa.Column("id_producto", sa.UUID(), sa.ForeignKey("productos.id"), nullable=False),
        sa.Column("id_lote", sa.UUID(), sa.ForeignKey("lotes.id"), nullable=True),
        sa.Column("cantidad", sa.Integer(), nullable=False),
        sa.Column("unidad_presentacion", sa.String(length=20), nullable=True),
        sa.Column("cantidad_presentacion", sa.Integer(), nullable=True),
        sa.Column("unidades_por_caja", sa.Integer(), nullable=True),
        sa.Column("costo_unitario", sa.Numeric(precision=14, scale=4), nullable=True),
        sa.Column("costo_total", sa.Numeric(precision=14, scale=4), nullable=True),
        sa.Column("fecha_vencimiento", sa.Date(), nullable=True),
        sa.Column("descripcion", sa.Text(), nullable=True),
        sa.Column("motivo", sa.String(length=500), nullable=True),
        sa.Column(
            "id_despacho_linea", sa.UUID(), sa.ForeignKey("despacho_lineas.id"), nullable=True
        ),
        sa.Column("producto_nombre", sa.Text(), nullable=True),
        sa.Column("identificador_linea", sa.String(length=100), nullable=True),
        sa.Column("cantidad_grupo", sa.Integer(), nullable=True),
        sa.Column("cantidad_solicitada", sa.Integer(), nullable=True),
        sa.Column("manual", sa.Boolean(), nullable=True),
        sa.Column("permitir_vencido", sa.Boolean(), nullable=True),
        sa.Column("expira_en", sa.Float(), nullable=True),
        sa.Column("costo_unitario_original", sa.Numeric(), nullable=True),
        sa.Column("costo_total_original", sa.Numeric(), nullable=True),
        sa.Column(
            "id",
            sa.UUID(),
            primary_key=True,
            nullable=False,
            server_default=sa.func.gen_random_uuid(),
        ),
    )
    op.create_index("ix_solicitud_lineas_id_producto", "solicitud_lineas", ["id_producto"])
    op.create_index("ix_solicitud_lineas_id_version", "solicitud_lineas", ["id_version"])
    op.add_column("alertas_sistema", sa.Column("id_solicitud", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_alertas_solicitud", "alertas_sistema", "solicitudes", ["id_solicitud"], ["id"]
    )
    op.create_index("ix_alertas_sistema_id_solicitud", "alertas_sistema", ["id_solicitud"])
    convertir_alertas(op.get_bind())


def downgrade() -> None:
    op.drop_index("ix_alertas_sistema_id_solicitud", table_name="alertas_sistema")
    op.drop_constraint("fk_alertas_solicitud", "alertas_sistema", type_="foreignkey")
    op.drop_column("alertas_sistema", "id_solicitud")
    op.drop_table("solicitud_lineas")
    op.drop_table("solicitud_versiones")
    op.drop_table("solicitudes")
