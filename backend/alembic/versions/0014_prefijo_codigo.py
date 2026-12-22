"""Product-code prefix per category.

Backfilled with the prefix most of the category's products already use ("INM" for INM0067),
so the next code can be suggested. Categories without such products stay NULL.

Revision ID: 0014_prefijo_codigo
Revises: 0013_despacho_cierre
"""

import sqlalchemy as sa

from alembic import op

revision = "0014_prefijo_codigo"
down_revision = "0013_despacho_cierre"
branch_labels = None
depends_on = None

BACKFILL = r"""
UPDATE categorias c
SET prefijo_codigo = t.prefijo
FROM (
    SELECT DISTINCT ON (id_categoria) id_categoria, prefijo
    FROM (
        SELECT id_categoria, upper(regexp_replace(codigo, '[0-9]+$', '')) AS prefijo
        FROM productos
        WHERE codigo ~ '[0-9]$'
    ) p
    WHERE prefijo <> '' AND length(prefijo) <= 20
    GROUP BY id_categoria, prefijo
    ORDER BY id_categoria, count(*) DESC, prefijo
) t
WHERE t.id_categoria = c.id
"""


def upgrade() -> None:
    op.add_column("categorias", sa.Column("prefijo_codigo", sa.String(20), nullable=True))
    op.execute(BACKFILL)


def downgrade() -> None:
    op.drop_column("categorias", "prefijo_codigo")
