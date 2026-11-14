"""Persistent dispatch notes.

Revision ID: 0008_despachos
Revises: 0007_alert_lots
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0008_despachos"
down_revision = "0007_alert_lots"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "despachos",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            primary_key=True,
        ),
        sa.Column("numero", sa.Integer(), sa.Identity(), nullable=False),
        sa.Column("estado", sa.String(20), nullable=False),
        sa.Column(
            "id_usuario",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("usuarios.id"),
            nullable=False,
        ),
        sa.Column(
            "id_usuario_autoriza", postgresql.UUID(as_uuid=True), sa.ForeignKey("usuarios.id")
        ),
        sa.Column("destino", sa.String(160), nullable=False),
        sa.Column("observaciones", sa.String(500)),
        sa.Column("total_unidades", sa.Integer(), nullable=False),
        sa.Column("total_costo", sa.Numeric(14, 4), nullable=False),
        sa.Column("id_alerta", postgresql.UUID(as_uuid=True), sa.ForeignKey("alertas_sistema.id")),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("fecha_ejecucion", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("numero"),
        sa.UniqueConstraint("id_alerta"),
    )
    op.create_table(
        "despacho_lineas",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            primary_key=True,
        ),
        sa.Column(
            "id_despacho",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("despachos.id"),
            nullable=False,
        ),
        sa.Column(
            "id_producto",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("productos.id"),
            nullable=False,
        ),
        sa.Column(
            "id_lote", postgresql.UUID(as_uuid=True), sa.ForeignKey("lotes.id"), nullable=False
        ),
        sa.Column("cantidad", sa.Integer(), nullable=False),
        sa.Column("unidad_presentacion", sa.String(20), nullable=False),
        sa.Column("cantidad_presentacion", sa.Integer(), nullable=False),
        sa.Column("costo_unitario", sa.Numeric(14, 4), nullable=False),
    )
    op.create_index("ix_despacho_lineas_id_despacho", "despacho_lineas", ["id_despacho"])
    op.add_column(
        "movimientos_kardex", sa.Column("id_despacho", postgresql.UUID(as_uuid=True), nullable=True)
    )
    op.create_foreign_key(
        "fk_movimientos_kardex_id_despacho",
        "movimientos_kardex",
        "despachos",
        ["id_despacho"],
        ["id"],
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_movimientos_kardex_id_despacho", "movimientos_kardex", type_="foreignkey"
    )
    op.drop_column("movimientos_kardex", "id_despacho")
    op.drop_index("ix_despacho_lineas_id_despacho", table_name="despacho_lineas")
    op.drop_table("despacho_lineas")
    op.drop_table("despachos")
