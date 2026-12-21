import { useAuthStore } from "@/stores/authStore";
import { SearchSelect } from "@/components/ui/SearchSelect";
import { fetchProductOptions, optionKey, productLabel, type ProductOption } from "@/lib/useRemoteOptions";
import { ExportMenu } from "@/components/ui/ExportMenu";
import { DateCell } from "@/components/ui/DateCell";
import { Input } from "@/components/ui/Input";
import { toast } from "@/components/ui/Toast";
import { downloadFile } from "@/lib/download";
import { ColumnPicker, readKardexColumns, saveKardexColumns, type KardexColumn } from "@/components/ui/ColumnPicker";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowLeft, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { currency } from "@/lib/formatters";
import { useUrlFilters } from "@/lib/useUrlFilters";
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

/** Same ids and order as the column picker, the print view and the export. */
const ledgerColumns: (DataTableColumn<KardexMovement> & { id: KardexColumn })[] = [
    { id: "fecha", header: "Fecha", priority: "primary", cell: r => <DateCell iso={r.fecha_movimiento} /> },
    { id: "tipo", header: "Tipo", priority: "secondary", cell: r => tipoMovimientoChip(r.tipo) },
    { id: "referencia", header: "Referencia", priority: "detail", cell: r => <span className="[overflow-wrap:anywhere]" title={r.referencia ?? undefined}>{r.referencia && r.referencia.length > 20 ? `${r.referencia.slice(0, 8)}…` : r.referencia ?? "—"}</span> },
    { id: "lote", header: "Lote", priority: "detail", cell: r => <span title={r.id_lote ?? undefined}>{r.id_lote?.slice(0, 8) ?? "—"}</span> },
    { id: "usuario", header: "Usuario", priority: "detail", cell: r => r.usuario_nombre ?? "—" },
    { id: "autorizo", header: "Autorizó", priority: "detail", cell: r => <div className="flex flex-wrap items-center gap-2">{r.autorizador_nombre ?? "—"}{r.autoaprobada && <StatusChip variant="selfApproval" label="Autoaprobada" />}</div> },
    { id: "cantidad", header: "Cantidad", priority: "secondary", cell: r => r.cantidad > 0 ? `+${r.cantidad}` : r.cantidad },
    { id: "saldo", header: "Saldo", priority: "secondary", cell: r => r.saldo_calculado ?? r.saldo_post_movimiento },
    { id: "costo", header: "Costo unit.", priority: "detail", cell: r => r.costo_unitario != null ? currency(r.costo_unitario) : "—" },
];
const descriptionColumn: DataTableColumn<KardexMovement> = { id: "descripcion", header: "Descripción", priority: "detail", cell: r => r.descripcion ?? "—" };

