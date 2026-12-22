import { useEffect, useState, type ReactNode } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { currency, formatDate, fileTimestamp, lotLabel, type LotLabelData } from "@/lib/formatters";
import { useAuthStore } from "@/stores/authStore";
import { exportFilename } from "@/lib/download";
import { ColumnPicker, kardexColumns, normalizeKardexColumns, saveKardexColumns, type KardexColumn } from "@/components/ui/ColumnPicker";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { EmptyState } from "@/components/ui/EmptyState";
import type { KardexMovement, KardexPage } from "./Kardex";

interface Producto {
  codigo: string; nombre: string; unidadBase: string; categoria: { nombre: string } | null;
  costoPromedioPonderado: string;
}

type ReportLot = Omit<LotLabelData, "loteId"> & { id: string };

function printDateTime(iso: string): string {
  const [date, time] = fileTimestamp(new Date(iso)).split("_");
  return `${date.split("-").reverse().join("/")} ${time.slice(0, 2)}:${time.slice(2, 4)}`;
}

const movementColumns: { id: KardexColumn; cell: (row: KardexMovement, lots: Map<string, ReportLot>) => ReactNode }[] = [
  { id: "fecha", cell: row => <time dateTime={row.fecha_movimiento}>{printDateTime(row.fecha_movimiento)}</time> },
  { id: "tipo", cell: row => ({ INGRESO: "Ingreso", DESPACHO: "Despacho", AJUSTE: "Ajuste", DEVOLUCION: "Devolución" })[row.tipo] ?? row.tipo },
  { id: "referencia", cell: row => row.referencia ?? "—" },
  { id: "lote", cell: (row, lots) => {
    const lot = row.id_lote ? lots.get(row.id_lote) : undefined;
    return lot ? lotLabel({ ...lot, loteId: lot.id }) : row.id_lote?.slice(0, 8) ?? "—";
  } },
  { id: "usuario", cell: row => row.usuario_nombre ?? "—" },
  { id: "autorizo", cell: row => row.autorizador_nombre ?? "—" },
  { id: "cantidad", cell: row => row.cantidad < 0 ? `−${-row.cantidad}` : `+${row.cantidad}` },
  { id: "saldo", cell: row => row.saldo_calculado },
  { id: "costo", cell: row => row.costo_unitario === null ? "—" : currency(row.costo_unitario) },
];

function periodText(from: string, to: string): string {
  if (from && to) return `${formatDate(from)} al ${formatDate(to)}`;
  if (from) return `Desde ${formatDate(from)}`;
  return to ? `Hasta ${formatDate(to)}` : "Todo el historial";
}

