from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import Boolean, Column, Date, DateTime, ForeignKey, Index, String, Text, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, UUIDMixin


class AlertaSistema(UUIDMixin, Base):
    __tablename__ = "alertas_sistema"
    # Keep the legacy column in schema metadata, but exclude it from the ORM so
    # neither SELECT nor INSERT/UPDATE can read or write historical snapshots.
    __mapper_args__ = {"exclude_properties": ["payload_json"]}
    __table_args__ = (
        Column("payload_json", Text, nullable=True),
        # Ordinary NULL uniqueness preserves the authorization escape hatch.
        Index(
            "uq_alerta_dia",
            "id_producto",
            "tipo",
            "fecha_evaluacion_dia",
            unique=True,
            postgresql_where=text("id_lote IS NULL"),
        ),
        Index(
            "uq_alerta_lote_dia",
            "id_producto",
            "tipo",
            "fecha_evaluacion_dia",
            "id_lote",
            unique=True,
            postgresql_where=text("id_lote IS NOT NULL"),
        ),
    )

    id_producto: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("productos.id"), nullable=True, index=True
    )
    id_lote: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("lotes.id", name="fk_alertas_lote"), nullable=True
    )
    id_usuario_solicitante: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("usuarios.id"), nullable=True, index=True
    )
    id_usuario_resolutor: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("usuarios.id"), nullable=True
    )
    fecha_resolucion: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    motivo_resolucion: Mapped[str | None] = mapped_column(String(500))
    usuario_resolutor: Mapped[Usuario | None] = relationship(foreign_keys=[id_usuario_resolutor])
    tipo: Mapped[str] = mapped_column(String(30), nullable=False)
    severidad: Mapped[str] = mapped_column(String(20), nullable=False, default="WARNING")
    detalle: Mapped[str] = mapped_column(String(500), nullable=False)
    leida: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # PENDIENTE | APROBADA | RECHAZADA | RESUELTA
    estado: Mapped[str] = mapped_column(String(20), nullable=False, default="PENDIENTE", index=True)
    id_solicitud: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("solicitudes.id", name="fk_alertas_solicitud", use_alter=True), index=True
    )
    solicitud: Mapped[Solicitud | None] = relationship(foreign_keys=[id_solicitud], lazy="raise")
    fecha_evaluacion_dia: Mapped[date] = mapped_column(Date, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    producto: Mapped[Producto | None] = relationship(
        back_populates="alertas", foreign_keys=[id_producto]
    )
    usuario_solicitante: Mapped[Usuario | None] = relationship(
        foreign_keys=[id_usuario_solicitante]
    )


from app.models.producto import Producto  # noqa: E402
from app.models.solicitud import Solicitud  # noqa: E402
from app.models.usuario import Usuario  # noqa: E402
