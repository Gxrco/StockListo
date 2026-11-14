"""Deduplicate expiry alerts per lot and index authorization requesters.

Revision ID: 0007_alert_lots
Revises: 0006_alert_resolution
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0007_alert_lots"
down_revision = "0006_alert_resolution"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("alertas_sistema", sa.Column("id_lote", postgresql.UUID(as_uuid=True)))
    op.create_foreign_key("fk_alertas_lote", "alertas_sistema", "lotes", ["id_lote"], ["id"])
    op.drop_constraint("uq_alerta_dia", "alertas_sistema", type_="unique")
    op.create_index(
        "uq_alerta_dia",
        "alertas_sistema",
        ["id_producto", "tipo", "fecha_evaluacion_dia"],
        unique=True,
        postgresql_where=sa.text("id_lote IS NULL"),
    )
    op.create_index(
        "uq_alerta_lote_dia",
        "alertas_sistema",
        ["id_producto", "tipo", "fecha_evaluacion_dia", "id_lote"],
        unique=True,
        postgresql_where=sa.text("id_lote IS NOT NULL"),
    )
    op.create_index(
        "ix_alertas_sistema_id_usuario_solicitante", "alertas_sistema", ["id_usuario_solicitante"]
    )
    # Legacy expiry rows cannot be assigned to a lot reliably; archive them.
    op.execute(
        "UPDATE alertas_sistema SET estado = 'RESUELTA', leida = true "
        "WHERE tipo = 'VENCIMIENTO' AND estado = 'PENDIENTE'"
    )


def downgrade() -> None:
    # The old schema can represent only one expiry row per product/day. Preserve
    # the highest severity, then newest row; authorization NULL products are exempt.
    op.execute("""
        DELETE FROM alertas_sistema WHERE id IN (
            SELECT id FROM (
                SELECT id, row_number() OVER (
                    PARTITION BY id_producto, tipo, fecha_evaluacion_dia
                    ORDER BY CASE severidad WHEN 'CRITICAL' THEN 2
                             WHEN 'WARNING' THEN 1 ELSE 0 END DESC,
                             created_at DESC, id DESC
                ) AS posicion
                FROM alertas_sistema WHERE id_producto IS NOT NULL
            ) ranked WHERE posicion > 1
        )
    """)
    op.drop_index("ix_alertas_sistema_id_usuario_solicitante", table_name="alertas_sistema")
    op.drop_index("uq_alerta_lote_dia", table_name="alertas_sistema")
    op.drop_index("uq_alerta_dia", table_name="alertas_sistema")
    op.drop_constraint("fk_alertas_lote", "alertas_sistema", type_="foreignkey")
    op.drop_column("alertas_sistema", "id_lote")
    op.create_unique_constraint(
        "uq_alerta_dia", "alertas_sistema", ["id_producto", "tipo", "fecha_evaluacion_dia"]
    )
