import { Select } from "@/components/ui/Select";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useAuthStore } from "@/stores/authStore";
import { toast } from "@/components/ui/Toast";
import { api, ApiError } from "@/lib/api";
import { compareDecimal, currency, formatDate, formatDateTime } from "@/lib/formatters";
import { tipoMovimientoChip } from "@/components/ui/StatusChip";
interface ProductoReporte {
    id: string;
    codigo: string;
    nombre: string;
    categoria?: string;
    stockActual: number;
    costoPromedio?: string;
    valorTotal?: string;
}
interface Movimiento {
    id: string;
    fecha: string;
    tipo: string;
    productoNombre?: string;
    productoId: string;
    cantidad: number;
    costoUnitario?: string;
    saldo: number;
}
interface Lote {
    loteId: string;
    productoNombre: string;
    cantidadActual: number;
    fechaVencimiento: string;
}
type Report = "stock" | "movements" | "expiry" | "valuation";
async function downloadReport(report: Report, format: "csv" | "xlsx", filters: URLSearchParams) {
    const params = new URLSearchParams(filters);
    params.set("format", format);
    const request = () => {
        const token = useAuthStore.getState().tokens?.accessToken;
        return fetch(`/api/v1/reports/${report}/export?${params}`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
    };
    const originalToken = useAuthStore.getState().tokens?.accessToken;
    let response = await request();
    if (response.status === 401 && originalToken) {
        // The JSON client owns the single-flight refresh and its one retry.
        if (useAuthStore.getState().tokens?.accessToken === originalToken) await api.get("/auth/me");
        response = await request();
    }
    if (!response.ok) {
        const problem = await response.json().catch(() => null);
        throw new ApiError({ type: "http_error", title: "Error", status: response.status,
            detail: typeof problem?.detail === "string" ? problem.detail : "No se pudo descargar el reporte." });
    }
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `${report}.${format}`;
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    try { anchor.click(); } finally {
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 0);
    }
}
export default function Reportes() {
    const [movFrom, setMovFrom] = useState("");
    const [movTo, setMovTo] = useState("");
    const [stockCategory, setStockCategory] = useState("");
    const movParams = new URLSearchParams();
    if (movFrom)
        movParams.set("from", new Date(movFrom + "T00:00:00").toISOString());
    if (movTo)
        movParams.set("to", new Date(movTo + "T23:59:59").toISOString());
    const { data: categoriesData } = useQuery({
        queryKey: ["categories"],
        queryFn: () => api.get<{
            data: {
                id: string;
                nombre: string;
            }[];
        }>("/categories"),
    });
    const categories = categoriesData?.data ?? [];
    const stockParams = new URLSearchParams();
    if (stockCategory)
        stockParams.set("category_id", stockCategory);
    const { data: stockData, isLoading: stockLoading, error: stockError, refetch: stockRefetch } = useQuery({
        queryKey: ["reports", "stock", stockCategory],
        queryFn: () => api.get<{
            data: ProductoReporte[];
        }>(`/reports/stock?${stockParams}`),
    });
    const { data: movData, isLoading: movLoading, error: movError, refetch: movRefetch } = useQuery({
        queryKey: ["reports", "movements", movFrom, movTo],
        queryFn: () => api.get<{
            data: Movimiento[];
        }>(`/reports/movements?${movParams}`),
    });
    const { data: expiryData, isLoading: expiryLoading, error: expiryError, refetch: expiryRefetch } = useQuery({
        queryKey: ["reports", "expiry"],
        queryFn: () => api.get<{
            data: Lote[];
        }>("/reports/expiry?withinDays=30"),
    });
    const { data: valData, isLoading: valLoading, error: valError, refetch: valRefetch } = useQuery({
        queryKey: ["reports", "valuation"],
        queryFn: () => api.get<{
            data: {
                detalle: ProductoReporte[];
                productos: number;
                totalValuacion: string;
            };
        }>("/reports/valuation"),
    });
    const [exporting, setExporting] = useState(false);
    async function exportReport(report: Report, format: "csv" | "xlsx") {
        setExporting(true);
        try {
            const filters = report === "stock" ? stockParams : report === "movements" ? movParams
                : new URLSearchParams(report === "expiry" ? { withinDays: "30" } : {});
            await downloadReport(report, format, filters);
        } catch (error) {
            toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo descargar el reporte.");
        } finally { setExporting(false); }
    }
    const exportButtons = (report: Report) => <div className="flex gap-2">
        {(["csv", "xlsx"] as const).map(format => <button key={format} disabled={exporting}
            onClick={() => void exportReport(report, format)}
            className="flex items-center gap-2 text-sm text-gray-600 hover:text-gray-800 border border-gray-200 rounded-btn px-3 py-2 transition-colors disabled:opacity-50">
            <Download size={14}/>Exportar {format.toUpperCase()}
        </button>)}
    </div>;
    return (<div className="space-y-4">
      <h1 className="text-xl font-bold text-gray-800">Reportes</h1>

      <Tabs.Root defaultValue="stock" className="space-y-4">
        <Tabs.List className="flex gap-1 bg-white p-1 rounded-btn border border-gray-200 w-fit">
          {[
            { value: "stock", label: "Stock" },
            { value: "movements", label: "Movimientos" },
            { value: "expiry", label: "Vencimientos" },
            { value: "valuation", label: "Valorización" },
        ].map((tab) => (<Tabs.Trigger key={tab.value} value={tab.value} className="px-4 py-2 text-sm font-medium rounded-[calc(var(--radius-btn)-2px)] transition-colors data-[state=active]:bg-[hsl(var(--primary))] data-[state=active]:text-white text-gray-600 hover:text-gray-900">
              {tab.label}
            </Tabs.Trigger>))}
        </Tabs.List>

        {/* Stock Tab */}
        <Tabs.Content value="stock">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <label className="block text-[11px] text-gray-500 mb-1">Categoría</label>
                <Select aria-label="Categoría" value={stockCategory} onChange={(e) => setStockCategory(e.target.value)} placeholder="Todas las categorías" options={categories.map(c => ({ value: c.id, label: c.nombre }))}/>
              </div>
              {exportButtons("stock")}
            </div>
            <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
              <DataTable rows={stockData?.data ?? []} rowKey={p => p.id} loading={stockLoading} error={stockError} onRetry={() => void stockRefetch()} empty={<EmptyState title="Sin datos"/>} pagination={{ mode: "client", pageSize: 20 }} columns={[{ id: "c0", header: "Código", cell: (p) => <>{p.codigo}</> }, { id: "c1", header: "Nombre", cell: (p) => <>{p.nombre}</> }, { id: "c2", header: "Categoría", cell: (p) => <>{p.categoria ?? "—"}</> }, { id: "c3", header: "Stock", cell: (p) => <>{p.stockActual}</> }, { id: "c4", header: "Costo prom.", cell: (p) => <>{currency(p.costoPromedio ?? 0)}</>, compare: (a, b) => compareDecimal(a.costoPromedio ?? "0", b.costoPromedio ?? "0") }, { id: "c5", header: "Valor total", cell: (p) => <>{currency(p.valorTotal ?? 0)}</>, compare: (a, b) => compareDecimal(a.valorTotal ?? "0", b.valorTotal ?? "0") }]}/>
            </div>
          </div>
        </Tabs.Content>

        {/* Movements Tab */}
        <Tabs.Content value="movements">
          <div className="space-y-3">
            <div className="flex items-center gap-3 flex-wrap justify-between">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[11px] text-gray-500 mb-1">Desde</label>
                  <input aria-label="Desde" type="date" value={movFrom} onChange={(e) => setMovFrom(e.target.value)} className="h-9 px-3 border border-gray-200 rounded-btn text-sm focus:outline-none"/>
                </div>
                <div>
                  <label className="block text-[11px] text-gray-500 mb-1">Hasta</label>
                  <input aria-label="Hasta" type="date" value={movTo} onChange={(e) => setMovTo(e.target.value)} className="h-9 px-3 border border-gray-200 rounded-btn text-sm focus:outline-none"/>
                </div>
                {(movFrom || movTo) && (<button onClick={() => { setMovFrom(""); setMovTo(""); }} className="h-9 px-3 text-xs text-gray-500 border border-gray-200 rounded-btn hover:bg-gray-50">
                    Limpiar
                  </button>)}
              </div>
              {exportButtons("movements")}
            </div>
            <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
              <DataTable rows={movData?.data ?? []} rowKey={m => m.id} loading={movLoading} error={movError} onRetry={() => void movRefetch()} empty={<EmptyState title="Sin datos"/>} pagination={{ mode: "client", pageSize: 20 }} columns={[{ id: "c0", header: "Fecha", cell: (m) => <>{formatDateTime(m.fecha)}</> }, { id: "c1", header: "Tipo", cell: (m) => <>{tipoMovimientoChip(m.tipo)}</> }, { id: "c2", header: "Producto", cell: (m) => <>{m.productoNombre ?? m.productoId}</> }, { id: "c3", header: "Cantidad", cell: (m) => <>
                        {m.cantidad > 0 ? `+${m.cantidad}` : m.cantidad}
                      </> }, { id: "c4", header: "Costo unit.", cell: (m) => <>{currency(m.costoUnitario ?? 0)}</>, compare: (a, b) => compareDecimal(a.costoUnitario ?? "0", b.costoUnitario ?? "0") }, { id: "c5", header: "Saldo", cell: (m) => <>{m.saldo}</> }]}/>
            </div>
          </div>
        </Tabs.Content>

        {/* Expiry Tab */}
        <Tabs.Content value="expiry">
          <div className="space-y-3">
            <div className="flex justify-end">
              {exportButtons("expiry")}
            </div>
            <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
              <DataTable rows={expiryData?.data ?? []} rowKey={l => l.loteId} loading={expiryLoading} error={expiryError} onRetry={() => void expiryRefetch()} empty={<EmptyState title="Sin datos"/>} pagination={{ mode: "client", pageSize: 20 }} columns={[{ id: "c0", header: "Producto", cell: (l) => <>{l.productoNombre}</> }, { id: "c1", header: "Stock disponible", cell: (l) => <>{l.cantidadActual}</> }, { id: "c2", header: "Vence", cell: (l) => <>{formatDate(l.fechaVencimiento)}</> }]}/>
            </div>
          </div>
        </Tabs.Content>

        {/* Valuation Tab */}
        <Tabs.Content value="valuation">
          <div className="flex justify-end mb-3">{exportButtons("valuation")}</div>
          {(<div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-1 bg-[hsl(var(--primary))] rounded-card p-6 text-white">
                <p className="text-[11px] uppercase font-semibold text-white/60 tracking-wide">Valor total inventario</p>
                <p className="text-3xl font-bold mt-2">{valLoading || valError ? "—" : currency(valData?.data?.totalValuacion ?? "0")}</p>
                <p className="text-sm text-white/60 mt-2">{valData?.data?.productos ?? "—"} productos</p>
              </div>
              <div className="sm:col-span-2 bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
                <DataTable rows={valData?.data.detalle ?? []} rowKey={p => p.id} loading={valLoading} error={valError} onRetry={() => void valRefetch()} empty={<EmptyState title="Sin datos"/>} pagination={{ mode: "client", pageSize: 20 }} columns={[{ id: "c0", header: "Producto", cell: (p) => <>{p.nombre}</> }, { id: "c1", header: "Stock", cell: (p) => <>{p.stockActual}</> }, { id: "c2", header: "Costo prom.", cell: (p) => <>{currency(p.costoPromedio ?? 0)}</>, compare: (a, b) => compareDecimal(a.costoPromedio ?? "0", b.costoPromedio ?? "0") }, { id: "c3", header: "Valor", cell: (p) => <>{currency(p.valorTotal ?? 0)}</>, compare: (a, b) => compareDecimal(a.valorTotal ?? "0", b.valorTotal ?? "0") }]}/>
              </div>
            </div>)}
        </Tabs.Content>
      </Tabs.Root>
    </div>);
}
