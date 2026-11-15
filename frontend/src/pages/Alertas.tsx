import { useCursorList } from "@/lib/useCursorList";
import { Button } from "@/components/ui/Button";
import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Clock, CheckCircle, RefreshCw, Check, X } from "lucide-react";
import * as Tabs from "@radix-ui/react-tabs";
import { api, ApiError } from "@/lib/api";
import { useAlertStore } from "@/stores/alertStore";
import { useAuthStore } from "@/stores/authStore";
import { currency, formatDateTime, lotLabel, type LotLabelData } from "@/lib/formatters";
import { toast } from "@/components/ui/Toast";

import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusChip, tipoMovimientoChip } from "@/components/ui/StatusChip";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import * as Dialog from "@radix-ui/react-dialog";
import { ReturnDialog } from "@/components/solicitudes/ReturnDialog";

type Alert = {
  id: string; tipo: string; estado: string; severidad: string; archivada: boolean;
  autoaprobada: boolean;
  comentarioDevolucion?: string | null;
  requiereAccion: boolean; leida: boolean; productoNombre: string | null;
  solicitanteNombre: string | null; detalle: string; createdAt: string; motivoResolucion: string | null;
};
type AlertPage = { data: Alert[]; meta: { unreadCount: number; total: number; nextCursor: string | null } };
type PreviewLot = LotLabelData & { cantidad: number; costoUnitario: string };
type Detail = {
  lineas: { lineId: string; productoNombre: string; presentacion: string; cantidadPresentacion: number; cantidad: number; costoUnitario: string; totalCosto: string; bajoMinimo: boolean }[];
  solicitante: { id: string; nombre: string | null }; createdAt: string; esperaSegundos: number; totalCosto: string;
  motivo?: string | null; detalle?: string | null;
  previewDisponible: boolean;
  preview: { lines: { lineId: string; productoNombre: string; cambio: boolean; faltante: number; lotesOriginales: PreviewLot[]; lotesActuales: PreviewLot[] }[]; ejecutable: boolean; totalCosto: string } | null;
};
function RequestDetail({ id }: { id: string }) {
  const query = useQuery({ queryKey: ["request-detail", id], queryFn: () => api.get<{ data: Detail }>(`/alerts/${id}/detail`) });
  const d = query.data?.data;
  return <div className="mt-3 space-y-3">
    {d && <p className="text-xs">Solicitó: {d.solicitante.nombre ?? "—"} · {formatDateTime(d.createdAt)} · Espera: {Math.floor(d.esperaSegundos / 3600)} horas · Total: {currency(d.totalCosto)}</p>}
    {d?.motivo && <p>Motivo: {d.motivo}{d.detalle ? ` · ${d.detalle}` : ""}</p>}
    <DataTable rows={d?.lineas ?? []} rowKey={r => r.lineId} loading={query.isPending} error={query.error} onRetry={() => void query.refetch()} empty={<EmptyState title="Sin líneas" />} columns={[
      { id: "producto", header: "Producto", priority: "primary", cell: r => r.productoNombre },
      { id: "presentacion", header: "Presentación", priority: "secondary", cell: r => `${r.cantidadPresentacion} ${r.presentacion === "caja" ? (r.cantidadPresentacion === 1 ? "caja" : "cajas") : (r.cantidadPresentacion === 1 ? "unidad" : "unidades")}` },
      { id: "unidades", header: "Unidades", priority: "secondary", cell: r => r.cantidad },
      { id: "costo", header: "Costo unitario", priority: "detail", cell: r => currency(r.costoUnitario) },
      { id: "total", header: "Total", priority: "secondary", cell: r => currency(r.totalCosto) },
      { id: "minimo", header: "Stock", priority: "secondary", cell: r => r.bajoMinimo ? <StatusChip variant="warning" label="Quedará bajo el mínimo" /> : "—" },
    ]} />
    {d?.preview && <p className="text-xs">{d.preview.ejecutable ? "Disponible para ejecutar" : "Stock insuficiente"} · Costo actual: {currency(d.preview.totalCosto)}</p>}
    {d?.preview?.lines.filter(l => l.cambio || l.faltante).map(l => <div key={l.lineId} className="text-xs text-orange-700"><p>{l.productoNombre}: se reasignarán los lotes. Faltante: {l.faltante}</p><p>Lotes originales: {l.lotesOriginales.map(lot => `${lotLabel(lot)}: ${lot.cantidad} unidades a ${currency(lot.costoUnitario)}`).join("; ") || "Ninguno"}</p><p>Lotes actuales: {l.lotesActuales.map(lot => `${lotLabel(lot)}: ${lot.cantidad} unidades a ${currency(lot.costoUnitario)}`).join("; ") || "Ninguno"}</p></div>)}
    {d && !d.previewDisponible && <p role="alert">La vista previa de lotes aún no está disponible.</p>}
  </div>;
}

