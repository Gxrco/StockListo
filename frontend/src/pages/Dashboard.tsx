import { Link } from "react-router-dom";
import { useAuthStore } from "@/stores/authStore";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip,
  ResponsiveContainer, Legend,
} from "recharts";
import { Activity, Bell, CalendarClock, ClipboardList, Package, PackageX, TrendingUp, Truck } from "lucide-react";
import { TopHeroCard } from "@/components/layout/TopHeroCard";
import { StatusChip, stockStatusChip, tipoMovimientoChip } from "@/components/ui/StatusChip";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { api } from "@/lib/api";
import { currency, formatDate, formatDateTime, todayIso } from "@/lib/formatters";
import { solicitudEstado, solicitudTipos, type SolicitudHeader } from "@/components/solicitudes/types";
import { useAlertStore } from "@/stores/alertStore";

import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { gsap, motionAllowed, useGSAP } from "@/lib/motion";

function useKpiEntrance() {
  const scope = useRef<HTMLDivElement>(null);
  useGSAP(() => {
    if (motionAllowed()) gsap.from("[data-kpi]", { y: 12, opacity: 0, duration: 0.35, stagger: 0.05, clearProps: "all" });
  }, { scope });
  return scope;
}

interface Movement {
  id: string;
  fecha: string;
  tipo: string;
  productoNombre: string | null;
  cantidad: number;
  saldo: number | null;
}

const movementColumns: DataTableColumn<Movement>[] = [
  { id: "fecha", header: "Fecha", priority: "primary", cell: m => formatDateTime(m.fecha), compare: (a, b) => a.fecha.localeCompare(b.fecha) },
  { id: "tipo", header: "Tipo", priority: "secondary", cell: m => tipoMovimientoChip(m.tipo), compare: (a, b) => a.tipo.localeCompare(b.tipo) },
  { id: "producto", header: "Producto", priority: "primary", cell: m => m.productoNombre ?? "Producto sin nombre", compare: (a, b) => (a.productoNombre ?? "").localeCompare(b.productoNombre ?? "") },
  { id: "cantidad", header: "Cantidad", priority: "secondary", cell: m => m.cantidad, compare: (a, b) => a.cantidad - b.cantidad },
  { id: "saldo", header: "Saldo", priority: "secondary", cell: m => m.saldo ?? "—", compare: (a, b) => (a.saldo ?? -Infinity) - (b.saldo ?? -Infinity) },
];

interface DashboardData {
  totalProductos: number;
  totalValorInventario: string;
  despachosMes: number;
  alertasNoLeidas: number;
  productosStockBajo: number;
  chartData: Array<{ fecha: string; ingresos: number; despachos: number }>;
}

