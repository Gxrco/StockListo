import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { currency, formatDate, formatDateTime, fileTimestamp, lotLabel, type LotLabelData } from "@/lib/formatters";
import { useAuthStore } from "@/stores/authStore";
import { exportFilename } from "@/lib/download";
import { ColumnPicker, kardexColumns, normalizeKardexColumns, saveKardexColumns, type KardexColumn } from "@/components/ui/ColumnPicker";
import { Button } from "@/components/ui/Button";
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
  { id: "tipo", cell: row => <span className={`movement-type type-${row.tipo.toLowerCase()}`}>{({ INGRESO: "Ingreso", DESPACHO: "Despacho", AJUSTE: "Ajuste", DEVOLUCION: "Devolución" })[row.tipo] ?? row.tipo}</span> },
  { id: "referencia", cell: row => row.referencia ?? "—" },
  { id: "lote", cell: (row, lots) => {
    const lot = row.id_lote ? lots.get(row.id_lote) : undefined;
    return lot ? lotLabel({ ...lot, loteId: lot.id }) : row.id_lote?.slice(0, 8) ?? "—";
  } },
  { id: "usuario", cell: row => row.usuario_nombre ?? "—" },
  { id: "autorizo", cell: row => row.autorizador_nombre ?? "—" },
  { id: "cantidad", cell: row => <span className={row.cantidad < 0 ? "quantity-out" : "quantity-in"}>{row.cantidad < 0 ? `−${-row.cantidad}` : `+${row.cantidad}`}</span> },
  { id: "saldo", cell: row => row.saldo_calculado },
  { id: "costo", cell: row => row.costo_unitario === null ? "—" : currency(row.costo_unitario) },
];