export default function KardexImprimir() {
  const { productoId } = useParams();
  const [search, setSearch] = useSearchParams();
  const columns = normalizeKardexColumns(search.has("cols") ? search.get("cols")!.split(",") : null);
  const visibleColumns = movementColumns.filter(column => columns.includes(column.id));
  // A few columns fit an upright page; spread over a landscape one they are hard to follow.
  const wide = visibleColumns.length > 5;
  const from = search.get("from") ?? "", to = search.get("to") ?? "";
  const user = useAuthStore(s => s.user);
  const [generatedAt] = useState(() => new Date().toISOString());
  const filters = new URLSearchParams();
  if (from) filters.set("from", from);
  if (to) filters.set("to", to);
  const query = useQuery({
    queryKey: ["kardex", "print", productoId, from, to],
    enabled: !!productoId,
    queryFn: async () => {
      const [product, lots] = await Promise.all([
        api.get<{ data: Producto }>(`/products/${productoId}`),
        api.get<{ data: ReportLot[] }>(`/products/${productoId}/lots?include=all`),
      ]);
      const params = new URLSearchParams(filters);
      params.set("limit", "200");
      const rows: KardexMovement[] = [];
      const cursors = new Set<string>();
      let opening = 0;
      let cursor: string | null = null;
      do {
        const page = await api.get<KardexPage>(`/kardex/products/${productoId}?${params}`);
        if (!params.has("cursor")) opening = page.meta.saldoInicial;
        rows.push(...page.data);
        cursor = page.meta.nextCursor;
        if (!cursor) break;
        if (cursors.has(cursor)) throw new Error("Cursor repetido");
        cursors.add(cursor);
        params.set("cursor", cursor);
      } while (cursor);
      return { product: product.data, lots: new Map(lots.data.map(lot => [lot.id, lot])), rows, opening };
    },
  });
  const report = query.data;
  const code = report?.product.codigo;
  useEffect(() => {
    if (!code) return;
    const previous = document.title;
    document.title = exportFilename("kardex", code, undefined, new Date(generatedAt));
    return () => { document.title = previous; };
  }, [code, generatedAt]);
  const rows = report?.rows ?? [];
  const entradas = rows.reduce((total, row) => total + Math.max(row.cantidad, 0), 0);
  const salidas = rows.reduce((total, row) => total + Math.max(-row.cantidad, 0), 0);
  const closing = rows.length ? rows[rows.length - 1].saldo_calculado : report?.opening ?? 0;
  const footerText = `Generado con StockListo el ${printDateTime(generatedAt)} por ${user?.nombre ?? "Usuario autenticado"}`;
  return <article id="kardex-report" className="min-w-0 space-y-5 text-gray-800">
    <style>{`
      #kardex-report .report-header { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 24px; align-items: baseline; border-bottom: 2px solid #1f2937; padding-bottom: 14px; }
      #kardex-report .report-kind { color: hsl(var(--primary)); font-size: 14px; font-weight: 600; }
      #kardex-report .report-header h1 { font-size: 20px; font-weight: 700; line-height: 1.25; }
      #kardex-report .report-meta { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px 24px; margin-top: 4px; font-size: 13px; }
      #kardex-report .report-meta > div { display: flex; gap: 6px; }
      #kardex-report dt { color: #4b5563; }
      #kardex-report .report-summary { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 24px; font-size: 13px; }
      #kardex-report .report-summary > div { display: flex; align-items: baseline; gap: 6px; }
      #kardex-report .report-summary dd { font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }
      #kardex-report table { width: 100%; border-collapse: collapse; }
      #kardex-report th, #kardex-report td { padding: 8px; font-size: 13px; text-align: left; vertical-align: top; white-space: nowrap; border-bottom: 1px solid #e5e7eb; }
      #kardex-report th:first-child, #kardex-report td:first-child { padding-left: 0; }
      #kardex-report th:last-child, #kardex-report td:last-child { padding-right: 0; }
      #kardex-report th { color: #4b5563; font-size: 12px; font-weight: 600; border-bottom-color: #6b7280; }
      #kardex-report .col-referencia, #kardex-report .col-lote, #kardex-report .col-usuario, #kardex-report .col-autorizo { white-space: normal; overflow-wrap: break-word; }
      #kardex-report .col-referencia { min-width: 14ch; }
      #kardex-report .col-lote { min-width: 22ch; }
      #kardex-report .col-cantidad, #kardex-report .col-saldo, #kardex-report .col-costo { text-align: right; font-variant-numeric: tabular-nums; }
      #kardex-report td.col-saldo { font-weight: 600; }
      #kardex-report .report-footer { font-size: 12px; color: #4b5563; }
      @media screen and (max-width: 639px) { #kardex-report .report-header { grid-template-columns: minmax(0, 1fr); } }
      @page { size: A4 ${wide ? "landscape" : "portrait"}; margin: 12mm;
        @bottom-right { content: "Página " counter(page) " de " counter(pages); font-size: 8pt; color: #4b5563; }
      }
      @media print {
        body * { visibility: hidden; }
        #kardex-report, #kardex-report * { visibility: visible; }
        #root aside, #root header:not(#kardex-report header), #kardex-report .no-print { display: none !important; }
        #root > div { display: block !important; }
        html, body, #root, #root > div, main { height: auto !important; min-height: 0 !important; overflow: visible !important; background: white !important; }
        main, main > div { max-width: none !important; padding: 0 !important; }
        #kardex-report { width: 100%; max-width: none; margin: 0; padding: 0; color: black; }
        #kardex-report .report-sheet { margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; background: white; }
        #kardex-report .report-sheet > * + * { margin-top: 5mm; }
        #kardex-report .report-header, #kardex-report .report-summary { break-inside: avoid; }
        #kardex-report .report-header { padding-bottom: 3mm; }
        #kardex-report .report-kind { font-size: 10pt; }
        #kardex-report .report-header h1 { font-size: 14pt; }
        #kardex-report .report-meta, #kardex-report .report-summary { font-size: 9pt; }
        #kardex-report .report-summary dd { font-size: 11pt; }
        #kardex-report .report-movements { overflow: visible !important; }
        #kardex-report table { display: table; }
        #kardex-report thead { display: table-header-group; }
        #kardex-report tr { break-inside: avoid; page-break-inside: avoid; }
        #kardex-report th, #kardex-report td { padding: 1.2mm 1.5mm; font-size: 8.5pt; }
        #kardex-report th { font-size: 8pt; }
        #kardex-report .report-footer { font-size: 8pt; break-inside: avoid; }
      }
    `}</style>
    <div className="no-print flex flex-wrap items-center gap-3">
      <ButtonLink variant="ghost" to={`/kardex/${productoId}?${filters}`} className="-ml-4 mr-auto"><ArrowLeft size={16} aria-hidden="true" />Volver</ButtonLink>
      <ColumnPicker value={columns} onChange={value => { const next = new URLSearchParams(search); next.set("cols", value.join(",")); setSearch(next, { replace: true }); saveKardexColumns(value); }} />
      <Button disabled={!report || query.isFetching || !!query.error} onClick={() => window.print()}><Printer size={16} aria-hidden="true" />Imprimir / Guardar PDF</Button>
    </div>
    {query.isLoading && <p role="status">Cargando todos los movimientos…</p>}
    {query.error && <div role="alert" className="space-y-3"><p>{query.error instanceof ApiError ? query.error.problem.detail : "No se pudo cargar el Kardex completo."}</p><Button onClick={() => void query.refetch()}>Reintentar</Button></div>}
    {report && !query.error && <div className="report-sheet app-card space-y-5 p-4 sm:p-6">
      <header className="report-header break-words">
        <h1>{report.product.nombre}</h1>
        <p className="report-kind">Kardex de producto</p>
        <dl className="report-meta">
          {[["Código", report.product.codigo], ["Categoría", report.product.categoria?.nombre ?? "—"], ["Unidad", report.product.unidadBase], ["Periodo", periodText(from, to)]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </header>
      <dl aria-label="Resumen del Kardex" className="report-summary">
        {[["Saldo inicial", report.opening], ["Entradas", entradas], ["Salidas", salidas], ["Saldo final", closing], ["Costo promedio actual", currency(report.product.costoPromedioPonderado)]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <section className="report-movements overflow-x-auto" aria-label="Movimientos del Kardex" tabIndex={0}>
        <table className="print:table" aria-label="Movimientos del Kardex">
          <thead><tr>{visibleColumns.map(column => <th key={column.id} scope="col" className={`col-${column.id}`}>{kardexColumns.find(item => item.id === column.id)?.label}</th>)}</tr></thead>
          <tbody>{rows.length ? rows.map(row => <tr key={row.id}>
            {visibleColumns.map(column => <td key={column.id} className={`col-${column.id}`}>{column.cell(row, report.lots)}</td>)}
          </tr>) : <tr><td colSpan={visibleColumns.length}><EmptyState title="Sin movimientos en el rango seleccionado" /></td></tr>}</tbody>
        </table>
      </section>
      <footer className="report-footer">{footerText}</footer>
    </div>}
  </article>;
}
