"""Record alert resolution attribution.

Revision ID: 0006_alert_resolution
Revises: 0005_system_config
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0006_alert_resolution"
down_revision = "0005_system_config"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "alertas_sistema",
        sa.Column("id_usuario_resolutor", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column(
        "alertas_sistema", sa.Column("fecha_resolucion", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("alertas_sistema", sa.Column("motivo_resolucion", sa.String(500), nullable=True))
    op.create_foreign_key(
        "fk_alertas_resolutor", "alertas_sistema", "usuarios", ["id_usuario_resolutor"], ["id"]
    )


def downgrade() -> None:
    op.drop_constraint("fk_alertas_resolutor", "alertas_sistema", type_="foreignkey")
    op.drop_column("alertas_sistema", "motivo_resolucion")
    op.drop_column("alertas_sistema", "fecha_resolucion")
    op.drop_column("alertas_sistema", "id_usuario_resolutor")
