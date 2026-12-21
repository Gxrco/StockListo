import { Skeleton } from "@/components/ui/Skeleton";
import { gsap, useGSAP, motionAllowed } from "@/lib/motion";
import { SlidingIndicator } from "@/components/ui/SlidingIndicator";
import { useCursorList } from "@/lib/useCursorList";
import { Button } from "@/components/ui/Button";
import { useState, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Clock, CheckCircle, RefreshCw } from "lucide-react";
import * as Tabs from "@radix-ui/react-tabs";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/components/ui/Toast";
import { useAlertStore } from "@/stores/alertStore";
import { formatDateTime } from "@/lib/formatters";
import { Link, useNavigate } from "react-router-dom";

import { StatusChip, tipoMovimientoChip } from "@/components/ui/StatusChip";

type Alert = {
  id: string; tipo: string; estado: string; severidad: string; archivada: boolean;
  autoaprobada: boolean;
  comentarioDevolucion?: string | null;
  solicitudId: string | null;
  solicitudReferencia?: string | null; productosCount?: number | null; totalUnidades?: number | null;
  requiereAccion: boolean; leida: boolean; productoId?: string | null; productoNombre: string | null;
  solicitanteNombre: string | null; detalle: string; createdAt: string; motivoResolucion: string | null;
};
type AlertPage = { data: Alert[]; meta: { unreadCount: number; total: number; nextCursor: string | null } };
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

// A request can carry dozens of products: summarise it and leave the lines to the review panel.
export function requestSummary(a: Pick<Alert, "productoNombre" | "productosCount" | "totalUnidades">): string {
  const count = a.productosCount ?? 0;
  const products = count === 1 && a.productoNombre ? a.productoNombre : count > 1 ? `${count} productos` : null;
  const units = a.totalUnidades != null ? `${a.totalUnidades} uds.` : null;
  return [products, units].filter(Boolean).join(" · ") || "Abre la solicitud para ver el detalle.";
}

