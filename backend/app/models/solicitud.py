"""Authorization requests, immutable versions and relational operation snapshots."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Identity,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    false,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, UUIDMixin


class Solicitud(UUIDMixin, TimestampMixin, Base):
    __tablename__ = "solicitudes"
    __table_args__ = (
        Index("ix_solicitudes_estado", "estado"),
        Index("ix_solicitudes_solicitante_created", "id_usuario_solicitante", "created_at"),
        Index("ix_solicitudes_tipo_estado", "tipo", "estado"),
        Index("ix_solicitudes_id_proveedor", "id_proveedor"),
    )

    numero: Mapped[int] = mapped_column(Integer, Identity(), unique=True)
    tipo: Mapped[str] = mapped_column(String(20))
    estado: Mapped[str] = mapped_column(String(20), default="PENDIENTE")
    autoaprobada: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    id_usuario_solicitante: Mapped[uuid.UUID] = mapped_column(ForeignKey("usuarios.id"))
    id_usuario_resolutor: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("usuarios.id"))
    fecha_resolucion: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    motivo_resolucion: Mapped[str | None] = mapped_column(String(500))
    id_proveedor: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("proveedores.id"))
    numero_factura: Mapped[str | None] = mapped_column(String(60))
    fecha_documento: Mapped[date | None] = mapped_column(Date)
    id_despacho: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("despachos.id"))
    id_alerta: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("alertas_sistema.id"), unique=True
    )
    version_actual: Mapped[int] = mapped_column(Integer, default=1)
    total_unidades: Mapped[int] = mapped_column(Integer)
    total_costo: Mapped[Decimal] = mapped_column(Numeric(14, 4))
    # Replay metadata which cannot be inferred from stock or from the inbox.
    version_origen: Mapped[int | None] = mapped_column(Integer)
    ingreso_lote: Mapped[bool] = mapped_column(Boolean, default=False)
    id_carrito: Mapped[str | None] = mapped_column(String(100))
    destino: Mapped[str | None] = mapped_column(String(160))
    observaciones: Mapped[str | None] = mapped_column(String(500))
    producto_nombre: Mapped[str | None] = mapped_column(Text)
    # Unconstrained NUMERIC preserves the exact request value/scale before stock
    # execution rounds it into the required Numeric(14, 4) accounting columns.
    total_costo_original: Mapped[Decimal | None] = mapped_column(Numeric())

    versiones: Mapped[list[SolicitudVersion]] = relationship(
        order_by="SolicitudVersion.numero", lazy="selectin"
    )


class SolicitudVersion(UUIDMixin, Base):
    __tablename__ = "solicitud_versiones"
    __table_args__ = (UniqueConstraint("id_solicitud", "numero", name="uq_solicitud_version"),)

    id_solicitud: Mapped[uuid.UUID] = mapped_column(ForeignKey("solicitudes.id"))
    numero: Mapped[int] = mapped_column(Integer)
    id_usuario: Mapped[uuid.UUID] = mapped_column(ForeignKey("usuarios.id"))
    comentario: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    lineas: Mapped[list[SolicitudLinea]] = relationship(
        order_by="SolicitudLinea.orden", lazy="selectin"
    )


class SolicitudLinea(UUIDMixin, Base):
    __tablename__ = "solicitud_lineas"
    __table_args__ = (
        Index("ix_solicitud_lineas_id_version", "id_version"),
        Index("ix_solicitud_lineas_id_producto", "id_producto"),
    )

    id_version: Mapped[uuid.UUID] = mapped_column(ForeignKey("solicitud_versiones.id"))
    orden: Mapped[int] = mapped_column(Integer)
    grupo: Mapped[int] = mapped_column(Integer)
    id_producto: Mapped[uuid.UUID] = mapped_column(ForeignKey("productos.id"))
    id_lote: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lotes.id"))
    cantidad: Mapped[int] = mapped_column(Integer)
    unidad_presentacion: Mapped[str | None] = mapped_column(String(20))
    cantidad_presentacion: Mapped[int | None] = mapped_column(Integer)
    unidades_por_caja: Mapped[int | None] = mapped_column(Integer)
    costo_unitario: Mapped[Decimal | None] = mapped_column(Numeric(14, 4))
    costo_total: Mapped[Decimal | None] = mapped_column(Numeric(14, 4))
    fecha_vencimiento: Mapped[date | None] = mapped_column(Date)
    descripcion: Mapped[str | None] = mapped_column(Text)
    motivo: Mapped[str | None] = mapped_column(String(500))
    id_despacho_linea: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("despacho_lineas.id"))
    producto_nombre: Mapped[str | None] = mapped_column(Text)
    identificador_linea: Mapped[str | None] = mapped_column(String(100))
    cantidad_grupo: Mapped[int | None] = mapped_column(Integer)
    cantidad_solicitada: Mapped[int | None] = mapped_column(Integer)
    manual: Mapped[bool | None] = mapped_column(Boolean)
    permitir_vencido: Mapped[bool | None] = mapped_column(Boolean)
    expira_en: Mapped[float | None] = mapped_column(Float)
    costo_unitario_original: Mapped[Decimal | None] = mapped_column(Numeric())
    costo_total_original: Mapped[Decimal | None] = mapped_column(Numeric())
