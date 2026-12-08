import { useEffect, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { currency, formatDate, formatDateTime } from "@/lib/formatters";
import { useAuthStore } from "@/stores/authStore";
import { Button } from "@/components/ui/Button";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { DateCell } from "@/components/ui/DateCell";
import { EmptyState } from "@/components/ui/EmptyState";
import type { KardexMovement, KardexPage } from "./Kardex";

interface Producto {
  codigo: string; nombre: string; unidadBase: string; categoria: { nombre: string } | null;
  costoPromedioPonderado: string;
}

const movementColumns: DataTableColumn<KardexMovement>[] = [
  { id: "fecha", header: "Fecha", priority: "primary", cell: row => <DateCell iso={row.fecha_movimiento} full /> },
  { id: "tipo", header: "Tipo", priority: "secondary", cell: row => ({ INGRESO: "Ingreso", DESPACHO: "Despacho", AJUSTE: "Ajuste", DEVOLUCION: "Devolución" })[row.tipo] ?? row.tipo },
  { id: "referencia", header: "Referencia", priority: "detail", cell: row => row.referencia ?? "—" },
  { id: "lote", header: "Lote", priority: "detail", cell: row => row.id_lote ?? "—" },
  { id: "usuario", header: "Usuario", priority: "detail", cell: row => row.usuario_nombre ?? "—" },
  { id: "autorizo", header: "Autorizó", priority: "detail", cell: row => row.autorizador_nombre ?? "—" },
  { id: "entrada", header: "Entrada", priority: "secondary", cell: row => Math.max(row.cantidad, 0) },
  { id: "salida", header: "Salida", priority: "secondary", cell: row => Math.max(-row.cantidad, 0) },
  { id: "saldo", header: "Saldo", priority: "secondary", cell: row => row.saldo_calculado },
  { id: "costo", header: "Costo unit.", priority: "detail", cell: row => row.costo_unitario === null ? "—" : currency(row.costo_unitario) },
];

export default function KardexImprimir() {
  const { productoId } = useParams();
  const [search] = useSearchParams();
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
      const product = await api.get<{ data: Producto }>(`/products/${productoId}`);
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
      return { product: product.data, rows, opening };
    },
  });
  const report = query.data;
  const printTable = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // DataTable uses its desktop server snapshot here, so printing from a phone
    // still gets a real table with repeated headers rather than responsive cards.
    const prepare = () => {
      if (printTable.current && report && !query.error) printTable.current.innerHTML = renderToStaticMarkup(
        <DataTable rows={report.rows} rowKey={row => row.id} columns={movementColumns} empty={<EmptyState title="Sin movimientos en el rango seleccionado" />} />,
      );
    };
    const clear = () => { if (printTable.current) printTable.current.innerHTML = ""; };
    window.addEventListener("beforeprint", prepare);
    window.addEventListener("afterprint", clear);
    return () => { window.removeEventListener("beforeprint", prepare); window.removeEventListener("afterprint", clear); };
  }, [report, query.error]);
  const rows = report?.rows ?? [];
  const entradas = rows.reduce((total, row) => total + Math.max(row.cantidad, 0), 0);
  const salidas = rows.reduce((total, row) => total + Math.max(-row.cantidad, 0), 0);
  const closing = rows.length ? rows[rows.length - 1].saldo_calculado : report?.opening ?? 0;
  return <article id="kardex-report" className="min-w-0 space-y-5 text-gray-800">
    <style>{`@media print {
      @page { size: auto; margin: 14mm 10mm 18mm;
        @bottom-right { content: "Página " counter(page) " de " counter(pages); font-size: 9pt; }
      }
      body * { visibility: hidden; }
      #kardex-report, #kardex-report * { visibility: visible; color: black !important; background: white !important; box-shadow: none !important; }
      #root aside, #root header:not(#kardex-report header), #kardex-report .no-print { display: none !important; }
      #root > div { display: block !important; }
      html, body, #root, #root > div, main { height: auto !important; min-height: 0 !important; overflow: visible !important; }
      main, main > div { max-width: none !important; padding: 0 !important; }
      #kardex-report { width: 100%; margin: 0; padding: 0; font-size: 10pt; }
      #kardex-report .report-header, #kardex-report .report-summary { break-inside: avoid; padding: 0; border: 0; }
      #kardex-report .report-summary { grid-template-columns: repeat(5, minmax(0, 1fr)); }
      #kardex-report .report-movements, #kardex-report .report-movements div { overflow: visible !important; border: 0; }
      #kardex-report table { width: 100%; min-width: 0; table-layout: fixed; border-collapse: collapse; }
      #kardex-report thead { display: table-header-group; }
      #kardex-report tr { break-inside: avoid; }
      #kardex-report th, #kardex-report td { padding: 5px 3px; font-size: 8pt; overflow-wrap: anywhere; border-bottom: 1px solid #ccc; }
      #kardex-report time { outline: none; }
    }`}</style>
    <div className="no-print flex flex-wrap items-center gap-3">
      <Link to={`/kardex/${productoId}?${filters}`} className="underline pointer-coarse:min-h-11 content-center">Volver</Link>
      <Button disabled={!report || query.isFetching || !!query.error} onClick={() => window.print()}>Imprimir / Guardar PDF</Button>
    </div>
    {query.isLoading && <p role="status">Cargando todos los movimientos…</p>}
    {query.error && <div role="alert" className="space-y-3"><p>{query.error instanceof ApiError ? query.error.problem.detail : "No se pudo cargar el Kardex completo."}</p><Button onClick={() => void query.refetch()}>Reintentar</Button></div>}
    {report && !query.error && <>
      <header className="report-header rounded-card border p-5 space-y-3 break-words">
        <p className="text-2xl font-bold text-[hsl(var(--primary))]">StockListo</p>
        <h1 className="text-xl font-bold">Kardex · {report.product.codigo} · {report.product.nombre}</h1>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
          <div><dt className="font-semibold">Categoría</dt><dd>{report.product.categoria?.nombre ?? "—"}</dd></div>
          <div><dt className="font-semibold">Unidad</dt><dd>{report.product.unidadBase}</dd></div>
          <div><dt className="font-semibold">Rango</dt><dd>{from ? formatDate(from) : "Desde el inicio"} — {to ? formatDate(to) : "Hasta la fecha"}</dd></div>
          <div><dt className="font-semibold">Generado</dt><dd>{formatDateTime(generatedAt)} · Por {user?.nombre ?? "Usuario autenticado"}</dd></div>
        </dl>
      </header>
      <dl aria-label="Resumen del Kardex" className="report-summary grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-4 rounded-card border p-5 text-sm">
        {[["Saldo inicial", report.opening], ["Entradas", entradas], ["Salidas", salidas], ["Saldo final", closing], ["Costo promedio actual", currency(report.product.costoPromedioPonderado)]].map(([label, value]) => <div key={label} className="min-w-0 break-words"><dt className="font-semibold">{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <section className="report-movements no-print [&_table]:table-fixed [&_td]:break-words [&_th]:break-words [&_th]:text-gray-700" aria-label="Movimientos del Kardex">
        <DataTable rows={rows} rowKey={row => row.id} empty={<EmptyState title="Sin movimientos en el rango seleccionado" />} columns={movementColumns} />
      </section>
      <div ref={printTable} className="report-movements hidden print:block" data-print-table />
    </>}
  </article>;
}
