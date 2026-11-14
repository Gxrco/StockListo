"""Persistent dispatch notes and their per-lot presentation snapshot."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import DateTime, ForeignKey, Identity, Integer, Numeric, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, UUIDMixin
from app.models.movimiento_kardex import MovimientoKardex


class Despacho(UUIDMixin, Base):
    __tablename__ = "despachos"

    numero: Mapped[int] = mapped_column(Integer, Identity(), unique=True, nullable=False)
    estado: Mapped[str] = mapped_column(String(20), nullable=False)
    id_usuario: Mapped[uuid.UUID] = mapped_column(ForeignKey("usuarios.id"), nullable=False)
    id_usuario_autoriza: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("usuarios.id"))
    destino: Mapped[str] = mapped_column(String(160), nullable=False)
    observaciones: Mapped[str | None] = mapped_column(String(500))
    total_unidades: Mapped[int] = mapped_column(Integer, nullable=False)
    total_costo: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)
    id_alerta: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("alertas_sistema.id"), unique=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    fecha_ejecucion: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class DespachoLinea(UUIDMixin, Base):
    __tablename__ = "despacho_lineas"

    id_despacho: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("despachos.id"), nullable=False, index=True
    )
    id_producto: Mapped[uuid.UUID] = mapped_column(ForeignKey("productos.id"), nullable=False)
    id_lote: Mapped[uuid.UUID] = mapped_column(ForeignKey("lotes.id"), nullable=False)
    cantidad: Mapped[int] = mapped_column(Integer, nullable=False)
    unidad_presentacion: Mapped[str] = mapped_column(String(20), nullable=False)
    cantidad_presentacion: Mapped[int] = mapped_column(Integer, nullable=False)
    costo_unitario: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)


# This extension belongs to dispatch notes; keep the append-only ledger module intact.
setattr(  # noqa: B010 — declarative column extension without editing the ledger module
    MovimientoKardex,
    "id_despacho",
    mapped_column(
        "id_despacho",
        UUID(as_uuid=True),
        ForeignKey("despachos.id", name="fk_movimientos_kardex_id_despacho"),
        nullable=True,
    ),
)
