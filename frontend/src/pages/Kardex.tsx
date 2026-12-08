import { SearchSelect } from "@/components/ui/SearchSelect";
import { fetchProductOptions, optionKey, productLabel, type ProductOption } from "@/lib/useRemoteOptions";
import { ExportMenu } from "@/components/ui/ExportMenu";
import { DateCell } from "@/components/ui/DateCell";
import { Input } from "@/components/ui/Input";
import { toast } from "@/components/ui/Toast";
import { useAuthStore } from "@/stores/authStore";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowLeft, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { compareDecimal, currency } from "@/lib/formatters";
import { StatusChip, tipoMovimientoChip } from "@/components/ui/StatusChip";
export interface KardexMovement {
    autoaprobada: boolean; autorizador_nombre: string | null; usuario_nombre: string | null;
    id: string; fecha_movimiento: string; tipo: string; referencia: string | null; id_lote: string | null;
    cantidad: number; costo_unitario: string | null; saldo_calculado: number; saldo_post_movimiento: number; descripcion: string | null;
}
export interface KardexPage {
    data: KardexMovement[];
    meta: { nextCursor: string | null; productoNombre?: string; saldoInicial: number };
}

async function downloadKardex(productId: string, format: string, filters: URLSearchParams) {
    const params = new URLSearchParams(filters);
    params.set("format", format);
    const request = () => {
        const token = useAuthStore.getState().tokens?.accessToken;
        return fetch(`/api/v1/kardex/products/${productId}/export?${params}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    };
    const originalToken = useAuthStore.getState().tokens?.accessToken;
    let response = await request();
    if (response.status === 401 && originalToken) {
        if (useAuthStore.getState().tokens?.accessToken === originalToken) await api.get("/auth/me");
        response = await request();
    }
    if (!response.ok) {
        const problem: { type?: string; detail?: unknown } | null = await response.json().catch(() => null);
        throw new ApiError({ type: problem?.type ?? "http_error", title: "Error", status: response.status,
            detail: typeof problem?.detail === "string" ? problem.detail : "No se pudo exportar el Kardex." });
    }
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `kardex-${productId}.${format}`;
    document.body.appendChild(anchor);
    try { anchor.click(); } finally {
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 0);
    }
}

export default function Kardex() {
    const navigate = useNavigate();
    const { productId: paramProductId } = useParams<{
        productId?: string;
    }>();
    const [productId, setProductId] = useState<string>(paramProductId ?? "");
    const [search] = useSearchParams();
    const [from, setFrom] = useState(search.get("from") ?? "");
    const [to, setTo] = useState(search.get("to") ?? "");
    const [exporting, setExporting] = useState(false);
    const [selectedProduct, setSelectedProduct] = useState<ProductOption | null>(null);
    const product = useQuery({
        queryKey: ["products", "kardex-selection", paramProductId],
        queryFn: () => api.get<{ data: ProductOption }>(`/products/${paramProductId}`),
        enabled: !!paramProductId && productId === paramProductId && !selectedProduct,
    });
    const params = new URLSearchParams({ limit: "50" });
    if (from)
        params.set("from", from);
    if (to)
        params.set("to", to);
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
    const filters = new URLSearchParams(params);
    filters.delete("limit");
    async function exportLedger(format: string) {
        if (format === "print") { navigate(`/kardex/${productId}/imprimir?${filters}`); return; }
        setExporting(true);
        try { await downloadKardex(productId, format, filters); }
        catch (error) { toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo exportar el Kardex."); }
        finally { setExporting(false); }
    }
    const rows = data?.pages.flatMap(page => page.data) ?? [];
    const meta = data?.pages[0]?.meta;
    return (<div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <button aria-label="Volver" onClick={() => navigate(-1)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 p-1.5 rounded-btn hover:bg-gray-100 text-gray-500 transition-colors">
          <ArrowLeft size={18}/>
        </button>
        <div>
          <h1 className="text-xl font-bold text-gray-800">Kardex</h1>
          {meta?.productoNombre && (<p className="text-sm text-gray-500">{meta.productoNombre}</p>)}
        </div>
        {productId && <div className="ml-auto"><ExportMenu formats={[{ id: "print", label: "Imprimir / PDF" }, { id: "csv", label: "CSV" }, { id: "xlsx", label: "Excel" }]} onExport={exportLedger} loading={exporting} /></div>}
      </div>

      {/* Filters */}
      <div className="bg-white rounded-card p-4 shadow-sm border border-gray-100 flex flex-wrap gap-4 items-end">
        <div className="flex-1 min-w-[200px]">
          <SearchSelect label="Producto" fetchPage={fetchProductOptions} getKey={optionKey} getLabel={productLabel}
            value={selectedProduct ?? (productId === paramProductId ? product.data?.data ?? null : null)}
            onChange={value => { setSelectedProduct(value); setProductId(value?.id ?? ""); }} placeholder="Seleccionar producto…" />
          {product.error && <p role="alert">{product.error instanceof ApiError ? product.error.problem.detail : "No se pudo cargar el producto seleccionado."}</p>}
        </div>

        <div>
          <Input label="Desde" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm h-9 px-3 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]"/>
        </div>

        <div>
          <Input label="Hasta" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm h-9 px-3 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]"/>
        </div>

        {(from || to) && (<button onClick={() => { setFrom(""); setTo(""); }} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 h-9 flex items-center gap-1.5 px-3 text-sm text-gray-500 hover:text-gray-700 border border-gray-200 rounded-btn transition-colors">
            <X size={14}/>
            Limpiar
          </button>)}
      </div>

      {/* Table */}
      <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
        <DataTable rows={rows} rowKey={r => r.id} loading={!!productId && isLoading} error={isFetchNextPageError ? null : error} onRetry={() => void refetch()} empty={<EmptyState title={productId ? "Sin movimientos en el rango seleccionado" : "Selecciona un producto para ver su kardex"}/>} columns={[{ id: "c0", header: "Fecha", priority: "primary", cell: (r) => <>
                    <DateCell iso={r.fecha_movimiento} />
                  </> }, { id: "c1", header: "Tipo", priority: "secondary", cell: (r) => <>{tipoMovimientoChip(r.tipo)}</> }, { id: "c2", header: "Cantidad", priority: "secondary", cell: (r) => <>
                    {r.cantidad > 0 ? `+${r.cantidad}` : r.cantidad}
                  </> }, { id: "c3", header: "Costo unit.", priority: "detail", cell: (r) => <>
                    {r.costo_unitario != null ? currency(r.costo_unitario) : "—"}
                  </>, compare: (a, b) => compareDecimal(a.costo_unitario ?? "0", b.costo_unitario ?? "0") }, { id: "c4", header: "Saldo", priority: "secondary", cell: (r) => <>
                    {r.saldo_calculado ?? r.saldo_post_movimiento}
                  </> }, { id: "autorizo", header: "Autorizó", priority: "detail", cell: (r) => <div className="flex flex-wrap items-center gap-2">{r.autorizador_nombre ?? "—"}{r.autoaprobada && <StatusChip variant="selfApproval" label="Autoaprobada" />}</div> }, { id: "c5", header: "Descripción", priority: "detail", cell: (r) => <>
                    {r.descripcion ?? "—"}
                  </> }]}/>
        {isFetchNextPageError && <p role="alert" className="p-4 text-sm text-red-600">{error instanceof ApiError ? error.problem.detail : "No se pudieron cargar más movimientos."}</p>}
        {hasNextPage && <div className="p-4"><button disabled={isFetchingNextPage} onClick={() => void fetchNextPage()} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-3 py-2 border rounded-btn text-sm disabled:opacity-50">{isFetchingNextPage ? "Cargando…" : isFetchNextPageError ? "Reintentar cargar más" : "Cargar más"}</button></div>}
      </div>
    </div>);
}
