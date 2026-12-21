import { Link } from "react-router-dom";
import { useAuthStore } from "@/stores/authStore";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip,
  ResponsiveContainer, Legend,
} from "recharts";
import { Activity, Bell, Package, TrendingUp, Truck } from "lucide-react";
import { TopHeroCard } from "@/components/layout/TopHeroCard";
import { StatusChip, stockStatusChip, tipoMovimientoChip } from "@/components/ui/StatusChip";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { api } from "@/lib/api";
import { currency, formatDateTime } from "@/lib/formatters";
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
}: {
  icon: React.ElementType;
  label: string;
  value: React.ReactNode;
  loading?: boolean;
  sub?: string;
  tone?: string;
}) {
  return (
    <div data-kpi className="app-card min-h-28 p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon size={16} className={tone ?? "text-[hsl(var(--accent))]"} />
          <p className="truncate text-base font-medium text-gray-900">{label}</p>
        </div>
        {sub && <p className="shrink-0 text-sm text-gray-500">{sub}</p>}
      </div>
      <div className="mt-4 h-8 text-2xl font-medium text-gray-900 tabular-nums">{loading ? <Skeleton className="h-8 w-24" /> : typeof value === "number" ? <AnimatedNumber value={value} /> : <span className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">{value}</span>}</div>
    </div>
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

  const { data: alertsData, isLoading: alertsLoading, error: alertsError, refetch: refetchAlerts } = useQuery({
    queryKey: ["alerts", "critical"],
    queryFn: () => api.get<{ data: Array<{ id: string; severidad: string; productoNombre: string | null; detalle: string }>; meta: { unreadCount: number } }>(
      "/alerts?tipo=STOCK_MINIMO&status=unread&severidad=CRITICAL&limit=5",
    ),
    refetchInterval: 30_000,
  });

  const kpis = dashData?.data;
  const movements = [...(recentData?.data ?? [])].sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 10);
  const criticalAlerts = (alertsData?.data ?? []).filter(a => a.severidad === "CRITICAL");

  useEffect(() => {
    if (alertsData?.meta?.unreadCount !== undefined) {
      setUnreadCount(alertsData.meta.unreadCount);
    }
  }, [alertsData, setUnreadCount]);

  const chartData = kpis?.chartData ?? [];

  return (
    <div ref={scope} className="space-y-6">
      <TopHeroCard
        title="Dashboard"
        stats={[
          { label: "Valor inventario", value: kpis ? currency(kpis.totalValorInventario) : "—" },
          { label: "Productos", value: kpis ? String(kpis.totalProductos) : "—" },
          { label: "Stock bajo", value: kpis ? String(kpis.productosStockBajo) : "—" },
        ]}
      />

      {dashboardError && <QueryError retry={() => { void refetchDashboard(); }} />}
      {isLoading && <span role="status" aria-label="Cargando resumen" className="sr-only" />}
      {/* KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          icon={Package}
          label="Total productos"
          loading={isLoading} value={kpis?.totalProductos ?? 0}
          sub="Actual"
        />
        <KpiCard
          icon={TrendingUp}
          label="Valor inventario"
          loading={isLoading} value={currency(kpis?.totalValorInventario ?? "0")}
          sub="Actual"
        />
        <KpiCard
          icon={Truck}
          label="Despachos del mes"
          loading={isLoading} value={kpis?.despachosMes ?? 0}
        />
        <KpiCard
          icon={Bell}
          label="Alertas no leídas"
          loading={isLoading} value={kpis?.alertasNoLeidas ?? 0}
          sub="Actual"
          tone={kpis && kpis.alertasNoLeidas > 0 ? "text-[hsl(var(--error))]" : undefined}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* Chart */}
        <Panel
          title="Actividad — Últimos 30 días"
          icon={Activity}
          className="xl:col-span-2 flex flex-col"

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

        {/* Critical alerts panel */}
        <Panel title="Stock crítico" icon={Bell} className="flex flex-col">
          <div className="flex min-h-55 flex-1 flex-col p-5">
          {alertsLoading ? <Skeleton className="h-48" /> : alertsError ? <QueryError retry={() => { void refetchAlerts(); }} /> : criticalAlerts.length === 0 ? (
            <div className="flex-1 flex items-center justify-center">
              <p className="text-sm text-gray-400 text-center">Sin alertas críticas activas</p>
            </div>
          ) : (
            <ul className="space-y-3 flex-1 overflow-y-auto">
              {criticalAlerts.map((a) => (
                <li key={a.id} className="flex items-start gap-2">
                  <span className="mt-0.5 w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-800 truncate">
                      {a.productoNombre ?? "Producto"}
                    </p>
                    <p className="text-sm text-gray-500 line-clamp-2">{a.detalle}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          </div>
        </Panel>
      </div>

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
  { id: "nombre", header: "Producto", priority: "primary", cell: r => <Link className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 inline-flex items-center" to="/inventario">{r.nombre}</Link> },
  { id: "stock", header: "Stock / mínimo", priority: "secondary", cell: r => `${r.stockActual} / ${r.stockMinimo}` },
  { id: "estado", header: "Estado", priority: "secondary", cell: r => stockStatusChip(r.stockActual, r.stockMinimo) },
];
const expiryColumns: DataTableColumn<ExpiryLot>[] = [
  { id: "producto", header: "Producto", priority: "primary", cell: r => r.productoNombre },
  { id: "lote", header: "Lote", priority: "detail", cell: r => r.loteId },
  { id: "cantidad", header: "Unidades", priority: "secondary", cell: r => r.cantidadActual },
  { id: "fecha", header: "Vencimiento", priority: "secondary", cell: r => r.fechaVencimiento },
];
const requestColumns: DataTableColumn<RequestRow>[] = [
  { id: "fecha", header: "Fecha", priority: "primary", cell: r => formatDateTime(r.fecha) },
  { id: "tipo", header: "Tipo", priority: "secondary", cell: r => r.tipo === "INGRESO_PENDIENTE" ? "Ingreso" : "Despacho" },
  { id: "detalle", header: "Detalle", priority: "secondary", cell: r => r.detalle },
  { id: "estado", header: "Estado", priority: "secondary", cell: r => <StatusChip variant={r.estado === "APROBADA" ? "success" : r.estado === "RECHAZADA" ? "critical" : "neutral"} label={r.estado} /> },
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
    <TopHeroCard title="Dashboard" stats={[
      { label: "Stock bajo", value: data ? String(data.productosStockBajo.length) : "—" },
      { label: "Lotes por vencer", value: data ? String(data.lotesPorVencer.length) : "—" },
    ]} />
    {query.isLoading && <span role="status" aria-label="Cargando resumen" className="sr-only" />}
    {query.error && <QueryError retry={retry} />}
    {!viewer && <>
      <nav aria-label="Acciones rápidas" className="app-card flex flex-wrap gap-5 p-5 text-[hsl(var(--primary))]">
        <Link className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 inline-flex items-center" to="/ingreso">Nuevo ingreso</Link><Link className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 inline-flex items-center" to="/despacho">Nuevo despacho</Link><Link className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 inline-flex items-center" to="/solicitudes?vista=mias">Mis solicitudes</Link>
      </nav>
      {!query.error && <>
        <KpiCard icon={Activity} label="Movimientos de hoy" loading={query.isLoading} value={data?.movimientosHoy ?? 0} sub="" />
        <Panel title="Mis solicitudes esta semana">
          {query.isLoading ? <Skeleton className="m-5 h-20" /> : Object.keys(data?.solicitudesSemana ?? {}).length === 0 ? <EmptyState title="Sin solicitudes esta semana" /> :
            <div className="flex flex-wrap gap-5 p-5">{Object.entries(data?.solicitudesSemana ?? {}).map(([estado, count]) => <div key={estado}><StatusChip variant="neutral" label={estado} /><p className="mt-2 text-2xl">{count}</p></div>)}</div>}
        </Panel>
      </>}
      <Panel title="Mis últimas cinco solicitudes"><DataTable columns={requestColumns} rows={data?.ultimasSolicitudes ?? []} rowKey={r => r.id} loading={query.isLoading} error={query.error} onRetry={retry} empty={<EmptyState title="Aún no tienes solicitudes" />} /></Panel>
    </>}
    <Panel title="Productos en stock mínimo"><DataTable columns={lowColumns} rows={data?.productosStockBajo ?? []} rowKey={r => r.id} loading={query.isLoading} error={query.error} onRetry={retry} empty={<EmptyState title="Sin productos en stock mínimo" />} pagination={{ mode: "client", pageSize: 10 }} /></Panel>
    <Panel title={`Lotes por vencer${data ? ` — próximos ${data.diasAnticipacionVencimiento} días` : ""}`}><DataTable columns={expiryColumns} rows={data?.lotesPorVencer ?? []} rowKey={r => r.loteId} loading={query.isLoading} error={query.error} onRetry={retry} empty={<EmptyState title="Sin lotes por vencer" />} pagination={{ mode: "client", pageSize: 10 }} /></Panel>
  </div>;
}
export default function Dashboard() {
  const user = useAuthStore(s => s.user);
  return user?.rol === "ADMIN" ? <AdminDashboard /> : <ScopedDashboard viewer={user?.rol === "VIEWER"} userId={user?.id ?? ""} />;
}
