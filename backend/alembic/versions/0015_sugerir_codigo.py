"""Let the platform turn off product-code suggestions.

Revision ID: 0015_sugerir_codigo
Revises: 0014_prefijo_codigo
"""

import sqlalchemy as sa

from alembic import op

revision = "0015_sugerir_codigo"
down_revision = "0014_prefijo_codigo"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "configuracion_sistema",
        sa.Column("sugerir_codigo", sa.Boolean(), nullable=False, server_default=sa.true()),
    )


def downgrade() -> None:
    op.drop_column("configuracion_sistema", "sugerir_codigo")