const TIPO_OPTIONS = [
  { value: "", label: "Todas" },
  { value: "STOCK_MINIMO", label: "Stock" },
  { value: "VENCIMIENTO", label: "Vencimientos" },
  { value: "INGRESO_PENDIENTE", label: "Ingresos" },
  { value: "DESPACHO_PENDIENTE", label: "Despachos" },
  { value: "AJUSTE_PENDIENTE", label: "Ajustes y devoluciones" },
  { value: "AUTOAPROBACION", label: "Autoaprobaciones" },
];

const AUTH_TIPOS = new Set(["INGRESO_PENDIENTE", "DESPACHO_PENDIENTE", "AJUSTE_PENDIENTE"]);

function SeverityIcon({ severidad }: { severidad: string }) {
  if (severidad === "CRITICAL") return <AlertTriangle size={15} className="text-red-500 shrink-0 mt-0.5" />;
  if (severidad === "WARNING") return <Clock size={15} className="text-yellow-500 shrink-0 mt-0.5" />;
  return <CheckCircle size={15} className="text-green-500 shrink-0 mt-0.5" />;
}

function TipoChip({ tipo }: { tipo: string }) {
  if (tipo === "AUTOAPROBACION") return <StatusChip variant="selfApproval" label="Autoaprobación" />;
  if (["AJUSTE", "DEVOLUCION", "AJUSTE_PENDIENTE"].includes(tipo)) return tipoMovimientoChip(tipo);
  const styles: Record<string, string> = {
    STOCK_MINIMO: "bg-orange-50 text-orange-700",
    VENCIMIENTO: "bg-red-50 text-red-600",
    INGRESO_PENDIENTE: "bg-green-50 text-green-700",
    DESPACHO_PENDIENTE: "bg-teal-50 text-teal-700",
  };
  const labels: Record<string, string> = {
    STOCK_MINIMO: "Stock mínimo",
    VENCIMIENTO: "Vencimiento",
    INGRESO_PENDIENTE: "Ingreso pendiente",
    DESPACHO_PENDIENTE: "Despacho pendiente",
  };
  return (
    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full ${styles[tipo] ?? "bg-gray-100 text-gray-500"}`}>
      {labels[tipo] ?? tipo}
    </span>
  );
}

function EstadoChip({ estado }: { estado: string }) {
  const styles: Record<string, string> = {
    PENDIENTE: "bg-gray-100 text-gray-500",
    APROBADA: "bg-green-100 text-green-700",
    RECHAZADA: "bg-red-100 text-red-700",
    DEVUELTA: "bg-amber-100 text-amber-900",
    RESUELTA: "bg-gray-100 text-gray-500",
  };
  const labels: Record<string, string> = {
    PENDIENTE: "Pendiente",
    APROBADA: "Aprobada",
    RECHAZADA: "Rechazada",
    DEVUELTA: "Devuelta para corrección",
    RESUELTA: "Resuelta",
    CANCELADA: "Cancelada",
    VENCIDA: "Vencida",
  };
  return (
    <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${styles[estado] ?? "bg-gray-100 text-gray-500"}`}>
      {labels[estado] ?? estado}
    </span>
  );
}