function KpiCard({
  icon: Icon,
  label,
  value,
  sub,
  tone,
  loading,
  to,
}: {
  icon: React.ElementType;
  label: string;
  value: React.ReactNode;
  loading?: boolean;
  sub?: string;
  tone?: string;
  to: string;
}) {
  return (
    <Link to={to} data-kpi className="app-card block min-h-28 p-5 transition-shadow hover:shadow-md">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon size={16} className={tone ?? "text-[hsl(var(--accent))]"} />
          <p className="truncate text-base font-medium text-gray-900">{label}</p>
        </div>
        {sub && <p className="shrink-0 text-sm text-gray-500">{sub}</p>}
      </div>
      <div className="mt-4 h-8 text-2xl font-medium text-gray-900 tabular-nums">{loading ? <Skeleton className="h-8 w-24" /> : typeof value === "number" ? <AnimatedNumber value={value} /> : <span className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">{value}</span>}</div>
    </Link>
  );
}

function Panel({
  title,
  children,
  actions,
  className,
  icon: Icon,
}: {
  title: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  icon?: React.ElementType;
}) {
  return (
    <section className={`app-card overflow-hidden ${className ?? ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[hsl(var(--border))] px-5 py-4">
        <div className="flex items-center gap-2">
          {Icon && <Icon size={16} className="text-[hsl(var(--accent))]" />}
          <h2 className="text-base font-medium text-gray-900">{title}</h2>
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

const panelLink = "inline-flex items-center text-sm text-[hsl(var(--primary))] hover:underline pointer-coarse:min-h-11";

interface AttentionItem { id: string; to: string; title: string; detail: string; chip?: ReactNode }
/** One queue of work: how many there are, the most urgent five, and where to see the rest. */
function AttentionPanel({ title, icon, count, items, to, empty, loading, error, retry }: {
  title: string; icon: React.ElementType; count: number; items: AttentionItem[]; to: string;
  empty: string; loading: boolean; error: unknown; retry: () => void;
}) {
  return <Panel title={!loading && !error && count > 0 ? `${title} (${count.toLocaleString("es-GT")})` : title} icon={icon} className="flex flex-col"
    actions={count > 0 && <Link className={panelLink} to={to}>Ver todo<span className="sr-only">: {title}</span></Link>}>
    {loading ? <Skeleton className="m-5 h-40" /> : error ? <QueryError retry={retry} /> : count === 0
      ? <p className="flex flex-1 items-center justify-center px-5 py-10 text-center text-sm text-gray-600">{empty}</p>
      : <ul className="divide-y divide-gray-100">{items.map(item => <li key={item.id}>
        <Link to={item.to} className="flex items-center justify-between gap-3 px-5 py-3 transition-colors hover:bg-gray-50 pointer-coarse:min-h-11">
          <span className="min-w-0"><span className="block truncate text-sm font-medium text-gray-800">{item.title}</span><span className="block truncate text-xs text-gray-600">{item.detail}</span></span>
          {item.chip && <span className="shrink-0">{item.chip}</span>}
        </Link></li>)}</ul>}
  </Panel>;
}

/** Largest shortfall against the minimum first. */
function byUrgency(products: LowProduct[]): LowProduct[] {
  return [...products].sort((a, b) => (b.stockMinimo - b.stockActual) - (a.stockMinimo - a.stockActual) || a.nombre.localeCompare(b.nombre));
}
const productPath = (row: { nombre: string }) => `/inventario?${new URLSearchParams({ q: row.nombre })}`;
const lotPath = (row: ExpiryLot) => `/inventario?${new URLSearchParams({ q: row.productoNombre, lotes: row.productoId })}`;
function expiryChip(date: string) {
  return date < todayIso() ? <StatusChip variant="critical" label="Vencido" /> : <StatusChip variant="warning" label={formatDate(date)} />;
}

function AdminDashboard() {
  const scope = useKpiEntrance();
  const [barsAnimated, setBarsAnimated] = useState(false);
  const setUnreadCount = useAlertStore((s) => s.setUnreadCount);

  const { data: dashData, isLoading, error: dashboardError, refetch: refetchDashboard } = useQuery({
    queryKey: ["reports", "dashboard"],
    queryFn: () => api.get<{ data: DashboardData }>("/reports/dashboard"),
    refetchInterval: 30_000,
  });

  const { data: recentData, isLoading: movementsLoading, error: movementsError, refetch: refetchMovements } = useQuery({
    queryKey: ["reports", "movements", "recent"],
    queryFn: () => api.get<{ data: Movement[] }>("/reports/movements?limit=10"),
    refetchInterval: 30_000,
  });

  const { data: alertsData } = useQuery({
    queryKey: ["alerts", "unread-count"],
    queryFn: () => api.get<{ meta: { unreadCount: number } }>("/alerts?limit=1"),
    refetchInterval: 30_000,
  });
  const pending = useQuery({
    queryKey: ["solicitudes", "dashboard-pending"],
    queryFn: () => api.get<{ data: SolicitudHeader[]; meta: { total: number } }>("/solicitudes?estado=PENDIENTE&page=1&limit=5"),
    refetchInterval: 30_000,
  });
  const scoped = useQuery({
    queryKey: ["reports", "my-dashboard", "admin"],
    queryFn: () => api.get<{ data: ScopedData }>("/reports/my-dashboard"),
    refetchInterval: 30_000,
  });
  const lowProducts = scoped.data?.data.productosStockBajo ?? [];
  const expiring = scoped.data?.data.lotesPorVencer ?? [];
  const retryScoped = () => { void scoped.refetch(); };

  const kpis = dashData?.data;
  const movements = [...(recentData?.data ?? [])].sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 10);

  useEffect(() => {
    if (alertsData?.meta?.unreadCount !== undefined) {
      setUnreadCount(alertsData.meta.unreadCount);
    }
  }, [alertsData, setUnreadCount]);

  const chartData = kpis?.chartData ?? [];

  return (
    <div ref={scope} className="space-y-6">
      <TopHeroCard title="Dashboard" />

      {dashboardError && <QueryError retry={() => { void refetchDashboard(); }} />}
      {isLoading && <span role="status" aria-label="Cargando resumen" className="sr-only" />}
      {/* KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          icon={Package} to="/inventario"
          label="Total productos"
          loading={isLoading} value={kpis?.totalProductos ?? 0}
        />
        <KpiCard
          icon={TrendingUp} to="/reportes?reporte=valuation"
          label="Valor inventario"
          loading={isLoading} value={currency(kpis?.totalValorInventario ?? "0")}
        />
        <KpiCard
          icon={Truck} to="/despachos?estado=EJECUTADO"
          label="Despachos del mes"
          loading={isLoading} value={kpis?.despachosMes ?? 0}
        />
        <KpiCard
          icon={Bell} to="/alertas"
          label="Alertas no leídas"
          loading={isLoading} value={kpis?.alertasNoLeidas ?? 0}
          tone={kpis && kpis.alertasNoLeidas > 0 ? "text-[hsl(var(--error))]" : undefined}
        />
      </div>

      <section aria-label="Requiere atención" className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <AttentionPanel title="Solicitudes pendientes" icon={ClipboardList} to="/solicitudes" empty="Sin solicitudes por resolver"
          loading={pending.isLoading} error={pending.error} retry={() => { void pending.refetch(); }} count={pending.data?.meta?.total ?? 0}
          items={(pending.data?.data ?? []).slice(0, 5).map(r => ({ id: r.id, to: `/solicitudes?id=${r.id}`, title: `${r.referencia} · ${solicitudTipos[r.tipo] ?? r.tipo}`,
            detail: `${r.solicitanteNombre ?? "Usuario"} · ${r.totalUnidades} uds. · ${formatDate(r.createdAt)}` }))} />
        <AttentionPanel title="Stock bajo" icon={PackageX} to="/inventario?estado=low" empty="Ningún producto bajo su mínimo"
          loading={scoped.isLoading} error={scoped.error} retry={retryScoped} count={lowProducts.length}
          items={byUrgency(lowProducts).slice(0, 5).map(p => ({ id: p.id, to: productPath(p), title: p.nombre, detail: `${p.stockActual} uds. · ${p.stockMinimo > 0 ? `mínimo ${p.stockMinimo}` : "sin mínimo definido"}`, chip: stockStatusChip(p.stockActual, p.stockMinimo) }))} />
        <AttentionPanel title="Lotes por vencer" icon={CalendarClock} to="/reportes?reporte=expiry" empty={scoped.data ? `Nada vence en los próximos ${scoped.data.data.diasAnticipacionVencimiento} días` : "Sin lotes por vencer"}
          loading={scoped.isLoading} error={scoped.error} retry={retryScoped} count={expiring.length}
          items={expiring.slice(0, 5).map(l => ({ id: l.loteId, to: lotPath(l), title: l.productoNombre, detail: `${l.cantidadActual} uds. en existencia`, chip: expiryChip(l.fechaVencimiento) }))} />
      </section>

        <Panel
          title="Actividad — Últimos 30 días"
          icon={Activity}
          className="flex flex-col"
        >
          <div className="relative min-h-[240px] flex-1 p-5">
          {isLoading ? <Skeleton className="h-48" /> : dashboardError ? <QueryError retry={() => { void refetchDashboard(); }} /> : chartData.every(row => row.ingresos === 0 && row.despachos === 0) ? (
            <div className="h-48 flex items-center justify-center text-sm text-gray-400">
              Sin movimientos en el período
            </div>
          ) : (
            <div className="absolute inset-5"><ResponsiveContainer width="100%" height="100%" minHeight={200}>
              <BarChart data={chartData} barGap={2} barCategoryGap="30%">
                <XAxis
                  dataKey="fecha"
                  tick={{ fontSize: 10 }}
                  tickFormatter={(v) => v.slice(5)}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis tick={{ fontSize: 10 }} width={34} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{ fontSize: 12, borderRadius: 12, border: "1px solid hsl(210 20% 88%)" }}
                  itemStyle={{ color: "hsl(215 25% 27%)" }}
                />
                <Legend iconSize={10} wrapperStyle={{ fontSize: 12 }} />
                <Bar
                  dataKey="ingresos"
                  isAnimationActive={motionAllowed() && !barsAnimated}
                  animationDuration={500}
                  onAnimationEnd={() => setBarsAnimated(true)}
                  fill="hsl(187, 96%, 20%)"
                  radius={[5, 5, 0, 0]}
                  name="Ingresos"
                />
                <Bar
                  dataKey="despachos"
                  isAnimationActive={motionAllowed() && !barsAnimated}
                  animationDuration={500}
                  fill="hsl(156, 100%, 42%)"
                  radius={[5, 5, 0, 0]}
                  name="Despachos"
                />
              </BarChart>
            </ResponsiveContainer></div>
          )}
          </div>
        </Panel>

      {/* Recent activity table */}
      <Panel title="Últimas transacciones" icon={Activity}>
        <DataTable
          columns={movementColumns}
          rows={movements}
          rowKey={m => m.id}
          loading={movementsLoading}
          error={movementsError}
          onRetry={() => { void refetchMovements(); }}
          filter={{ text: m => `${m.productoNombre ?? ""} ${m.tipo} ${m.fecha} ${m.cantidad} ${m.saldo ?? ""}`, placeholder: "Filtrar las últimas transacciones…" }}
          empty={<p className="px-5 py-10 text-center text-sm text-gray-400">Sin transacciones registradas aún</p>}
        />
      </Panel>
    </div>
  );
}


interface LowProduct { id: string; codigo: string; nombre: string; stockActual: number; stockMinimo: number }
interface ExpiryLot { loteId: string; productoId: string; productoNombre: string; cantidadActual: number; fechaVencimiento: string }
interface RequestRow { id: string; tipo: string; estado: string; detalle: string; fecha: string }
interface ScopedData {
  productosStockBajo: LowProduct[];
  lotesPorVencer: ExpiryLot[];
  diasAnticipacionVencimiento: number;
  movimientosHoy?: number;
  solicitudesSemana?: Record<string, number>;
  ultimasSolicitudes?: RequestRow[];
}
const lowColumns: DataTableColumn<LowProduct>[] = [
  { id: "codigo", header: "Código", priority: "primary", cell: r => r.codigo },
  { id: "nombre", header: "Producto", priority: "primary", cell: r => <Link className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 inline-flex items-center" to={productPath(r)}>{r.nombre}</Link> },
  { id: "stock", header: "Stock / mínimo", priority: "secondary", cell: r => `${r.stockActual} / ${r.stockMinimo}` },
  { id: "estado", header: "Estado", priority: "secondary", cell: r => stockStatusChip(r.stockActual, r.stockMinimo) },
];
const expiryColumns: DataTableColumn<ExpiryLot>[] = [
  { id: "producto", header: "Producto", priority: "primary", cell: r => <Link className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 inline-flex items-center" to={lotPath(r)}>{r.productoNombre}</Link> },
  { id: "cantidad", header: "Unidades", priority: "secondary", cell: r => r.cantidadActual },
  { id: "fecha", header: "Vencimiento", priority: "secondary", cell: r => expiryChip(r.fechaVencimiento) },
];
const requestTypes: Record<string, string> = { INGRESO_PENDIENTE: "Ingreso", DESPACHO_PENDIENTE: "Despacho", AJUSTE_PENDIENTE: "Ajuste o devolución" };
const requestColumns: DataTableColumn<RequestRow>[] = [
  { id: "fecha", header: "Fecha", priority: "primary", cell: r => formatDateTime(r.fecha) },
  { id: "tipo", header: "Tipo", priority: "secondary", cell: r => requestTypes[r.tipo] ?? solicitudTipos[r.tipo] ?? r.tipo },
  { id: "detalle", header: "Detalle", priority: "secondary", cell: r => r.detalle },
  { id: "estado", header: "Estado", priority: "secondary", cell: r => <StatusChip {...solicitudEstado(r.estado)} /> },
];
function QueryError({ retry }: { retry: () => void }) {
  return <div role="alert" className="p-5 text-sm text-red-700"><p>No se pudieron cargar los datos.</p><button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 mt-2 underline" onClick={retry}>Reintentar</button></div>;
}
function ScopedDashboard({ viewer, userId }: { viewer: boolean; userId: string }) {
  const scope = useKpiEntrance();
  const query = useQuery({
    queryKey: ["reports", "my-dashboard", userId, viewer],
    queryFn: () => api.get<{ data: ScopedData }>("/reports/my-dashboard"),
    refetchInterval: 30_000,
  });
  const data = query.data?.data;
  const retry = () => { void query.refetch(); };
  return <div ref={scope} className="space-y-6">
    <TopHeroCard title="Dashboard" />
    {query.isLoading && <span role="status" aria-label="Cargando resumen" className="sr-only" />}
    {query.error && <QueryError retry={retry} />}
    {!viewer && <Panel title="Mis solicitudes" icon={ClipboardList} actions={<Link className={panelLink} to="/solicitudes?vista=mias">Ver todas mis solicitudes</Link>}>
      {!query.error && (query.isLoading ? <Skeleton className="m-5 h-12" /> : <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4 text-sm text-gray-600">
        {Object.keys(data?.solicitudesSemana ?? {}).length === 0 ? <p>Sin solicitudes esta semana</p>
          : <><p>Esta semana</p>{Object.entries(data?.solicitudesSemana ?? {}).map(([estado, count]) => <p key={estado} className="flex items-center gap-2"><StatusChip {...solicitudEstado(estado)} /><strong className="text-base font-medium text-gray-900 tabular-nums">{count}</strong></p>)}</>}
        <p className="sm:ml-auto">Movimientos de hoy: <strong className="font-medium text-gray-900 tabular-nums">{data?.movimientosHoy ?? 0}</strong></p>
      </div>)}
      <DataTable columns={requestColumns} rows={data?.ultimasSolicitudes ?? []} rowKey={r => r.id} loading={query.isLoading} error={query.error} onRetry={retry} empty={<EmptyState title="Aún no tienes solicitudes" />} />
    </Panel>}
    <Panel title="Productos en stock mínimo" icon={PackageX} actions={<Link className={panelLink} to="/inventario?estado=low">Ver en Inventario</Link>}><DataTable columns={lowColumns} rows={byUrgency(data?.productosStockBajo ?? [])} rowKey={r => r.id} loading={query.isLoading} error={query.error} onRetry={retry} empty={<EmptyState title="Sin productos en stock mínimo" />} pagination={{ mode: "client", pageSize: 10 }} /></Panel>
    <Panel title={`Lotes por vencer${data ? ` — próximos ${data.diasAnticipacionVencimiento} días` : ""}`} icon={CalendarClock}><DataTable columns={expiryColumns} rows={data?.lotesPorVencer ?? []} rowKey={r => r.loteId} loading={query.isLoading} error={query.error} onRetry={retry} empty={<EmptyState title="Sin lotes por vencer" />} pagination={{ mode: "client", pageSize: 10 }} /></Panel>
  </div>;
}
export default function Dashboard() {
  const user = useAuthStore(s => s.user);
  return user?.rol === "ADMIN" ? <AdminDashboard /> : <ScopedDashboard viewer={user?.rol === "VIEWER"} userId={user?.id ?? ""} />;
}
