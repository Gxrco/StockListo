"""Flag requests approved by their own requester.

Revision ID: 0011_autoaprobacion
Revises: 0010_solicitudes
"""

import sqlalchemy as sa

from alembic import op

revision = "0011_autoaprobacion"
down_revision = "0010_solicitudes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "solicitudes",
        sa.Column("autoaprobada", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("solicitudes", "autoaprobada")
