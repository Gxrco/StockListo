import { useState } from "react";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import * as Dialog from "@radix-ui/react-dialog";
import { toast } from "@/components/ui/Toast";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { currency, formatDateTime } from "@/lib/formatters";
import { StatusChip, tipoMovimientoChip } from "@/components/ui/StatusChip";
import { CorrectionDialog } from "@/components/solicitudes/CorrectionDialog";

type Solicitud = {
  id: string;
  tipo: "INGRESO_PENDIENTE" | "DESPACHO_PENDIENTE" | "AJUSTE_PENDIENTE";
  estado: "PENDIENTE" | "DEVUELTA" | "APROBADA" | "RECHAZADA" | "CANCELADA" | "VENCIDA";
  solicitudId?: string;
  comentarioDevolucion?: string | null;
  autoaprobada: boolean;
  createdAt: string;
  productoNombre: string | null;
  detalle: string;
  totalUnidades: number | null;
  totalCosto: string | null;
  resolutorNombre: string | null;
  fechaResolucion: string | null;
  motivoResolucion: string | null;
};
type Page = { data: Solicitud[]; meta: { limit: number; nextCursor: string | null } };
const estados = {
  PENDIENTE: { variant: "warning", label: "Pendiente" },
  DEVUELTA: { variant: "selfApproval", label: "Devuelta para corrección" },
  APROBADA: { variant: "success", label: "Aprobada" },
  RECHAZADA: { variant: "critical", label: "Rechazada" },
  CANCELADA: { variant: "neutral", label: "Cancelada" },
  VENCIDA: { variant: "neutral", label: "Vencida" },
} as const;

export default function MisSolicitudes() {
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [correctionId, setCorrectionId] = useState<string | null>(null);
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: (id: string) => api.post(`/alerts/${id}/cancel`),
    onSuccess: () => { setCancelId(null); void qc.invalidateQueries({ queryKey: ["alerts"] }); toast.success("Solicitud cancelada"); },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.problem.detail : "No se pudo cancelar la solicitud."),
  });
  const query = useInfiniteQuery({
    queryKey: ["alerts", "mine"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api.get<Page>(`/alerts/mine?limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    getNextPageParam: (page) => page.meta.nextCursor ?? undefined,
    refetchInterval: 30_000,
  });
  const rows = query.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-gray-800">Mis solicitudes</h1>
          <p className="text-xs text-gray-500 mt-1">Consulta el estado de tus ingresos, despachos, ajustes y devoluciones.</p>
        </div>
        <button onClick={() => void query.refetch()} disabled={query.isFetching} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-sm text-green-700 disabled:opacity-50">Actualizar</button>
      </div>
      {query.isError && (
        <div role="alert" className="rounded-card border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <p>{query.error instanceof ApiError ? query.error.problem.detail : "No se pudieron cargar las solicitudes."}</p>
          <button onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 mt-2 underline">Reintentar</button>
        </div>
      )}
      <div className="bg-white rounded-card border border-gray-100 shadow-sm overflow-hidden">
        <DataTable rows={rows} rowKey={r => r.id} loading={query.isPending} error={query.isFetchNextPageError ? null : query.error} onRetry={() => void query.refetch()} empty={<EmptyState title="Aún no has enviado solicitudes" />} columns={[
          { id: "fecha", header: "Fecha", priority: "primary", cell: r => formatDateTime(r.createdAt) },
          { id: "operacion", header: "Operación", priority: "secondary", cell: r => r.tipo === "AJUSTE_PENDIENTE" ? tipoMovimientoChip(r.tipo) : r.tipo === "INGRESO_PENDIENTE" ? "Ingreso" : "Despacho" },
          { id: "detalle", header: "Productos y detalle", priority: "primary", cell: r => <><p>{r.productoNombre ?? "Sin resumen de productos"}</p><p className="text-xs">{r.detalle}</p></> },
          { id: "unidades", header: "Unidades", priority: "secondary", cell: r => r.totalUnidades ?? "—" },
          { id: "costo", header: "Costo total", priority: "detail", cell: r => r.totalCosto !== null ? currency(r.totalCosto) : "—" },
          { id: "estado", header: "Estado", priority: "secondary", cell: r => <div className="flex flex-wrap gap-2"><StatusChip {...estados[r.estado]} />{r.autoaprobada && <StatusChip variant="selfApproval" label="Autoaprobada" />}</div> },
          { id: "resolucion", header: "Resolución / corrección", priority: "detail", cell: r => <><p>{r.resolutorNombre ?? "—"}</p>{r.fechaResolucion && <p>{formatDateTime(r.fechaResolucion)}</p>}{r.motivoResolucion && <p>Motivo: {r.motivoResolucion}</p>}{r.estado === "DEVUELTA" && <p className="max-w-80 whitespace-pre-wrap break-words text-amber-900">Comentario del administrador: {r.comentarioDevolucion}</p>}</> },
          { id: "acciones", header: "Acciones", priority: "secondary", cell: r => r.estado === "DEVUELTA" && r.solicitudId ? <button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => setCorrectionId(r.solicitudId!)}>Corregir</button> : r.estado === "PENDIENTE" ? <button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => setCancelId(r.id)}>Cancelar</button> : "—" },
        ]} />
      </div>
      {correctionId && <CorrectionDialog key={correctionId} id={correctionId} onClose={() => setCorrectionId(null)} />}
      <Modal open={!!cancelId} onClose={() => setCancelId(null)}>
        <ModalHeader><Dialog.Title>Cancelar solicitud</Dialog.Title><Dialog.Description>Esta solicitud ya no podrá aprobarse.</Dialog.Description></ModalHeader>
        <ModalBody>¿Deseas cancelar tu solicitud pendiente?</ModalBody>
        <ModalFooter><button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => setCancelId(null)}>Volver</button><button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" disabled={cancel.isPending} onClick={() => cancelId && cancel.mutate(cancelId)}>Confirmar cancelación</button></ModalFooter>
      </Modal>
      {query.hasNextPage && <button onClick={() => void query.fetchNextPage()} disabled={query.isFetching} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-sm text-green-700 disabled:opacity-50">{query.isFetchingNextPage ? "Cargando..." : "Cargar más"}</button>}
    </div>
  );
}