function AlertRow({ a, onMarkRead }: { a: Alert; onMarkRead?: () => void }) {
  const navigate = useNavigate();
  const isAuth = AUTH_TIPOS.has(a.tipo);
  const isArchived = Boolean(a.archivada);
  const read = !isAuth && !isArchived && a.leida;
  // Low stock leads to the product; expiry leads straight to its lots.
  const productPath = !isAuth && a.productoId && a.productoNombre
    ? `/inventario?${new URLSearchParams({ q: a.productoNombre, ...(a.tipo === "VENCIMIENTO" ? { lotes: a.productoId } : {}) })}` : null;

  return (
    <div className={`flex flex-wrap items-start gap-3 px-3 sm:px-5 py-4 transition-colors ${isArchived ? "bg-gray-50" : "hover:bg-gray-50"}`}>
      <SeverityIcon severidad={a.severidad} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          {!isAuth && !isArchived && !a.leida && <span className="h-2 w-2 shrink-0 rounded-full bg-[hsl(var(--primary))]"><span className="sr-only">Sin leer</span></span>}
          <p className={`text-sm ${read ? "text-gray-600" : "font-medium text-gray-800"}`}>
            {isAuth ? a.solicitudReferencia ?? "Solicitud" : a.productoNombre ?? "Sistema"}
          </p>
          <TipoChip tipo={a.tipo} />
          {a.autoaprobada && <StatusChip variant="selfApproval" label="Autoaprobada" />}
          {a.solicitanteNombre && (
            <span className="text-[10px] text-gray-400">por {a.solicitanteNombre}</span>
          )}
        </div>
        {isAuth
          ? <p className="text-xs text-gray-600 mt-0.5 break-words">{requestSummary(a)}</p>
          : <p className="text-xs text-gray-600 mt-0.5 whitespace-pre-wrap break-words">{a.detalle}</p>}
        <p className="text-[11px] text-gray-400 mt-1">{formatDateTime(a.createdAt)}</p>
        {a.motivoResolucion && <p className="text-xs">Motivo: {a.motivoResolucion}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:max-w-full">
        {isAuth && a.solicitudId && <Button variant="outline" size="sm" onClick={() => navigate(`/solicitudes?id=${a.solicitudId}`)}>Revisar solicitud</Button>}
        {productPath && !isArchived && <Link to={productPath} className="inline-flex h-8 items-center rounded-btn border border-[hsl(var(--border))] bg-white px-3 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 pointer-coarse:min-h-11">{a.tipo === "VENCIMIENTO" ? "Ver lotes" : "Ver producto"}</Link>}
        {isArchived ? <EstadoChip estado={a.estado} /> : !isAuth && !a.leida && onMarkRead ? (
          <button onClick={onMarkRead} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-[11px] text-[hsl(var(--primary))] hover:underline">Marcar leída</button>
        ) : read ? <span className="text-[11px] text-gray-500">Leída</span> : null}
      </div>
    </div>
  );
}

function RefreshIcon({ revision, size }: { revision: number; size: number }) {
  const icon = useRef<SVGSVGElement>(null);
  useGSAP(() => {
    if (revision && motionAllowed()) gsap.fromTo(icon.current, { rotation: 0 }, { rotation: 360, duration: 0.5, ease: "power2.out", clearProps: "all" });
  }, { scope: icon, dependencies: [revision], revertOnUpdate: true });
  return <RefreshCw ref={icon} size={size} aria-hidden="true" />;
}

export default function Alertas() {
  const [tab, setTab] = useState("active");
  const [refreshRevision, setRefreshRevision] = useState(0);
  const qc = useQueryClient();
  const { setUnreadCount } = useAlertStore();
  const [tipo, setTipo] = useState("");
  const [soloNoLeidas, setSoloNoLeidas] = useState(false);

  // "Todas" is an inbox: once read, a stock or expiry alert only stays under its own type.
  // Pending requests are never marked as read, so none of them is hidden here.
  const conditionTipo = tipo === "STOCK_MINIMO" || tipo === "VENCIMIENTO";
  const onlyUnread = !tipo || (conditionTipo && soloNoLeidas);

  const buildParams = (archived: boolean) => {
    const p = new URLSearchParams({ limit: "50" });
    if (tipo) p.set("tipo", tipo);
    if (onlyUnread && !archived) p.set("status", "unread");
    if (archived) p.set("archived", "true");
    return p.toString();
  };

  const activeQuery = useCursorList<Alert>(["alerts", "active", tipo, onlyUnread], `/alerts?${buildParams(false)}`, data => data, true, 30_000, true);
  const archivedQuery = useCursorList<Alert>(["alerts", "archived", tipo], `/alerts?${buildParams(true)}`, data => data, true, undefined, true);
  const counts = useQuery({
    queryKey: ["alerts", "header-counts"],
    queryFn: async () => {
      const pages = await Promise.all(["", ...AUTH_TIPOS].map(tipo => api.get<AlertPage>(`/alerts?${new URLSearchParams({ limit: "1", ...(tipo ? { tipo } : {}) })}`)));
      return { total: pages[0].meta.total, pending: pages.slice(1).reduce((sum, page) => sum + page.meta.total, 0), unread: pages[0].meta.unreadCount };
    },
    refetchInterval: 30_000,
  });
  const { isLoading: loadingActive, error: activeError } = activeQuery;
  const { isLoading: loadingArchived, error: archivedError } = archivedQuery;
  const refetch = () => qc.invalidateQueries({ queryKey: ["alerts"] });

  const showError = (error: Error) => toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo completar la acción. Intenta de nuevo.");
  const markRead = useMutation({
    onError: showError,
    mutationFn: (id: string) => api.post(`/alerts/${id}/read`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["alerts"] }),
  });

  const markAllRead = useMutation({
    onError: showError,
    mutationFn: () => api.post("/alerts/mark-all-read"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["alerts"] }),
  });

  const runEvaluation = useMutation({
    mutationFn: () => api.post<{ data?: { stockBajo?: number; porVencer?: number } }>("/alerts/evaluate"),
    onSuccess: res => {
      const { stockBajo, porVencer } = res?.data ?? {};
      toast.success(stockBajo === undefined || porVencer === undefined ? "Revisión completada"
        : `Revisión completada: ${stockBajo} con stock bajo, ${porVencer} por vencer`);
      return qc.invalidateQueries({ queryKey: ["alerts"] });
    },
    onError: showError,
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
  const unreadNonAuth = counts.data ? Math.max(0, counts.data.unread - counts.data.pending) : 0;
  const continuation = (query: typeof activeQuery) => (query.rows.length > 0 || query.isError) && <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-gray-600">
    <span role="status">{query.rows.length} de {query.first?.meta.total ?? "—"}</span>
    {query.isError && <Button variant="outline" onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}>Reintentar</Button>}
    {query.hasNextPage && <Button variant="outline" loading={query.isFetchingNextPage} onClick={query.tableProps.onLoadMore}>Cargar más</Button>}
  </div>;

  return (
    <div className="space-y-4">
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
          {(!tipo || conditionTipo) && <p className="text-xs text-gray-500 mt-0.5">{tipo
            ? "Incluye las ya leídas: siguen aquí hasta que se resuelva la causa."
            : "Aquí ves lo que falta por leer o autorizar. Las ya leídas siguen en Stock y Vencimientos hasta que se resuelva la causa."}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => runEvaluation.mutate()}
            disabled={runEvaluation.isPending}
            className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-700 border border-gray-200 rounded-btn px-3 py-1.5 transition-colors disabled:opacity-50"
          >
            <RefreshCw size={12} aria-hidden="true" className={runEvaluation.isPending ? "animate-spin motion-reduce:animate-none" : ""} />
            {runEvaluation.isPending ? "Revisando…" : "Revisar stock ahora"}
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
        <div role="group" aria-label="Filtrar por tipo" className="relative flex flex-wrap gap-1">
          {TIPO_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setTipo(opt.value)}
              aria-pressed={tipo === opt.value}
              className={`relative z-10 pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-3 py-1.5 text-xs font-medium rounded-btn transition-colors ${
                tipo === opt.value
                  ? "text-white"
                  : "text-gray-600 hover:bg-gray-100"
              }`}
            >
              {opt.label}
            </button>
          ))}
          <SlidingIndicator value={tipo} selector='[aria-pressed="true"]' className="rounded-btn bg-[hsl(var(--primary))]" />
        </div>
        {conditionTipo && <label className="ml-auto flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
          <input type="checkbox" checked={soloNoLeidas} onChange={(e) => setSoloNoLeidas(e.target.checked)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm rounded" />
          Solo no leídas
        </label>}
        <button
          onClick={() => { setRefreshRevision(v => v + 1); void refetch(); }}
          aria-label="Actualizar alertas"
          title="Actualizar alertas"
          className={`${conditionTipo ? "" : "ml-auto "}pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-gray-400 hover:text-gray-600 transition-colors`}
        >
          <RefreshIcon revision={refreshRevision} size={13} />
        </button>
      </div>

      {(activeError || archivedError || counts.error) && <p role="alert" className="text-red-700">{(activeError || archivedError || counts.error) instanceof ApiError ? ((activeError || archivedError || counts.error) as ApiError).problem.detail : "No se pudieron cargar las alertas."}</p>}
      {/* Tabs */}
      <Tabs.Root value={tab} onValueChange={setTab}>
        <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
          <Tabs.List className="relative flex gap-0 px-4 border-b border-gray-100">
            <Tabs.Trigger
              value="active"
              className="relative z-10 pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-3 text-sm font-medium transition-colors data-[state=active]:text-[hsl(var(--primary))] border-transparent text-gray-500 hover:text-gray-700"
            >
              {tipo ? "Activas" : "Pendientes"}
              {activeTotal !== undefined && (
                <span className="ml-2 text-[10px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded-full font-medium">
                  {activeTotal}
                </span>
              )}
            </Tabs.Trigger>
            <Tabs.Trigger
              value="archived"
              className="relative z-10 pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-3 text-sm font-medium transition-colors data-[state=active]:text-[hsl(var(--primary))] border-transparent text-gray-500 hover:text-gray-700"
            >
              Archivadas
              {archivedTotal !== undefined && (
                <span className="ml-2 text-[10px] bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded-full font-medium">
                  {archivedTotal}
                </span>
              )}
            </Tabs.Trigger>
          <SlidingIndicator value={tab} selector='[role="tab"][data-state="active"]' variant="underline" className="bg-[hsl(var(--primary))]" /></Tabs.List>

          <Tabs.Content value="active" className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none divide-y divide-gray-50">
            {loadingActive ? (
              <div role="status" aria-label="Cargando alertas" className="space-y-4 p-5">{[0, 1, 2].map(row => <Skeleton key={row} className="h-20 w-full" />)}</div>
            ) : activeError && active.length === 0 ? null : active.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <CheckCircle size={32} className="text-green-400 mx-auto mb-2" />
                <p className="text-sm text-gray-600">{!tipo ? "Estás al día: no hay nada por leer ni autorizar" : onlyUnread ? "Sin alertas por leer" : "Sin alertas activas"}</p>
              </div>
            ) : <div aria-busy={activeQuery.isPlaceholderData} className={`divide-y divide-gray-50 transition-opacity duration-150 ${activeQuery.isPlaceholderData ? "opacity-60" : ""}`}>{active.map((a: Alert) => (
              <AlertRow
                key={a.id}
                a={a}
                onMarkRead={() => markRead.mutate(a.id)}
              />
            ))}</div>}
            {continuation(activeQuery)}
          </Tabs.Content>

          <Tabs.Content value="archived" className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none divide-y divide-gray-50">
            {loadingArchived ? (
              <div role="status" aria-label="Cargando alertas" className="space-y-4 p-5">{[0, 1, 2].map(row => <Skeleton key={row} className="h-20 w-full" />)}</div>
            ) : archivedError && archived.length === 0 ? null : archived.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-gray-400">Sin alertas archivadas</p>
            ) : <div aria-busy={archivedQuery.isPlaceholderData} className={`divide-y divide-gray-50 transition-opacity duration-150 ${archivedQuery.isPlaceholderData ? "opacity-60" : ""}`}>{archived.map((a: Alert) => (
              <AlertRow key={a.id} a={a} />
            ))}</div>}
            {continuation(archivedQuery)}
          </Tabs.Content>
        </div>
      </Tabs.Root>
    </div>
  );
}
