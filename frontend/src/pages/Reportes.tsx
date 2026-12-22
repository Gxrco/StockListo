import { SlidingIndicator } from "@/components/ui/SlidingIndicator";
import { useCursorList } from "@/lib/useCursorList";
import { Select } from "@/components/ui/Select";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { useQuery } from "@tanstack/react-query";
import { useUrlFilters } from "@/lib/useUrlFilters";
import { DateCell } from "@/components/ui/DateCell";
import { ExportMenu } from "@/components/ui/ExportMenu";
import { downloadFile } from "@/lib/download";
import { toast } from "@/components/ui/Toast";
import { api, ApiError } from "@/lib/api";
import { compareDecimal, currency, formatDate } from "@/lib/formatters";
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
    await downloadFile(`/reports/${report}/export?${params}`, {
        resource: { stock: "reporte-stock", movements: "reporte-movimientos", expiry: "reporte-vencimientos", valuation: "reporte-valuacion" }[report], ext: format,
    });
}
export default function Reportes() {
  const { get, update } = useUrlFilters();
  const requested = get("reporte");
  const tab = ["movements", "expiry", "valuation"].includes(requested) ? requested : "stock";
    const [movFrom, setMovFrom] = useState("");
    const [movTo, setMovTo] = useState("");
    const [stockCategory, setStockCategory] = useState("");
    const movParams = new URLSearchParams();
    if (movFrom)
        movParams.set("from", movFrom);
    if (movTo)
        movParams.set("to", movTo);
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
    const stock = useCursorList<ProductoReporte>(["reports", "stock", stockCategory], `/reports/stock?${stockParams}`, data => data);
    const movements = useCursorList<Movimiento>(["reports", "movements", movFrom, movTo], `/reports/movements?${movParams}`, data => data);
    const expiry = useCursorList<Lote>(["reports", "expiry"], "/reports/expiry", data => data);
    const expiryWindow = expiry.first?.meta?.withinDays;
    const valuation = useCursorList<ProductoReporte, { detalle: ProductoReporte[]; productos: number; totalValuacion: string }>(
        ["reports", "valuation"], "/reports/valuation", data => data.detalle);
    const [exporting, setExporting] = useState(false);
    async function exportReport(report: Report, format: "csv" | "xlsx") {
        setExporting(true);
        try {
            const filters = report === "stock" ? stockParams : report === "movements" ? movParams
                : new URLSearchParams();
            await downloadReport(report, format, filters);
        } catch (error) {
            toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo descargar el reporte.");
        } finally { setExporting(false); }
    }
    const exportButtons = (report: Report) => <ExportMenu formats={[{ id: "csv", label: "CSV" }, { id: "xlsx", label: "Excel" }]}
        loading={exporting} onExport={format => exportReport(report, format as "csv" | "xlsx")} />;
    return (<div className="space-y-4">
      <h1 className="text-xl font-bold text-gray-800">Reportes</h1>

      <Tabs.Root value={tab} onValueChange={value => update({ reporte: value === "stock" ? null : value })} className="space-y-4">
        <Tabs.List className="relative flex flex-wrap gap-1 bg-white p-1 rounded-btn border border-gray-200 w-fit">
          {[
            { value: "stock", label: "Stock" },
            { value: "movements", label: "Movimientos" },
            { value: "expiry", label: "Vencimientos" },
            { value: "valuation", label: "Valorización" },
        ].map((tab) => (<Tabs.Trigger key={tab.value} value={tab.value} className="relative z-10 pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-2 text-sm font-medium rounded-[calc(var(--radius-btn)-2px)] transition-colors data-[state=active]:text-white text-gray-600 hover:text-gray-900">
              {tab.label}
            </Tabs.Trigger>))}
        <SlidingIndicator value={tab} selector='[role="tab"][data-state="active"]' className="rounded-[calc(var(--radius-btn)-2px)] bg-[hsl(var(--primary))]" /></Tabs.List>

        {/* Stock Tab */}
        <Tabs.Content value="stock" className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <label className="block text-[11px] text-gray-500 mb-1">Categoría</label>
                <Select aria-label="Categoría" value={stockCategory} onChange={(e) => setStockCategory(e.target.value)} placeholder="Todas las categorías" options={categories.map(c => ({ value: c.id, label: c.nombre }))}/>
              </div>
              {exportButtons("stock")}
            </div>
            <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
              <DataTable embedded {...stock.tableProps} rowKey={p => p.id} empty={<EmptyState title="Sin datos"/>} columns={[{ id: "c0", header: "Código", priority: "primary", cell: (p) => <>{p.codigo}</> }, { id: "c1", header: "Nombre", priority: "primary", cell: (p) => <>{p.nombre}</> }, { id: "c2", header: "Categoría", priority: "detail", cell: (p) => <>{p.categoria ?? "—"}</> }, { id: "c3", header: "Stock", priority: "secondary", cell: (p) => <>{p.stockActual}</> }, { id: "c4", header: "Costo prom.", priority: "detail", cell: (p) => <>{currency(p.costoPromedio ?? "0")}</>, compare: (a, b) => compareDecimal(a.costoPromedio ?? "0", b.costoPromedio ?? "0") }, { id: "c5", header: "Valor total", priority: "secondary", cell: (p) => <>{currency(p.valorTotal ?? "0")}</>, compare: (a, b) => compareDecimal(a.valorTotal ?? "0", b.valorTotal ?? "0") }]}/>
            </div>
          </div>
        </Tabs.Content>

        {/* Movements Tab */}
        <Tabs.Content value="movements" className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3 justify-between">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[11px] text-gray-500 mb-1">Desde</label>
                  <input aria-label="Desde" type="date" value={movFrom} onChange={(e) => setMovFrom(e.target.value)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm h-9 px-3 border border-gray-200 rounded-btn focus:outline-none"/>
                </div>
                <div>
                  <label className="block text-[11px] text-gray-500 mb-1">Hasta</label>
                  <input aria-label="Hasta" type="date" value={movTo} onChange={(e) => setMovTo(e.target.value)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm h-9 px-3 border border-gray-200 rounded-btn focus:outline-none"/>
                </div>
                {(movFrom || movTo) && (<button onClick={() => { setMovFrom(""); setMovTo(""); }} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 h-9 px-3 text-xs text-gray-500 border border-gray-200 rounded-btn hover:bg-gray-50">
                    Limpiar
                  </button>)}
              </div>
              {exportButtons("movements")}
            </div>
            <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
              <DataTable embedded {...movements.tableProps} rowKey={m => m.id} empty={<EmptyState title="Sin datos"/>} columns={[{ id: "c0", header: "Fecha", priority: "primary", cell: (m) => <><DateCell iso={m.fecha} /></> }, { id: "c1", header: "Tipo", priority: "secondary", cell: (m) => <>{tipoMovimientoChip(m.tipo)}</> }, { id: "c2", header: "Producto", priority: "primary", cell: (m) => <>{m.productoNombre ?? m.productoId}</> }, { id: "c3", header: "Cantidad", priority: "secondary", cell: (m) => <>
                        {m.cantidad > 0 ? `+${m.cantidad}` : m.cantidad}
                      </> }, { id: "c4", header: "Costo unit.", priority: "detail", cell: (m) => <>{currency(m.costoUnitario ?? "0")}</>, compare: (a, b) => compareDecimal(a.costoUnitario ?? "0", b.costoUnitario ?? "0") }, { id: "c5", header: "Saldo", priority: "secondary", cell: (m) => <>{m.saldo}</> }]}/>
            </div>
          </div>
        </Tabs.Content>

        {/* Expiry Tab */}
        <Tabs.Content value="expiry" className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-gray-600">{expiryWindow !== undefined && `Lotes con existencias que vencen en los próximos ${expiryWindow} días, según Configuración → Alertas.`}</p>
              {exportButtons("expiry")}
            </div>
            <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
              <DataTable embedded {...expiry.tableProps} rowKey={l => l.loteId} empty={<EmptyState title="Sin datos"/>} columns={[{ id: "c0", header: "Producto", priority: "primary", cell: (l) => <>{l.productoNombre}</> }, { id: "c1", header: "Stock disponible", priority: "secondary", cell: (l) => <>{l.cantidadActual}</> }, { id: "c2", header: "Vence", priority: "secondary", cell: (l) => <>{formatDate(l.fechaVencimiento)}</> }]}/>
            </div>
          </div>
        </Tabs.Content>

        {/* Valuation Tab */}
        <Tabs.Content value="valuation" className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none">
          <div className="flex justify-end mb-3">{exportButtons("valuation")}</div>
          {(<div className="space-y-4">
              <div className="w-full bg-[hsl(var(--primary))] rounded-card p-6 text-white">
                <p className="text-[11px] font-semibold text-white/60">Valor total inventario</p>
                <p className="text-3xl font-bold mt-2">{valuation.first ? currency(valuation.first.data.totalValuacion) : "—"}</p>
                <p className="text-sm text-white/60 mt-2">{valuation.first?.data?.productos ?? "—"} productos</p>
              </div>
              <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
                {valuation.hasNextPage && <p className="px-4 py-3 text-sm text-gray-600">Lista parcial: {valuation.rows.length} de {valuation.first?.data.productos} productos. El total incluye todo el inventario.</p>}
                <DataTable embedded {...valuation.tableProps} rowKey={p => p.id} empty={<EmptyState title="Sin datos"/>} columns={[{ id: "c0", header: "Producto", priority: "primary", cell: (p) => <>{p.nombre}</> }, { id: "c1", header: "Stock", priority: "secondary", cell: (p) => <>{p.stockActual}</> }, { id: "c2", header: "Costo prom.", priority: "detail", cell: (p) => <>{currency(p.costoPromedio ?? "0")}</>, compare: (a, b) => compareDecimal(a.costoPromedio ?? "0", b.costoPromedio ?? "0") }, { id: "c3", header: "Valor", priority: "secondary", cell: (p) => <>{currency(p.valorTotal ?? "0")}</>, compare: (a, b) => compareDecimal(a.valorTotal ?? "0", b.valorTotal ?? "0") }]}/>
              </div>
            </div>)}
        </Tabs.Content>
      </Tabs.Root>
    </div>);
}
