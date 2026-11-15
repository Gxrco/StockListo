import { useState, type ReactNode, type Key } from "react";
import { ApiError } from "@/lib/api";
import { EmptyState } from "./EmptyState";
import { Skeleton } from "./Skeleton";
export interface DataTableColumn<T> {
    id: string;
    header: string;
    cell: (row: T) => ReactNode;
    compare?: (a: T, b: T) => number;
}
export interface DataTableProps<T> {
    columns: DataTableColumn<T>[];
    rows: T[];
    rowKey: (row: T) => Key;
    loading?: boolean;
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
export function DataTable<T>({ columns, rows, rowKey, loading, error, onRetry, empty, filter, pagination }: DataTableProps<T>) {
    const [search, setSearch] = useState("");
    const [sort, setSort] = useState<{
        id: string;
        descending: boolean;
    } | null>(null);
    const [clientPage, setClientPage] = useState(1);
    let visible = filter ? rows.filter(row => filter.text(row).toLocaleLowerCase().includes(search.toLocaleLowerCase())) : [...rows];
    const comparator = columns.find(column => column.id === sort?.id)?.compare;
    if (comparator)
        visible.sort((a, b) => comparator(a, b) * (sort?.descending ? -1 : 1));
    const total = pagination?.mode === "server" ? pagination.total : visible.length;
    const pages = pagination ? Math.max(1, Math.ceil(total / pagination.pageSize)) : 1;
    const page = pagination?.mode === "server" ? pagination.page : Math.min(clientPage, pages);
    const changePage = (next: number) => pagination?.mode === "server" ? pagination.onPageChange(next) : setClientPage(next);
    if (pagination?.mode === "client")
        visible = visible.slice((page - 1) * pagination.pageSize, page * pagination.pageSize);
    return <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
    {filter && <div className="p-3 border-b border-gray-100"><input aria-label="Filtrar tabla" placeholder={filter.placeholder ?? "Buscar..."} value={search} onChange={e => { setSearch(e.target.value); setClientPage(1); }} className="h-9 px-3 border border-gray-200 rounded-btn text-sm"/></div>}
    <div className="max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="Tabla de datos"><table className="w-full min-w-[600px] md:min-w-0" aria-busy={!!loading}>
      <thead><tr className="border-b border-gray-100 bg-gray-50">{columns.map(column => <th key={column.id} aria-sort={sort?.id === column.id ? sort.descending ? "descending" : "ascending" : undefined} className="px-4 py-3 text-left text-[11px] uppercase tracking-wide font-medium text-gray-400">{column.compare ? <button className="uppercase tracking-wide" onClick={() => { setSort({ id: column.id, descending: sort?.id === column.id && !sort.descending }); setClientPage(1); }}>{column.header} {sort?.id === column.id ? sort.descending ? "↓" : "↑" : "↕"}</button> : column.header}</th>)}</tr></thead>
      <tbody>{error ? <tr><td colSpan={columns.length}><div role="alert" className="px-5 py-10 text-center bg-red-50 text-red-700"><p className="text-sm font-semibold">No se pudieron cargar los datos</p><p className="mt-2 text-sm">{error instanceof ApiError ? error.problem.detail : "Intenta de nuevo."}</p>{onRetry && <button className="mt-3 text-sm underline" onClick={onRetry}>Reintentar</button>}</div></td></tr> : loading ? <tr><td colSpan={columns.length}><div role="status" aria-label="Cargando datos" className="p-4 space-y-4">{Array.from({ length: 5 }, (_, i) => <div key={i} className="flex gap-4">{columns.map(column => <Skeleton key={column.id} className="flex-1"/>)}</div>)}</div></td></tr> : visible.length === 0 ? <tr><td colSpan={columns.length}>{empty ?? <EmptyState />}</td></tr> : visible.map(row => <tr key={rowKey(row)} className="border-b border-gray-50 hover:bg-gray-50 transition-colors">{columns.map(column => <td key={column.id} className="px-4 py-3 text-xs text-gray-600">{column.cell(row)}</td>)}</tr>)}</tbody>
    </table></div>
    {pagination && !loading && !error && <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap gap-3 items-center justify-between text-xs text-gray-400"><span>{total} registros</span><div className="flex items-center gap-3"><button className="px-3 py-1 border rounded disabled:opacity-40" disabled={page <= 1} onClick={() => changePage(page - 1)}>Anterior</button><span>pág. {page} / {pages}</span><button className="px-3 py-1 border rounded disabled:opacity-40" disabled={page >= pages} onClick={() => changePage(page + 1)}>Siguiente</button></div></div>}
  </div>;
}
