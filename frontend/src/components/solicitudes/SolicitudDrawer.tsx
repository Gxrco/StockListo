import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { FileText } from "lucide-react";
import { RequestActions } from "./RequestActions";
import { Modal, ModalHeader, ModalBody, ModalTitle, ModalDescription, ModalFooter } from "@/components/ui/Modal";
import { DataTable } from "@/components/ui/DataTable";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusChip } from "@/components/ui/StatusChip";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { api, ApiError } from "@/lib/api";
import { currency, decimalMul, formatDate, formatDateTime } from "@/lib/formatters";
import { VersionTimeline } from "./VersionTimeline";
import { solicitudEstado, solicitudTipos, type SolicitudDetail } from "./types";

export function SolicitudDrawer({ id, open = true, onClose, supplierName, authorName }: {
  id: string;
  open?: boolean;
  onClose: () => void;
  supplierName: (id: string) => string;
  authorName: (id: string) => string;
}) {
  const navigate = useNavigate();
  const [selected, setSelected] = useState<number | null>(null);
  const query = useQuery({ queryKey: ["solicitud", id], queryFn: () => api.get<{ data: SolicitudDetail }>(`/solicitudes/${id}`) });
  const detail = query.data?.data;
  const version = detail?.versiones.find(v => v.numero === (selected ?? detail.versionActual));
  const lineas = version?.lineas.slice().sort((a, b) => a.orden - b.orden) ?? [];
  // A single version without comments has no history to tell.
  const history = !!detail && (detail.versiones.length > 1 || detail.versiones.some(v => v.comentario));
  const knownAuthor = (userId: string) => userId === detail?.solicitanteId
    ? detail.solicitanteNombre ?? authorName(userId)
    : userId === detail?.resolutorId ? detail.resolutorNombre ?? authorName(userId) : authorName(userId);
  return <Modal open={open} onClose={onClose}>
    <ModalHeader>
      <ModalTitle>{detail?.referencia ?? "Detalle de solicitud"}</ModalTitle>
      <ModalDescription>Consulta los datos y las versiones de la solicitud.</ModalDescription>
    </ModalHeader>
    <ModalBody className="min-w-0 space-y-6 [&_th]:text-gray-600 [&_.text-gray-400]:text-gray-600 [&_.text-gray-500]:text-gray-600">
      {query.isLoading ? <div role="status" aria-label="Cargando solicitud" className="space-y-4"><Skeleton className="h-24" /><Skeleton className="h-48" /></div>
        : query.error ? <div role="alert" className="text-red-700 space-y-3"><p>{query.error instanceof ApiError ? query.error.problem.detail : "No se pudo cargar la solicitud."}</p><Button variant="outline" onClick={() => void query.refetch()}>Reintentar detalle</Button></div>
        : detail && <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm">{solicitudTipos[detail.tipo] ?? detail.tipo}</span>
            <StatusChip {...solicitudEstado(detail.estado)} />
            {detail.autoaprobada && <StatusChip variant="warning" label="Autoaprobada" />}
          </div>
          {detail.estado === "DEVUELTA" && <p className="rounded-card bg-amber-50 p-3 text-amber-900 whitespace-pre-wrap break-words">Comentario del administrador: {detail.comentarioDevolucion}</p>}
          <dl className="grid min-w-0 grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {([
              ["Solicitante", detail.solicitanteNombre ?? detail.solicitanteId],
              ["Destino", detail.destino],
              ["Proveedor", detail.proveedorId && supplierName(detail.proveedorId)],
              ["Factura", detail.numeroFactura],
              ["Fecha del documento", detail.fechaDocumento && formatDate(detail.fechaDocumento)],
              ["Unidades actuales", String(detail.totalUnidades)],
              ["Costo total actual", detail.totalCosto === null ? null : currency(detail.totalCosto)],
              ["Creada", formatDateTime(detail.createdAt)],
              ["Actualizada", !detail.fechaResolucion && detail.versiones.length > 1 ? formatDateTime(detail.updatedAt) : null],
              ["Resuelta", detail.fechaResolucion && formatDateTime(detail.fechaResolucion)],
              ["Resolutor", detail.resolutorNombre ?? detail.resolutorId],
              ["Motivo de resolución", detail.motivoResolucion],
              ["Observaciones", detail.observaciones],
            ] as [string, string | null | undefined][]).filter(([, value]) => value).map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-gray-600">{label}</dt><dd className="whitespace-pre-wrap break-words font-medium text-gray-800">{value}</dd></div>)}
          </dl>
          {detail.despachoId && <Button variant="outline" onClick={() => navigate(`/despachos/${detail.despachoId}`)}><FileText size={16} aria-hidden="true" />Ver nota de despacho</Button>}
          <div className={history ? "grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]" : "min-w-0"}>
            {history && <VersionTimeline versiones={detail.versiones} selectedNumero={selected ?? detail.versionActual} onSelect={setSelected} authorName={knownAuthor} />}
            <section aria-label="Líneas de la versión" className="min-w-0 space-y-3">
              <h2 className="font-semibold text-gray-800">{version && history ? `Líneas · versión ${version.numero}` : "Líneas"}</h2>
              <DataTable rows={lineas} rowKey={line => line.id}
                empty={<EmptyState title="Esta versión no tiene líneas" />} columns={[
                  { id: "producto", priority: "primary", header: "Producto / lote", cell: l => <><p>{l.productoNombre ?? l.productoId}</p><p className="text-gray-600">{l.loteNombre ?? l.loteId ?? "Sin lote asignado"}</p></> },
                  { id: "cantidad", priority: "secondary", header: "Unidades", cell: l => l.cantidad },
                  { id: "presentacion", priority: "secondary", header: "Presentación", cell: l => <>{l.cantidadPresentacion ?? "—"} {l.unidadPresentacion ?? ""}{l.unidadesPorCaja !== null && <p>{l.unidadesPorCaja} u./caja</p>}</> },
                  { id: "unitario", header: "Costo unitario", cell: l => l.costoUnitario === null ? "—" : currency(l.costoUnitario) },
                  { id: "costo", priority: "secondary", header: "Costo total", cell: l => l.costoTotal !== null ? currency(l.costoTotal) : l.costoUnitario !== null ? currency(decimalMul(l.costoUnitario, l.cantidad)) : "—" },
                  ...(lineas.some(l => l.fechaVencimiento) ? [{ id: "vencimiento", priority: "secondary" as const, header: "Vencimiento", cell: (l: (typeof lineas)[number]) => l.fechaVencimiento ? formatDate(l.fechaVencimiento) : "—" }] : []),
                  ...(lineas.some(l => l.motivo || l.descripcion) ? [{ id: "motivo", priority: "secondary" as const, header: "Motivo / descripción", cell: (l: (typeof lineas)[number]) => <>{l.motivo ?? "—"}<p className="max-w-64 whitespace-pre-wrap break-words">{l.descripcion}</p></> }] : []),
                ]} />
            </section>
          </div>
        </>}
    </ModalBody>
    {detail && <ModalFooter><RequestActions request={detail} panel /></ModalFooter>}
  </Modal>;
}
