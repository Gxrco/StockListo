"""Dispatch notes closed by cancellation or expiry are no longer "RECHAZADO".

Until now cancelling or expiring a queued dispatch marked its note RECHAZADO, as if an
admin had rejected it. Re-label those notes from their request's final state.

Revision ID: 0013_despacho_cierre
Revises: 0012_zona_horaria
"""

from alembic import op

revision = "0013_despacho_cierre"
down_revision = "0012_zona_horaria"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        UPDATE despachos d
        SET estado = CASE s.estado WHEN 'CANCELADA' THEN 'CANCELADO' ELSE 'VENCIDO' END
        FROM solicitudes s
        WHERE s.id_despacho = d.id
          AND d.estado = 'RECHAZADO'
          AND s.estado IN ('CANCELADA', 'VENCIDA')
        """
    )


def downgrade() -> None:
    op.execute("UPDATE despachos SET estado = 'RECHAZADO' WHERE estado IN ('CANCELADO', 'VENCIDO')")
