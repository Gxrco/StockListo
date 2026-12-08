"""Add the platform time zone.

Revision ID: 0012_zona_horaria
Revises: 0011_autoaprobacion
"""

import sqlalchemy as sa

from alembic import op

revision = "0012_zona_horaria"
down_revision = "0011_autoaprobacion"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "configuracion_sistema",
        sa.Column(
            "zona_horaria", sa.String(64), nullable=False, server_default="America/Guatemala"
        ),
    )


def downgrade() -> None:
    op.drop_column("configuracion_sistema", "zona_horaria")