export default function KardexImprimir() {
  const { productoId } = useParams();
  const [search, setSearch] = useSearchParams();
  const columns = normalizeKardexColumns(search.has("cols") ? search.get("cols")!.split(",") : null);
  const visibleColumns = movementColumns.filter(column => columns.includes(column.id));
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
  const footerText = `Generado ${formatDateTime(generatedAt)} por ${user?.nombre ?? "Usuario autenticado"}`;
  return <article id="kardex-report" className="min-w-0 space-y-5 text-gray-800">
    <style>{`
      #kardex-report { --report-line: #dce6e6; }
      #kardex-report .report-header { overflow: hidden; border: 1px solid var(--report-line); border-radius: 12px; }
      #kardex-report .brand-band { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 16px 20px; background: hsl(var(--primary)); color: white; }
      #kardex-report .brand-band p { font-size: 24px; font-weight: 800; letter-spacing: -.6px; }
      #kardex-report .brand-band span { font-size: 13px; font-weight: 600; }
      #kardex-report .product-block { padding: 18px 20px; background: #f5fafa; }
      #kardex-report .product-block h1 { margin-bottom: 12px; }
      #kardex-report .product-block dt { color: #597071; font-size: 11px; text-transform: uppercase; letter-spacing: .5px; }
      #kardex-report .report-summary > div { border: 1px solid var(--report-line); border-top: 3px solid hsl(var(--primary)); border-radius: 8px; padding: 12px; background: #f5fafa; }
      #kardex-report .report-summary dt { color: #597071; font-size: 11px; }
      #kardex-report .report-summary dd { margin-top: 6px; font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
      #kardex-report .report-movements { border: 1px solid var(--report-line); border-radius: 8px; }
      #kardex-report table { width: 100%; min-width: 1000px; table-layout: auto; border-collapse: collapse; }
      #kardex-report th, #kardex-report td { padding: 8px 6px; font-size: 12px; text-align: left; overflow-wrap: normal; white-space: nowrap; border-bottom: 1px solid var(--report-line); }
      #kardex-report th { background: #e5f1f0; color: #214f50; font-size: 10px; font-weight: 700; }
      #kardex-report tbody tr:nth-child(even) { background: #f3f7f7; }
      #kardex-report .col-lote, #kardex-report .col-usuario, #kardex-report .col-autorizo { white-space: normal; overflow-wrap: anywhere; min-width: 6ch; }
      #kardex-report .col-cantidad, #kardex-report .col-saldo, #kardex-report .col-costo { text-align: right; font-variant-numeric: tabular-nums; }
      #kardex-report .quantity-in { color: #1e614d; }
      #kardex-report .quantity-out { color: #9b2c2c; }
      #kardex-report td.col-saldo { font-weight: 800; color: #214f50; }
      #kardex-report .movement-type { display: inline-block; border-radius: 4px; padding: 2px 4px; background: #e7edf3; color: #334e68; font-size: 10px; font-weight: 600; }
      #kardex-report .type-ingreso { background: #d9eee7; color: #1e614d; }
      #kardex-report .type-despacho { background: #fff0d8; color: #855416; }
      #kardex-report .type-ajuste { background: #ebe4f5; color: #66418b; }
      #kardex-report .type-devolucion { background: #dceef8; color: #235b7b; }
      #kardex-report .report-footer { border-top: 1px solid var(--report-line); padding-top: 10px; font-size: 11px; color: #597071; }
      @page { size: A4 landscape; margin: 12mm;
        @bottom-left { content: ${JSON.stringify(footerText)}; font-size: 8pt; color: #597071; }
        @bottom-right { content: "Página " counter(page) " de " counter(pages); font-size: 8pt; color: #597071; }
      }
      @media print {
        body * { visibility: hidden; }
        #kardex-report, #kardex-report * { visibility: visible; print-color-adjust: exact; -webkit-print-color-adjust: exact; box-shadow: none !important; }
        #root aside, #root header:not(#kardex-report header), #kardex-report .no-print { display: none !important; }
        #root > div { display: block !important; }
        html, body, #root, #root > div, main { height: auto !important; min-height: 0 !important; overflow: visible !important; background: white !important; }
        main, main > div { max-width: none !important; padding: 0 !important; }
        #kardex-report { width: 100%; margin: 0; padding: 0; font-size: 11px; }
        #kardex-report > * + * { margin-top: 8px; }
        #kardex-report .report-header, #kardex-report .report-summary { break-inside: avoid; }
        #kardex-report .brand-band { padding: 6px 12px; }
        #kardex-report .brand-band p { font-size: 15pt; }
        #kardex-report .brand-band span { font-size: 9pt; }
        #kardex-report .product-block { padding: 8px 12px; }
        #kardex-report .product-block h1 { font-size: 12pt; margin-bottom: 6px; }
        #kardex-report .product-block dt, #kardex-report .report-summary dt { font-size: 7.5pt; }
        #kardex-report .product-block dl { grid-template-columns: 1fr 1fr 2fr; font-size: 8.5pt; }
        #kardex-report .report-summary { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }
        #kardex-report .report-summary > div { padding: 6px 8px; }
        #kardex-report .report-summary dd { font-size: 12pt; margin-top: 3px; }
        #kardex-report .report-movements { overflow: visible !important; border-radius: 0; }
        #kardex-report table { display: table; width: 100%; min-width: 0; }
        #kardex-report thead { display: table-header-group; }
        #kardex-report tr { break-inside: avoid; page-break-inside: avoid; }
        #kardex-report th, #kardex-report td { padding: 4px 3px; font-size: 8.25pt; }
        #kardex-report th, #kardex-report .movement-type { font-size: 7.5pt; }
        #kardex-report th { text-transform: uppercase; }
        #kardex-report .report-footer { display: none; }
      }
    `}</style>
    <div className="no-print flex flex-wrap items-center gap-3">
      <Link to={`/kardex/${productoId}?${filters}`} className="underline pointer-coarse:min-h-11 content-center">Volver</Link>
      <ColumnPicker value={columns} onChange={value => { const next = new URLSearchParams(search); next.set("cols", value.join(",")); setSearch(next, { replace: true }); saveKardexColumns(value); }} />
      <Button disabled={!report || query.isFetching || !!query.error} onClick={() => window.print()}>Imprimir / Guardar PDF</Button>
    </div>
    {query.isLoading && <p role="status">Cargando todos los movimientos…</p>}
    {query.error && <div role="alert" className="space-y-3"><p>{query.error instanceof ApiError ? query.error.problem.detail : "No se pudo cargar el Kardex completo."}</p><Button onClick={() => void query.refetch()}>Reintentar</Button></div>}
    {report && !query.error && <>
      <header className="report-header break-words">
        <div className="brand-band"><p>StockListo</p><span>Kardex de producto</span></div>
        <div className="product-block">
          <h1 className="text-xl font-bold">{report.product.codigo} · {report.product.nombre}</h1>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
            <div><dt className="font-semibold">Categoría</dt><dd>{report.product.categoria?.nombre ?? "—"}</dd></div>
            <div><dt className="font-semibold">Unidad</dt><dd>{report.product.unidadBase}</dd></div>
            <div><dt className="font-semibold">Rango</dt><dd>{from ? formatDate(from) : "Desde el inicio"} — {to ? formatDate(to) : "Hasta la fecha"}</dd></div>
          </dl>
        </div>
      </header>
      <dl aria-label="Resumen del Kardex" className="report-summary grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-sm">
        {[["Saldo inicial", report.opening], ["Entradas", entradas], ["Salidas", salidas], ["Saldo final", closing], ["Costo promedio actual", currency(report.product.costoPromedioPonderado)]].map(([label, value]) => <div key={label} className="min-w-0 break-words"><dt className="font-semibold">{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <section className="report-movements overflow-x-auto rounded-card border" aria-label="Movimientos del Kardex" tabIndex={0}>
        <table className="print:table" aria-label="Movimientos del Kardex">
          <thead><tr className="border-b bg-gray-50">{visibleColumns.map(column => <th key={column.id} scope="col" className={`col-${column.id}`}>{kardexColumns.find(item => item.id === column.id)?.label}</th>)}</tr></thead>
          <tbody>{rows.length ? rows.map(row => <tr key={row.id} className="border-b">
            {visibleColumns.map(column => <td key={column.id} className={`col-${column.id}`}>{column.cell(row, report.lots)}</td>)}
          </tr>) : <tr><td colSpan={visibleColumns.length}><EmptyState title="Sin movimientos en el rango seleccionado" /></td></tr>}</tbody>
        </table>
      </section>
      <footer className="report-footer">{footerText}</footer>
    </>}
  </article>;
}
