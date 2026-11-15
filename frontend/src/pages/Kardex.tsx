import { Select } from "@/components/ui/Select";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowLeft, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { compareDecimal, currency, formatDateTime } from "@/lib/formatters";
import { StatusChip, tipoMovimientoChip } from "@/components/ui/StatusChip";
interface KardexPage {
    data: { autoaprobada: boolean; autorizador_nombre: string | null; id: string; fecha_movimiento: string; tipo: string; cantidad: number; costo_unitario: string | null; saldo_calculado: number; saldo_post_movimiento: number; descripcion: string | null }[];
    meta: { nextCursor: string | null; productoNombre?: string };
}
export default function Kardex() {
    const navigate = useNavigate();
    const { productId: paramProductId } = useParams<{
        productId?: string;
    }>();
    const [productId, setProductId] = useState<string>(paramProductId ?? "");
    const [from, setFrom] = useState("");
    const [to, setTo] = useState("");
    const { data: productsData, isLoading: productsLoading, error: productsError } = useQuery({
        queryKey: ["products-selector"],
        queryFn: () => api.get<any>("/products?status=active&perPage=200"),
    });
    const products: any[] = productsData?.data ?? [];
    const productsErrorMessage = productsError instanceof ApiError
        ? productsError.problem.detail
        : productsError
            ? "No se pudo cargar el listado de productos."
            : null;
    const params = new URLSearchParams({ limit: "50" });
    if (from)
        params.set("from", new Date(from + "T00:00:00").toISOString());
    if (to)
        params.set("to", new Date(to + "T23:59:59").toISOString());
    const { data, isLoading, error, refetch, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = useInfiniteQuery({
        queryKey: ["kardex", productId, from, to],
        initialPageParam: "",
        queryFn: ({ pageParam }) => {
            const pageParams = new URLSearchParams(params);
            if (pageParam) pageParams.set("cursor", pageParam);
            return api.get<KardexPage>(`/kardex/products/${productId}?${pageParams}`);
        },
        getNextPageParam: (page) => page.meta.nextCursor ?? undefined,
        enabled: !!productId,
    });
    const rows = data?.pages.flatMap(page => page.data) ?? [];
    const meta = data?.pages[0]?.meta;
    return (<div className="space-y-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button onClick={() => navigate(-1)} className="p-1.5 rounded-btn hover:bg-gray-100 text-gray-500 transition-colors">
          <ArrowLeft size={18}/>
        </button>
        <div>
          <h1 className="text-xl font-bold text-gray-800">Kardex</h1>
          {meta?.productoNombre && (<p className="text-sm text-gray-500">{meta.productoNombre}</p>)}
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-card p-4 shadow-sm border border-gray-100 flex flex-wrap gap-4 items-end">
        <div className="flex-1 min-w-[200px]">
          <label className="block text-[11px] text-gray-500 mb-1">Producto</label>
          <Select value={productId} onChange={(e) => setProductId(e.target.value)} disabled={productsLoading || !!productsErrorMessage} placeholder={productsLoading ? "Cargando productos…" : "Seleccionar producto…"} options={products.map(p => ({ value: p.id, label: `${p.nombre} (${p.codigo})` }))}/>
          {productsErrorMessage && (<p className="mt-1 text-xs text-red-600">{productsErrorMessage}</p>)}
          {!productsLoading && !productsErrorMessage && products.length === 0 && (<p className="mt-1 text-xs text-gray-400">No hay productos activos para mostrar.</p>)}
        </div>

        <div>
          <label className="block text-[11px] text-gray-500 mb-1">Desde</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 px-3 border border-gray-200 rounded-btn text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]"/>
        </div>

        <div>
          <label className="block text-[11px] text-gray-500 mb-1">Hasta</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 px-3 border border-gray-200 rounded-btn text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]"/>
        </div>

        {(from || to) && (<button onClick={() => { setFrom(""); setTo(""); }} className="h-9 flex items-center gap-1.5 px-3 text-sm text-gray-500 hover:text-gray-700 border border-gray-200 rounded-btn transition-colors">
            <X size={14}/>
            Limpiar
          </button>)}
      </div>

      {/* Table */}
      <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
        <DataTable rows={rows} rowKey={r => r.id} loading={!!productId && isLoading} error={isFetchNextPageError ? null : error} onRetry={() => void refetch()} empty={<EmptyState title={productId ? "Sin movimientos en el rango seleccionado" : "Selecciona un producto para ver su kardex"}/>} columns={[{ id: "c0", header: "Fecha", cell: (r) => <>
                    {formatDateTime(r.fecha_movimiento)}
                  </> }, { id: "c1", header: "Tipo", cell: (r) => <>{tipoMovimientoChip(r.tipo)}</> }, { id: "c2", header: "Cantidad", cell: (r) => <>
                    {r.cantidad > 0 ? `+${r.cantidad}` : r.cantidad}
                  </> }, { id: "c3", header: "Costo unit.", cell: (r) => <>
                    {r.costo_unitario != null ? currency(r.costo_unitario) : "—"}
                  </>, compare: (a, b) => compareDecimal(a.costo_unitario ?? "0", b.costo_unitario ?? "0") }, { id: "c4", header: "Saldo", cell: (r) => <>
                    {r.saldo_calculado ?? r.saldo_post_movimiento}
                  </> }, { id: "autorizo", header: "Autorizó", cell: (r) => <div className="flex flex-wrap items-center gap-2">{r.autorizador_nombre ?? "—"}{r.autoaprobada && <StatusChip variant="selfApproval" label="Autoaprobada" />}</div> }, { id: "c5", header: "Descripción", cell: (r) => <>
                    {r.descripcion ?? "—"}
                  </> }]}/>
        {isFetchNextPageError && <p role="alert" className="p-4 text-sm text-red-600">{error instanceof ApiError ? error.problem.detail : "No se pudieron cargar más movimientos."}</p>}
        {hasNextPage && <div className="p-4"><button disabled={isFetchingNextPage} onClick={() => void fetchNextPage()} className="px-3 py-2 border rounded-btn text-sm disabled:opacity-50">{isFetchingNextPage ? "Cargando…" : isFetchNextPageError ? "Reintentar cargar más" : "Cargar más"}</button></div>}
      </div>
    </div>);
}
