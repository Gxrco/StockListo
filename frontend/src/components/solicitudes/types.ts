export interface SolicitudLinea {
  id: string;
  orden: number;
  grupo: number;
  productoId: string;
  productoNombre: string | null;
  loteId: string | null;
  loteNombre: string | null;
  cantidad: number;
  unidadPresentacion: string | null;
  cantidadPresentacion: number | null;
  unidadesPorCaja: number | null;
  costoUnitario: string | null;
  costoTotal: string | null;
  fechaVencimiento: string | null;
  descripcion: string | null;
  motivo: string | null;
  despachoLineaId: string | null;
  cantidadSolicitada?: number | null;
}

export interface SolicitudVersion {
  id: string;
  numero: number;
  usuarioId: string;
  usuarioNombre?: string | null;
  evento?: "VERSION" | "DEVUELTA";
  comentario: string | null;
  createdAt: string;
  lineas: SolicitudLinea[];
}

export interface SolicitudHeader {
  id: string;
  numero: number;
  referencia: string;
  tipo: string;
  estado: string;
  solicitanteId: string;
  solicitanteNombre: string | null;
  resolutorId: string | null;
  resolutorNombre: string | null;
  fechaResolucion: string | null;
  motivoResolucion: string | null;
  proveedorId: string | null;
  numeroFactura: string | null;
  fechaDocumento: string | null;
  despachoId: string | null;
  alertaId: string | null;
  versionActual: number;
  totalUnidades: number;
  totalCosto: string | null;
  destino: string | null;
  observaciones: string | null;
  createdAt: string;
  updatedAt: string;
  autoaprobada?: boolean;
  comentarioDevolucion?: string | null;
}

export interface SolicitudDetail extends SolicitudHeader {
  versiones: SolicitudVersion[];
}

export const solicitudTipos: Record<string, string> = {
  INGRESO: "Ingreso", DESPACHO: "Despacho", AJUSTE: "Ajuste", DEVOLUCION: "Devolución",
};

export const solicitudEstados = {
  PENDIENTE: { variant: "warning", label: "Pendiente" },
  DEVUELTA: { variant: "selfApproval", label: "Devuelta para corrección" },
  APROBADA: { variant: "success", label: "Aprobada" },
  RECHAZADA: { variant: "critical", label: "Rechazada" },
  CANCELADA: { variant: "neutral", label: "Cancelada" },
  VENCIDA: { variant: "neutral", label: "Vencida" },
} as const;

export function solicitudEstado(estado: string) {
  return solicitudEstados[estado as keyof typeof solicitudEstados] ?? { variant: "neutral" as const, label: estado };
}
