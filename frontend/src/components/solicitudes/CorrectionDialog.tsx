import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { Modal, ModalHeader, ModalBody, ModalTitle, ModalDescription } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { IngressWizardDialog } from "@/components/ingress/IngressWizardDialog";
import { DispatchRequestEditor } from "@/components/dispatch/DispatchRequestEditor";
import { AdjustmentForm } from "@/components/inventory/AdjustmentForm";
import type { SolicitudDetail } from "./types";

interface Lot { id: string; cantidadActual: number; cantidadInicial: number }
interface Note { lineas: { id: string; cantidadRetornable: number }[] }
export function CorrectionDialog({ id, open = true, onClose }: { id: string; open?: boolean; onClose: () => void }) {
  const query = useQuery({ queryKey: ["solicitud", id], queryFn: () => api.get<{ data: SolicitudDetail }>(`/solicitudes/${id}`), enabled: open, staleTime: 0 });
  const request = query.data?.data;
  const line = request?.versiones.find(v => v.numero === request.versionActual)?.lineas[0];
  const adjustment = request?.tipo === "AJUSTE" || request?.tipo === "DEVOLUCION";
  const lots = useQuery({ queryKey: ["lots", line?.productoId, "all"], queryFn: () => api.get<{ data: Lot[] }>(`/products/${line?.productoId}/lots?include=all`), enabled: open && !!line && adjustment });
  const note = useQuery({ queryKey: ["correction-note", request?.despachoId], queryFn: () => api.get<{ data: Note }>(`/despachos/${request?.despachoId}`), enabled: open && request?.tipo === "DEVOLUCION" && !!request.despachoId });
  const lot = lots.data?.data.find(l => l.id === line?.loteId);
  if (request?.estado === "DEVUELTA" && request.tipo === "INGRESO") return <IngressWizardDialog key={id} open={open} onClose={onClose} correction={request} />;
  if (request?.estado === "DEVUELTA" && request.tipo === "DESPACHO") return <DispatchRequestEditor key={id} open={open} request={request} onClose={onClose} />;
  const error = query.error || lots.error || note.error;
  const loading = query.isPending || (adjustment && lots.isPending) || (request?.tipo === "DEVOLUCION" && note.isPending);
  if (!error && !loading && request?.estado === "DEVUELTA" && lot && line) return (
          <AdjustmentForm open={open} lot={lot} writeOff={false} onClose={onClose} intro={<><p className="rounded-card bg-amber-50 p-3 text-sm text-amber-900 break-words">Comentario del administrador: {request.comentarioDevolucion}</p><p className="break-words">{line.productoNombre} · Lote {line.loteNombre ?? line.loteId}</p></>} correction={{ solicitudId: id, tipo: request.tipo === "DEVOLUCION" ? "DEVOLUCION" : "AJUSTE", cantidad: line.cantidad, motivo: line.motivo ?? "", detalle: line.descripcion ?? "", despachoId: request.despachoId ?? undefined, lineaId: line.despachoLineaId ?? undefined, cantidadRetornable: note.data?.data.lineas.find(l => l.id === line.despachoLineaId)?.cantidadRetornable }} />
  );
  return <Modal open={open} onClose={onClose}>
    <ModalHeader><ModalTitle>Corregir solicitud</ModalTitle><ModalDescription>Envía una nueva versión para autorización.</ModalDescription></ModalHeader>
    <ModalBody className="min-w-0 space-y-4">
      {error ? <div role="alert"><p>{error instanceof ApiError ? error.problem.detail : "No se pudo cargar la solicitud."}</p><Button onClick={() => { void query.refetch(); if (adjustment) void lots.refetch(); if (request?.tipo === "DEVOLUCION") void note.refetch(); }}>Reintentar</Button></div>
        : loading ? <Skeleton className="h-48" />
        : request?.estado !== "DEVUELTA" ? <p role="alert">Solo se puede corregir una solicitud devuelta.</p>
        : !lot || !line ? <p role="alert">El lote ya no está disponible.</p>
        : null}
    </ModalBody>
  </Modal>;
}
