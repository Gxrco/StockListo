import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "@/lib/api";
import { currency, decimalMul } from "@/lib/formatters";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusChip } from "@/components/ui/StatusChip";
import { despachoEstados, type DespachoHeader } from "./Despachos";

interface DespachoLinea {
  id: string; productoNombre: string; loteId: string; fechaVencimiento: string | null;
  cantidad: number; unidadPresentacion: string; cantidadPresentacion: number; costoUnitario: string;
}
export default function DespachoDetalle() {
  const { id } = useParams();
  const query = useQuery({ queryKey: ["despachos", id], queryFn: () => api.get<{ data: DespachoHeader & { lineas: DespachoLinea[] } }>(`/despachos/${id}`) });
  if (query.isLoading) return <Skeleton className="h-64" />;
  if (query.error) return <div role="alert"><p>{query.error instanceof ApiError ? query.error.problem.detail : "No se pudo cargar el despacho."}</p><Button onClick={() => void query.refetch()}>Reintentar</Button></div>;
  const note = query.data?.data;
  if (!note) return null;
  return <article id="dispatch-note" className="space-y-5 text-gray-800">
    <style>{`@media print {
      body * { visibility: hidden; }
      #dispatch-note, #dispatch-note * { color: black !important; background: white !important; box-shadow: none !important; }
      #dispatch-note .app-card { border: 0; padding: 0; }
      #dispatch-note .lines-scroll { overflow: visible !important; }
      #dispatch-note .signatures { break-inside: avoid; }
      #dispatch-note, #dispatch-note * { visibility: visible; }
      #root aside { display: none !important; }
      #root > div { display: block !important; }
      main, main > div { max-width: none !important; padding: 0 !important; }
      #dispatch-note { position: static; width: 100%; padding: 0; margin: 0; }
      #dispatch-note .no-print { display: none !important; }
      #dispatch-note table { width: 100%; font-size: 10pt; }
      #dispatch-note thead { display: table-header-group; }
      #dispatch-note tr { break-inside: avoid; }
      html, body, #root, #root > div, main { height: auto !important; overflow: visible !important; }
      @page { margin: 15mm; }
    }`}</style>
    <div className="no-print flex gap-4 items-center"><Link to="/despachos" className="underline">Volver a despachos</Link><Button onClick={() => window.print()}>Imprimir</Button></div>
    <header className="app-card p-6 space-y-5">
    <div>
    <p className="hidden print:block text-xl font-bold mb-2">StockListo</p>
    <h1 className="text-xl font-bold">Nota de despacho #{note.numero}</h1>
    </div>
    <dl className="grid grid-cols-2 gap-3 text-sm">
      <div><dt>Estado</dt><dd><StatusChip {...despachoEstados[note.estado]} /></dd></div>
      <div><dt>Fecha de solicitud</dt><dd>{new Date(note.createdAt).toLocaleString("es-GT")}</dd></div>
      <div><dt>Solicitante</dt><dd>{note.solicitante}</dd></div>
      <div><dt>Autorizó</dt><dd>{note.estado === "PENDIENTE" ? "Pendiente de autorización" : note.estado === "RECHAZADO" ? `Rechazado${note.autorizo ? ` por ${note.autorizo}` : ""}` : note.autorizo ?? "Ejecución directa (sin autorización requerida)"}</dd></div>
      <div><dt>Destino</dt><dd>{note.destino || "Sin especificar"}</dd></div>
      <div><dt>Fecha de ejecución</dt><dd>{note.fechaEjecucion ? new Date(note.fechaEjecucion).toLocaleString("es-GT") : "Sin ejecutar"}</dd></div>
    </dl>
    {note.observaciones && <p className="whitespace-pre-wrap text-sm">Observaciones: {note.observaciones}</p>}
    </header>
    <section className="app-card p-6 space-y-4" aria-label="Detalle de productos">
    <div className="lines-scroll overflow-x-auto">
    <table className="w-full text-sm border-collapse">
      <thead><tr>{["Producto", "Lote y vencimiento", "Presentación", "Unidades", "Costo unitario", "Costo total"].map(label => <th scope="col" className="text-left border-b p-2" key={label}>{label}</th>)}</tr></thead>
      <tbody>{note.lineas.map(line => <tr key={line.id}>
        <td className="p-2">{line.productoNombre}</td><td className="p-2"><span className="font-mono">{line.loteId.slice(0, 8)}</span><p className="mt-1 text-xs text-gray-500">{line.fechaVencimiento ? `Vence: ${line.fechaVencimiento}` : "Sin vencimiento"}</p></td>
        <td className="p-2">{line.cantidadPresentacion} {line.unidadPresentacion === "caja" ? (line.cantidadPresentacion === 1 ? "caja" : "cajas") : (line.cantidadPresentacion === 1 ? "unidad" : "unidades")}</td>
        <td className="p-2">{line.cantidad}</td><td className="p-2">{currency(line.costoUnitario)}</td>
        <td className="p-2">{currency(decimalMul(line.costoUnitario, line.cantidad))}</td>
      </tr>)}</tbody>
    </table>
    </div>
    <div className="text-right font-semibold"><p>Total unidades: {note.totalUnidades}</p><p>Costo total: {currency(note.totalCosto)}</p></div>
    </section>
    <footer className="signatures hidden print:grid grid-cols-2 gap-12 pt-16 text-sm">
      {["Entregado por", "Recibido por"].map(label => <div key={label} className="space-y-3">
        <p className="border-t border-black pt-2 font-semibold">{label}</p>
        <p>Nombre: ________________________</p>
        <p>Fecha: _________________________</p>
      </div>)}
    </footer>
  </article>;
}
