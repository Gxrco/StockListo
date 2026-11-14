import { Select } from "@/components/ui/Select";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { api } from "@/lib/api";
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
function downloadCsv(filename: string, rows: (string | number)[][]) {
    const content = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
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
    function exportStock() {
        const rows = stockData?.data ?? [];
        downloadCsv("stock.csv", [
            ["Código", "Nombre", "Categoría", "Stock", "Costo promedio", "Valor total"],
            ...rows.map((p) => [p.codigo, p.nombre, p.categoria ?? "", p.stockActual, p.costoPromedio ?? 0, p.valorTotal ?? 0]),
        ]);
    }
    function exportMovements() {
        const rows = movData?.data ?? [];
        downloadCsv("movimientos.csv", [
            ["Fecha", "Tipo", "Producto", "Cantidad", "Costo unit.", "Saldo"],
            ...rows.map((m) => [formatDateTime(m.fecha), m.tipo, m.productoNombre ?? m.productoId, m.cantidad, m.costoUnitario ?? 0, m.saldo]),
        ]);
    }
    function exportExpiry() {
        const rows = expiryData?.data ?? [];
        downloadCsv("vencimientos.csv", [
            ["Producto", "Stock", "Vencimiento"],
            ...rows.map((l) => [l.productoNombre, l.cantidadActual, formatDate(l.fechaVencimiento)]),
        ]);
    }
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
                <Select value={stockCategory} onChange={(e) => setStockCategory(e.target.value)} placeholder="Todas las categorías" options={categories.map(c => ({ value: c.id, label: c.nombre }))}/>
              </div>
              <button onClick={exportStock} className="flex items-center gap-2 text-sm text-gray-600 hover:text-gray-800 border border-gray-200 rounded-btn px-3 py-2 transition-colors">
                <Download size={14}/>
                Exportar CSV
              </button>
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
              <div className="flex items-end gap-3">
                <div>
                  <label className="block text-[11px] text-gray-500 mb-1">Desde</label>
                  <input type="date" value={movFrom} onChange={(e) => setMovFrom(e.target.value)} className="h-9 px-3 border border-gray-200 rounded-btn text-sm focus:outline-none"/>
                </div>
                <div>
                  <label className="block text-[11px] text-gray-500 mb-1">Hasta</label>
                  <input type="date" value={movTo} onChange={(e) => setMovTo(e.target.value)} className="h-9 px-3 border border-gray-200 rounded-btn text-sm focus:outline-none"/>
                </div>
                {(movFrom || movTo) && (<button onClick={() => { setMovFrom(""); setMovTo(""); }} className="h-9 px-3 text-xs text-gray-500 border border-gray-200 rounded-btn hover:bg-gray-50">
                    Limpiar
                  </button>)}
              </div>
              <button onClick={exportMovements} className="flex items-center gap-2 text-sm text-gray-600 hover:text-gray-800 border border-gray-200 rounded-btn px-3 py-2 transition-colors">
                <Download size={14}/>
                Exportar CSV
              </button>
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
              <button onClick={exportExpiry} className="flex items-center gap-2 text-sm text-gray-600 hover:text-gray-800 border border-gray-200 rounded-btn px-3 py-2 transition-colors">
                <Download size={14}/>
                Exportar CSV
              </button>
            </div>
            <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
              <DataTable rows={expiryData?.data ?? []} rowKey={l => l.loteId} loading={expiryLoading} error={expiryError} onRetry={() => void expiryRefetch()} empty={<EmptyState title="Sin datos"/>} pagination={{ mode: "client", pageSize: 20 }} columns={[{ id: "c0", header: "Producto", cell: (l) => <>{l.productoNombre}</> }, { id: "c1", header: "Stock disponible", cell: (l) => <>{l.cantidadActual}</> }, { id: "c2", header: "Vence", cell: (l) => <>{formatDate(l.fechaVencimiento)}</> }]}/>
            </div>
          </div>
        </Tabs.Content>

        {/* Valuation Tab */}
        <Tabs.Content value="valuation">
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