function AlertRow({
  a,
  onMarkRead,
  onApprove,
  onReject,
  onReturn,
  actionPending,
}: {
  a: Alert;
  onMarkRead?: () => void;
  onApprove?: () => void;
  onReject?: () => void;
  onReturn?: () => void;
  actionPending?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const isAuth = AUTH_TIPOS.has(a.tipo);
  const isArchived = Boolean(a.archivada);
  const requiresAction = Boolean(a.requiereAccion);

  return (
    <div className={`flex flex-wrap items-start gap-3 px-3 sm:px-5 py-4 transition-colors ${isArchived ? "bg-gray-50" : "hover:bg-gray-50"}`}>
      <SeverityIcon severidad={a.severidad} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-sm font-medium text-gray-800">
            {a.productoNombre ?? "Sistema"}
          </p>
          <TipoChip tipo={a.tipo} />
          {a.autoaprobada && <StatusChip variant="selfApproval" label="Autoaprobada" />}
          {a.solicitanteNombre && (
            <span className="text-[10px] text-gray-400">por {a.solicitanteNombre}</span>
          )}
        </div>
        <p className="text-xs text-gray-600 mt-0.5 whitespace-pre-wrap break-words">{a.detalle}</p>
        <p className="text-[11px] text-gray-400 mt-1">{formatDateTime(a.createdAt)}</p>
        {isAuth && <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-xs underline">{expanded ? "Ocultar detalle" : "Ver detalle"}</button>}
        {expanded && <RequestDetail id={a.id} />}
        {a.motivoResolucion && <p className="text-xs">Motivo: {a.motivoResolucion}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:max-w-full">
        {isArchived ? (
          <EstadoChip estado={a.estado} />
        ) : isAuth && requiresAction ? (
          <>
            <button
              onClick={onApprove}
              disabled={actionPending}
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 flex items-center gap-1 text-[11px] font-medium bg-green-700 hover:bg-green-800 text-white px-2.5 py-1 rounded-btn transition-colors disabled:opacity-50"
            >
              <Check size={11} />
              Aprobar
            </button>
            <button
              onClick={onReject}
              disabled={actionPending}
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 flex items-center gap-1 text-[11px] font-medium border border-red-200 text-red-600 hover:bg-red-50 px-2.5 py-1 rounded-btn transition-colors disabled:opacity-50"
            >
              <X size={11} />
              Rechazar
            </button>
            <button onClick={onReturn} disabled={actionPending} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-[11px] font-medium border border-amber-300 text-amber-900 bg-amber-50 px-2.5 py-1 rounded-btn disabled:opacity-50">Devolver para corrección</button>
          </>
        ) : !a.leida && onMarkRead ? (
          <button onClick={onMarkRead} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-[11px] text-[hsl(var(--primary))] hover:underline">
            Marcar leída
          </button>
        ) : null}
      </div>
    </div>
  );
}

export default function Alertas() {
  const qc = useQueryClient();
  const userId = useAuthStore(s => s.user?.id);
  const { setUnreadCount } = useAlertStore();
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [returnId, setReturnId] = useState<string | null>(null);
  const [approveId, setApproveId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const approvalPreview = useQuery({ queryKey: ["request-detail", approveId], queryFn: () => api.get<{ data: Detail }>(`/alerts/${approveId}/detail`), enabled: !!approveId });
  const [tipo, setTipo] = useState("");
  const [soloNoLeidas, setSoloNoLeidas] = useState(false);

  const buildParams = (archived: boolean) => {
    const p = new URLSearchParams({ limit: "50" });
    if (tipo) p.set("tipo", tipo);
    if (soloNoLeidas && !archived) p.set("status", "unread");
    if (archived) p.set("archived", "true");
    return p.toString();
  };

  const activeQuery = useCursorList<Alert>(["alerts", "active", tipo, soloNoLeidas], `/alerts?${buildParams(false)}`, data => data, true, 30_000);
  const archivedQuery = useCursorList<Alert>(["alerts", "archived", tipo], `/alerts?${buildParams(true)}`, data => data);
  const counts = useQuery({
    queryKey: ["alerts", "header-counts"],
    queryFn: async () => {
      const pages = await Promise.all(["", ...AUTH_TIPOS].map(tipo => api.get<AlertPage>(`/alerts?${new URLSearchParams({ limit: "1", ...(tipo ? { tipo } : {}) })}`)));
      return { total: pages[0].meta.total, pending: pages.slice(1).reduce((sum, page) => sum + page.meta.total, 0), unread: pages[0].meta.unreadCount };
    },
    refetchInterval: 30_000,
  });
  const { isLoading: loadingActive, isFetching, error: activeError } = activeQuery;
  const { isLoading: loadingArchived, error: archivedError } = archivedQuery;
  const refetch = () => qc.invalidateQueries({ queryKey: ["alerts"] });

  const markRead = useMutation({
    mutationFn: (id: string) => api.post(`/alerts/${id}/read`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["alerts"] }),
  });

  const markAllRead = useMutation({
    mutationFn: () => api.post("/alerts/mark-all-read"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["alerts"] }),
  });

  const approveMut = useMutation({
    mutationFn: (id: string) => api.post(`/alerts/${id}/approve`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["alerts"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["reports"] });
      setApproveId(null);
      toast.success("Solicitud aprobada y ejecutada");
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.problem.detail : "Error al aprobar"),
  });

  const rejectMut = useMutation({
    mutationFn: (id: string) => api.post(`/alerts/${id}/reject`, { motivo: reason.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["alerts"] });
      setRejectId(null);
      setReason("");
      toast.info("Solicitud rechazada");
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.problem.detail : "Error al rechazar"),
  });

  const runEvaluation = useMutation({
    mutationFn: () => api.post("/alerts/evaluate"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["alerts"] }),
  });

  useEffect(() => {
    if (counts.data) setUnreadCount(counts.data.unread);
  }, [counts.data, setUnreadCount]);

  const active = activeQuery.rows;
  const archived = archivedQuery.rows;
  const activeTotal = activeQuery.first?.meta.total;
  const archivedTotal = archivedQuery.first?.meta.total;
  const unread = counts.data?.unread;
  const pendingAuth = counts.data?.pending;
  const unreadNonAuth = counts.data ? counts.data.total - counts.data.pending : 0;
  const continuation = (query: typeof activeQuery) => <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-gray-600">
    <span role="status">{query.rows.length} de {query.first?.meta.total ?? "—"}</span>
    {query.isError && <Button variant="outline" onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}>Reintentar</Button>}
    {query.hasNextPage && <Button variant="outline" loading={query.isFetchingNextPage} onClick={query.tableProps.onLoadMore}>Cargar más</Button>}
  </div>;

  return (
    <div className="space-y-4">
      {returnId && <ReturnDialog alertId={returnId} onClose={() => setReturnId(null)} />}
      <Modal open={!!rejectId} onClose={() => setRejectId(null)} onSubmit={event => { event.preventDefault(); if (rejectId && reason.trim()) rejectMut.mutate(rejectId); }}>
        <ModalHeader><Dialog.Title>Rechazar solicitud</Dialog.Title><Dialog.Description>Indica el motivo para el solicitante.</Dialog.Description></ModalHeader>
        <ModalBody><label htmlFor="reject-reason">Motivo obligatorio</label><textarea id="reject-reason" maxLength={500} required value={reason} onChange={e => setReason(e.target.value)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm block w-full border p-3" /></ModalBody>
        <ModalFooter><button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" type="button" onClick={() => setRejectId(null)}>Volver</button><button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" type="submit" disabled={!reason.trim() || rejectMut.isPending}>Confirmar rechazo</button></ModalFooter>
      </Modal>
      <Modal open={!!approveId} onClose={() => setApproveId(null)}>
        <ModalHeader><Dialog.Title>Aprobar solicitud</Dialog.Title><Dialog.Description>Revisa los cambios antes de ejecutar la operación. La disponibilidad se valida nuevamente al aprobar.{userId && approvalPreview.data?.data.solicitante.id === userId && <span className="mt-2 block font-medium text-amber-900">Estás aprobando tu propia solicitud; quedará marcada como autoaprobada.</span>}</Dialog.Description></ModalHeader>
        <ModalBody>{approveId && <RequestDetail id={approveId} />}</ModalBody>
        <ModalFooter><button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => setApproveId(null)}>Volver</button><button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" disabled={approvalPreview.isPending || !!approvalPreview.error || approvalPreview.data?.data.previewDisponible === false || approvalPreview.data?.data.preview?.ejecutable === false || approveMut.isPending} onClick={() => approveId && approveMut.mutate(approveId)}>Confirmar aprobación</button></ModalFooter>
      </Modal>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-800">Alertas</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            {unread !== undefined && unread > 0 && `${unread} sin leer`}
            {unread !== undefined && unread > 0 && pendingAuth !== undefined && pendingAuth > 0 && " · "}
            {pendingAuth !== undefined && pendingAuth > 0 && (
              <span className="text-orange-700 font-medium">{pendingAuth} esperan autorización</span>
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => runEvaluation.mutate()}
            disabled={runEvaluation.isPending}
            className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-700 border border-gray-200 rounded-btn px-3 py-1.5 transition-colors disabled:opacity-50"
          >
            <RefreshCw size={12} className={runEvaluation.isPending ? "animate-spin" : ""} />
            Evaluar
          </button>
          <button
            onClick={() => markAllRead.mutate()}
            disabled={markAllRead.isPending || unreadNonAuth === 0}
            className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-xs text-[hsl(var(--primary))] hover:underline font-medium disabled:opacity-40"
          >
            Marcar todas leídas
          </button>
        </div>
      </div>

      {/* Tipo filters */}
      <div className="bg-white rounded-card px-4 py-3 shadow-sm border border-gray-100 flex flex-wrap gap-3 items-center">
        <div className="flex flex-wrap gap-1">
          {TIPO_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setTipo(opt.value)}
              className={`pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-3 py-1.5 text-xs font-medium rounded-btn transition-colors ${
                tipo === opt.value
                  ? "bg-[hsl(var(--primary))] text-white"
                  : "text-gray-600 hover:bg-gray-100"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
          <input type="checkbox" checked={soloNoLeidas} onChange={(e) => setSoloNoLeidas(e.target.checked)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm rounded" />
          Solo no leídas
        </label>
        <button
          onClick={() => refetch()}
          aria-label="Actualizar alertas"
          title="Actualizar alertas"
          className={`pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-gray-400 hover:text-gray-600 transition-colors ${isFetching ? "animate-spin" : ""}`}
        >
          <RefreshCw size={13} />
        </button>
      </div>

      {(activeError || archivedError || counts.error) && <p role="alert" className="text-red-700">{(activeError || archivedError || counts.error) instanceof ApiError ? ((activeError || archivedError || counts.error) as ApiError).problem.detail : "No se pudieron cargar las alertas."}</p>}
      {/* Tabs */}
      <Tabs.Root defaultValue="active">
        <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
          <Tabs.List className="flex gap-0 px-4 border-b border-gray-100">
            <Tabs.Trigger
              value="active"
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-3 text-sm font-medium border-b-2 -mb-px transition-colors data-[state=active]:border-[hsl(var(--primary))] data-[state=active]:text-[hsl(var(--primary))] border-transparent text-gray-500 hover:text-gray-700"
            >
              Activas
              {activeTotal !== undefined && (
                <span className="ml-2 text-[10px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded-full font-medium">
                  {activeTotal}
                </span>
              )}
            </Tabs.Trigger>
            <Tabs.Trigger
              value="archived"
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-3 text-sm font-medium border-b-2 -mb-px transition-colors data-[state=active]:border-[hsl(var(--primary))] data-[state=active]:text-[hsl(var(--primary))] border-transparent text-gray-500 hover:text-gray-700"
            >
              Archivadas
              {archivedTotal !== undefined && (
                <span className="ml-2 text-[10px] bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded-full font-medium">
                  {archivedTotal}
                </span>
              )}
            </Tabs.Trigger>
          </Tabs.List>

          <Tabs.Content value="active" className="divide-y divide-gray-50">
            {loadingActive ? (
              <p className="px-5 py-10 text-center text-sm text-gray-400">Cargando...</p>
            ) : activeError && active.length === 0 ? null : active.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <CheckCircle size={32} className="text-green-400 mx-auto mb-2" />
                <p className="text-sm text-gray-400">Sin alertas activas</p>
              </div>
            ) : active.map((a: Alert) => (
              <AlertRow
                key={a.id}
                a={a}
                onMarkRead={() => markRead.mutate(a.id)}
                onApprove={() => setApproveId(a.id)}
                onReject={() => { setReason(""); setRejectId(a.id); }}
                onReturn={() => setReturnId(a.id)}
                actionPending={approveMut.isPending || rejectMut.isPending}
              />
            ))}
            {continuation(activeQuery)}
          </Tabs.Content>

          <Tabs.Content value="archived" className="divide-y divide-gray-50">
            {loadingArchived ? (
              <p className="px-5 py-10 text-center text-sm text-gray-400">Cargando...</p>
            ) : archivedError && archived.length === 0 ? null : archived.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-gray-400">Sin alertas archivadas</p>
            ) : archived.map((a: Alert) => (
              <AlertRow key={a.id} a={a} />
            ))}
            {continuation(archivedQuery)}
          </Tabs.Content>
        </div>
      </Tabs.Root>
    </div>
  );
}