export default function Kardex() {
    const user = useAuthStore(s => s.user);
    const navigate = useNavigate();
    const [columns, setColumns] = useState(readKardexColumns);
    const { productId = "" } = useParams<{ productId?: string }>();
    const { get, update } = useUrlFilters();
    const from = get("from"), to = get("to");
    const [exporting, setExporting] = useState(false);
    const [picked, setPicked] = useState<ProductOption | null>(null);
    const selectedProduct = picked?.id === productId ? picked : null;
    const product = useQuery({
        queryKey: ["products", "kardex-selection", productId],
        queryFn: () => api.get<{ data: ProductOption }>(`/products/${productId}`),
        enabled: !!productId && !selectedProduct,
    });
    const params = new URLSearchParams({ limit: "50" });
    if (from)
        params.set("from", from);
    if (to)
        params.set("to", to);
    const { data, isLoading, isPlaceholderData, error, refetch, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = useInfiniteQuery<KardexPage>({
        queryKey: ["kardex", productId, user?.id, user?.rol, from, to],
        placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === productId && previousQuery?.queryKey[2] === user?.id && previousQuery?.queryKey[3] === user?.rol ? keepPreviousData(previous) : undefined,
        initialPageParam: "",
        queryFn: ({ pageParam }) => {
            const pageParams = new URLSearchParams(params);
            if (pageParam) pageParams.set("cursor", String(pageParam));
            return api.get<KardexPage>(`/kardex/products/${productId}?${pageParams}`);
        },
        getNextPageParam: (page) => page.meta.nextCursor ?? undefined,
        enabled: !!productId,
    });
    const filters = new URLSearchParams(params);
    filters.delete("limit");
    async function exportLedger(format: string) {
        if (format === "print") { const printParams = new URLSearchParams(filters); printParams.set("cols", columns.join(",")); navigate(`/kardex/${productId}/imprimir?${printParams}`); return; }
        setExporting(true);
        try {
            const exportParams = new URLSearchParams(filters);
            exportParams.set("format", format);
            exportParams.set("columns", columns.join(","));
            await downloadFile(`/kardex/products/${productId}/export?${exportParams}`, { resource: "kardex", identifier: (selectedProduct ?? product.data?.data)?.codigo, ext: format });
        }
        catch (error) { toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo exportar el Kardex."); }
        finally { setExporting(false); }
    }
    function chooseProduct(value: ProductOption | null) {
        setPicked(value);
        const range = filters.toString();
        navigate(`/kardex${value ? `/${value.id}` : ""}${range ? `?${range}` : ""}`, { replace: true });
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
        {productId && <div className="ml-auto flex flex-wrap gap-3"><ColumnPicker value={columns} onChange={value => { setColumns(value); saveKardexColumns(value); }} /><ExportMenu formats={[{ id: "print", label: "Imprimir / PDF" }, { id: "csv", label: "CSV" }, { id: "xlsx", label: "Excel" }]} onExport={exportLedger} loading={exporting} /></div>}
      </div>

      {/* Filters */}
      <div className="bg-white rounded-card p-4 shadow-sm border border-gray-100 flex flex-wrap gap-4 items-end">
        <div className="flex-1 min-w-[200px]">
          <SearchSelect label="Producto" fetchPage={fetchProductOptions} getKey={optionKey} getLabel={productLabel}
            value={selectedProduct ?? (productId ? product.data?.data ?? null : null)}
            onChange={chooseProduct} placeholder="Seleccionar producto…" />
          {product.error && <p role="alert">{product.error instanceof ApiError ? product.error.problem.detail : "No se pudo cargar el producto seleccionado."}</p>}
        </div>

        {productId && <>
        <div>
          <Input label="Desde" type="date" value={from} onChange={(e) => update({ from: e.target.value })} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm h-9 px-3 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]"/>
        </div>

        <div>
          <Input label="Hasta" type="date" value={to} onChange={(e) => update({ to: e.target.value })} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm h-9 px-3 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]"/>
        </div>

        {(from || to) && (<button onClick={() => { update({ from: null, to: null }); }} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 h-9 flex items-center gap-1.5 px-3 text-sm text-gray-500 hover:text-gray-700 border border-gray-200 rounded-btn transition-colors">
            <X size={14}/>
            Limpiar
          </button>)}
        </>}
      </div>

      {/* Table */}
      {!productId ? <EmptyState title="Selecciona un producto para ver su kardex" /> : <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
        <DataTable rows={rows} rowKey={r => r.id} refreshing={isPlaceholderData} loading={isLoading} error={isFetchNextPageError ? null : error} onRetry={() => void refetch()} empty={<EmptyState title="Sin movimientos en el rango seleccionado"/>} columns={[...ledgerColumns.filter(column => columns.includes(column.id)), descriptionColumn]}/>
        {isFetchNextPageError && <p role="alert" className="p-4 text-sm text-red-600">{error instanceof ApiError ? error.problem.detail : "No se pudieron cargar más movimientos."}</p>}
        {hasNextPage && <div className="p-4"><button disabled={isFetchingNextPage} onClick={() => void fetchNextPage()} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-3 py-2 border rounded-btn text-sm disabled:opacity-50">{isFetchingNextPage ? "Cargando…" : isFetchNextPageError ? "Reintentar cargar más" : "Cargar más"}</button></div>}
      </div>}
    </div>);
}
