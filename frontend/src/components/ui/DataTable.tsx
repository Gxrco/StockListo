import { cn } from "@/lib/utils";
import { useState, type ReactNode, type Key } from "react";
import { ApiError } from "@/lib/api";
import { EmptyState } from "./EmptyState";
import { Skeleton } from "./Skeleton";
import { usePhoneLayout } from "./usePhoneLayout";
export interface DataTableColumn<T> {
    id: string;
    header: string;
    cell: (row: T) => ReactNode;
    /** Sorts the loaded rows. Offered only when every row is loaded. */
    compare?: (a: T, b: T) => number;
    /** The server can sort by this column id (needs `onSortChange`). */
    sortable?: boolean;
    /** Unspecified columns become details when any priority is declared. */
    priority?: "primary" | "secondary" | "detail";
}
export interface DataTableSort {
    id: string;
    descending: boolean;
}
export interface DataTableProps<T> {
    /** The table already sits flush inside a card or panel: do not draw a second frame. */
    embedded?: boolean;
    /** Extra classes for a row (or its card), e.g. to mark it as selected. */
    rowClassName?: (row: T) => string | undefined;
    /** Server-side order of the whole list; replaces local sorting when `onSortChange` is given. */
    sort?: DataTableSort | null;
    onSortChange?: (sort: DataTableSort) => void;
    columns: DataTableColumn<T>[];
    rows: T[];
    rowKey: (row: T) => Key;
    /** Below md, replaces the default card (first primary, next two secondary, rest detail). */
    mobileCard?: (row: T) => ReactNode;
    hasMore?: boolean;
    /** Enables accumulated-row mode instead of page controls; the caller appends rows. */
    onLoadMore?: () => void;
    loadingMore?: boolean;
    total?: number;
    loading?: boolean;
    refreshing?: boolean;
    error?: unknown;
    onRetry?: () => void;
    empty?: ReactNode;
    filter?: {
        text: (row: T) => string;
        placeholder?: string;
    };
    pagination?: {
        mode: "client";
        pageSize: number;
    } | {
        mode: "server";
        page: number;
        pageSize: number;
        total: number;
        onPageChange: (page: number) => void;
    };
}
export function DataTable<T>({ columns, rows, rowKey, loading, refreshing = false, error, onRetry, empty, filter, pagination, embedded = false, rowClassName, mobileCard, hasMore, onLoadMore, loadingMore, total: remoteTotal, sort: remoteSort, onSortChange }: DataTableProps<T>) {
    const phone = usePhoneLayout();
    const loadMoreMode = onLoadMore !== undefined;
    const [search, setSearch] = useState("");
    const [localSort, setLocalSort] = useState<DataTableSort | null>(null);
    // Sorting part of a list would pass off "highest of this page" as "highest of all".
    const partial = !!hasMore || (!loadMoreMode && pagination?.mode === "server" && pagination.total > pagination.pageSize);
    const sort = onSortChange ? remoteSort ?? null : partial ? null : localSort;
    const canSort = (column: DataTableColumn<T>) => onSortChange ? !!column.sortable : !!column.compare && !partial;
    const [clientPage, setClientPage] = useState(1);
    let visible = filter ? rows.filter(row => filter.text(row).toLocaleLowerCase().includes(search.toLocaleLowerCase())) : [...rows];
    const comparator = onSortChange ? undefined : columns.find(column => column.id === sort?.id)?.compare;
    if (comparator)
        visible.sort((a, b) => comparator(a, b) * (sort?.descending ? -1 : 1));
    const total = !loadMoreMode && pagination?.mode === "server" ? pagination.total : visible.length;
    const pages = !loadMoreMode && pagination ? Math.max(1, Math.ceil(total / pagination.pageSize)) : 1;
    const page = pagination?.mode === "server" ? pagination.page : Math.min(clientPage, pages);
    const changePage = (next: number) => pagination?.mode === "server" ? pagination.onPageChange(next) : setClientPage(next);
    if (!loadMoreMode && pagination?.mode === "client")
        visible = visible.slice((page - 1) * pagination.pageSize, page * pagination.pageSize);
    const toggleSort = (id: string) => {
        const next = { id, descending: sort?.id === id && !sort.descending };
        if (onSortChange) { onSortChange(next); return; }
        setLocalSort(next);
        setClientPage(1);
    };
    const hasPriorities = columns.some(column => column.priority);
    const priority = (column: DataTableColumn<T>, index: number) => hasPriorities
        ? column.priority ?? "detail"
        : index === 0 ? "primary" : index < 3 ? "secondary" : "detail";
    const fields = (row: T, detail: boolean) => columns.map((column, index) => {
        const level = priority(column, index);
        if ((level === "detail") !== detail) return null;
        return <div key={column.id} className="min-w-0 break-words">
            <dt className="text-xs text-gray-600">{column.header}</dt>
            <dd className={level === "primary" ? "font-semibold text-base text-gray-900" : "text-sm text-gray-700"}>{column.cell(row)}</dd>
        </div>;
    });
    const state = error ? <div role="alert" className="px-5 py-10 text-center bg-red-50 text-red-700"><p className="text-sm font-semibold">No se pudieron cargar los datos</p><p className="mt-2 text-sm">{error instanceof ApiError ? error.problem.detail : "Intenta de nuevo."}</p>{onRetry && <button type="button" className="mt-3 text-sm underline pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={onRetry}>Reintentar</button>}</div>
        : loading ? <div role="status" aria-label="Cargando datos" className="p-4 space-y-4">{Array.from({ length: 5 }, (_, i) => <div key={i} className="flex gap-4">{columns.map(column => <Skeleton key={column.id} className="flex-1"/>)}</div>)}</div>
        : visible.length === 0 ? empty ?? <EmptyState /> : null;
    return <div className={embedded ? undefined : "bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden"}>
    {filter && <div className="p-3 border-b border-gray-100"><input aria-label="Filtrar tabla" placeholder={filter.placeholder ?? "Buscar..."} value={search} onChange={e => { setSearch(e.target.value); setClientPage(1); }} className="h-9 max-w-full px-3 border border-gray-200 rounded-btn text-base md:text-sm pointer-coarse:min-h-11"/></div>}
    {phone ? <div className="p-3 space-y-3" aria-busy={!!loading || refreshing}>
      {columns.some(canSort) && <div className="flex flex-wrap gap-2" role="group" aria-label="Ordenar datos">{columns.filter(canSort).map(column => <button type="button" key={column.id} aria-label={`Ordenar por ${column.header}${sort?.id === column.id ? sort.descending ? ", descendente" : ", ascendente" : ""}`} className="rounded-btn border px-3 py-2 text-sm pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => toggleSort(column.id)}>{column.header} {sort?.id === column.id ? sort.descending ? "↓" : "↑" : "↕"}<span className="sr-only">{sort?.id === column.id ? sort.descending ? " descendente" : " ascendente" : ""}</span></button>)}</div>}
      {state ?? <ul aria-label="Registros" className="space-y-3 animate-in fade-in-0 duration-150 motion-reduce:animate-none transition-opacity" style={{ opacity: refreshing ? 0.6 : 1 }}>{visible.map(row => <li key={rowKey(row)} className={cn("rounded-card border border-gray-200 p-4 min-w-0 break-words", rowClassName?.(row))}>
        {mobileCard ? mobileCard(row) : <><dl className="space-y-3">{fields(row, false)}</dl>{columns.some((column, index) => priority(column, index) === "detail") && <details className="mt-3"><summary className="cursor-pointer text-sm text-[hsl(var(--primary))] pointer-coarse:min-h-11 content-center">Ver detalles</summary><dl className="mt-3 space-y-3">{fields(row, true)}</dl></details>}</>}
      </li>)}</ul>}
    </div> : <div className="max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="Tabla de datos"><table className="w-full min-w-[600px] md:min-w-0" aria-busy={!!loading || refreshing}>
      <thead><tr className="border-b border-gray-100 bg-gray-50">{columns.map(column => <th key={column.id} aria-sort={sort?.id === column.id ? sort.descending ? "descending" : "ascending" : undefined} className="px-4 py-3 text-left text-[11px] font-medium text-gray-400">{canSort(column) ? <button type="button" className=" pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => toggleSort(column.id)}>{column.header} {sort?.id === column.id ? sort.descending ? "↓" : "↑" : "↕"}</button> : column.header}</th>)}</tr></thead>
      <tbody className={state === null ? "animate-in fade-in-0 duration-150 motion-reduce:animate-none transition-opacity" : undefined} style={{ opacity: refreshing ? 0.6 : 1 }}>{state !== null ? <tr><td colSpan={columns.length}>{state}</td></tr> : visible.map(row => <tr key={rowKey(row)} className={cn("border-b border-gray-50 hover:bg-gray-50 transition-colors", rowClassName?.(row))}>{columns.map(column => <td key={column.id} className="px-4 py-3 text-xs text-gray-600">{column.cell(row)}</td>)}</tr>)}</tbody>
    </table></div>}
    {loadMoreMode && !loading && !error && <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap gap-3 items-center justify-between text-xs text-gray-600"><span role="status">{visible.length.toLocaleString("es-GT")}{remoteTotal !== undefined ? ` de ${remoteTotal.toLocaleString("es-GT")}` : " registros"}</span>{(hasMore || loadingMore) && <button type="button" className="px-3 py-1 border rounded-btn bg-white text-gray-700 shadow-sm hover:bg-gray-50 transition-colors disabled:opacity-40 pointer-coarse:min-h-11 pointer-coarse:min-w-11" disabled={!!loadingMore} onClick={onLoadMore}>{loadingMore ? "Cargando más…" : "Cargar más"}</button>}</div>}

    {!loadMoreMode && pagination && !loading && !error && <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap gap-3 items-center justify-between text-xs text-gray-400"><span>{total} registros</span><div className="flex items-center gap-3"><button type="button" className="px-3 py-1 border rounded-btn bg-white text-gray-700 shadow-sm hover:bg-gray-50 transition-colors disabled:opacity-40 pointer-coarse:min-h-11 pointer-coarse:min-w-11" disabled={page <= 1} onClick={() => changePage(page - 1)}>Anterior</button><span>pág. {page} / {pages}</span><button type="button" className="px-3 py-1 border rounded-btn bg-white text-gray-700 shadow-sm hover:bg-gray-50 transition-colors disabled:opacity-40 pointer-coarse:min-h-11 pointer-coarse:min-w-11" disabled={page >= pages} onClick={() => changePage(page + 1)}>Siguiente</button></div></div>}
  </div>;
}
