"""Track cumulative returns per dispatch line."""

import sqlalchemy as sa

from alembic import op

revision = "0009_devoluciones"
down_revision = "0008_despachos"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "despacho_lineas",
        sa.Column("cantidad_devuelta", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_check_constraint(
        "ck_despacho_linea_devuelta",
        "despacho_lineas",
        "cantidad_devuelta >= 0 AND cantidad_devuelta <= cantidad",
    )


def downgrade() -> None:
    op.drop_constraint("ck_despacho_linea_devuelta", "despacho_lineas", type_="check")
    op.drop_column("despacho_lineas", "cantidad_devuelta")
