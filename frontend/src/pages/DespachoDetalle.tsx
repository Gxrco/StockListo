import { useState } from "react";
import { useAuthStore } from "@/stores/authStore";
import { toast } from "@/components/ui/Toast";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "@/lib/api";
import { currency, decimalMul } from "@/lib/formatters";
import { Button } from "@/components/ui/Button";
import { usePhoneLayout } from "@/components/ui/usePhoneLayout";
import { Input } from "@/components/ui/Input";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusChip } from "@/components/ui/StatusChip";
import { despachoEstados, type DespachoHeader } from "./Despachos";

interface DespachoLinea {
  id: string; productoNombre: string; loteId: string; fechaVencimiento: string | null;
  cantidadDevuelta: number; cantidadRetornable: number;
  cantidad: number; unidadPresentacion: string; cantidadPresentacion: number; costoUnitario: string;
}
export default function DespachoDetalle() {
  const { id } = useParams();
  const phone = usePhoneLayout();
  const role = useAuthStore(s => s.user?.rol);
  const writer = role === "ADMIN" || role === "OPERATOR";
  const query = useQuery({ queryKey: ["despachos", id], queryFn: () => api.get<{ data: DespachoHeader & { autoaprobada: boolean; lineas: DespachoLinea[] } }>(`/despachos/${id}`) });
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
    <div className="no-print flex flex-wrap gap-4 items-center"><Link to="/despachos" className="underline pointer-coarse:min-h-11 content-center">Volver a despachos</Link><Button onClick={() => window.print()}>Imprimir</Button></div>
    <header className="app-card p-6 space-y-5">
    <div>
    <p className="hidden print:block text-xl font-bold mb-2">StockListo</p>
    <h1 className="text-xl font-bold">Nota de despacho #{note.numero}</h1>
    </div>
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm [&_dd]:break-words">
      <div><dt>Estado</dt><dd className="flex flex-wrap gap-2"><StatusChip {...despachoEstados[note.estado]} />{note.autoaprobada && <StatusChip variant="selfApproval" label="Autoaprobada" />}</dd></div>
      <div><dt>Fecha de solicitud</dt><dd>{new Date(note.createdAt).toLocaleString("es-GT")}</dd></div>
      <div><dt>Solicitante</dt><dd>{note.solicitante}</dd></div>
      <div><dt>Autorizó</dt><dd>{note.estado === "PENDIENTE" ? "Pendiente de autorización" : note.estado === "RECHAZADO" ? `Rechazado${note.autorizo ? ` por ${note.autorizo}` : ""}` : note.autorizo ?? "Ejecución directa (sin autorización requerida)"}</dd></div>
      <div><dt>Destino</dt><dd>{note.destino || "Sin especificar"}</dd></div>
      <div><dt>Fecha de ejecución</dt><dd>{note.fechaEjecucion ? new Date(note.fechaEjecucion).toLocaleString("es-GT") : "Sin ejecutar"}</dd></div>
    </dl>
    {note.observaciones && <p className="whitespace-pre-wrap text-sm">Observaciones: {note.observaciones}</p>}
    </header>
    <section className="app-card p-6 space-y-4" aria-label="Detalle de productos">
    {phone && <ul aria-label="Líneas del despacho" className="space-y-3 md:hidden print:hidden no-print">
      {note.lineas.map(line => <li key={line.id} className="min-w-0 break-words rounded-card border border-gray-200 p-4 space-y-3">
        <h2 className="font-semibold">{line.productoNombre}</h2>
        <dl className="space-y-2 text-sm">
          <div><dt>Lote</dt><dd className="font-mono">{line.loteId.slice(0, 8)}</dd></div>
          <div><dt>Vencimiento</dt><dd>{line.fechaVencimiento ?? "Sin vencimiento"}</dd></div>
          <div><dt>Presentación</dt><dd>{presentation(line)}</dd></div>
          <div><dt>Unidades</dt><dd>{line.cantidad}</dd></div>
          <div><dt>Costo unitario</dt><dd>{currency(line.costoUnitario)}</dd></div>
          <div><dt>Costo total</dt><dd className="font-semibold">{currency(decimalMul(line.costoUnitario, line.cantidad))}</dd></div>
        </dl>
      </li>)}
    </ul>}
    <div className="lines-scroll hidden md:block print:block overflow-x-auto">
    <table className="w-full text-sm border-collapse">
      <thead><tr>{["Producto", "Lote y vencimiento", "Presentación", "Unidades", "Costo unitario", "Costo total"].map(label => <th scope="col" className="text-left border-b p-2" key={label}>{label}</th>)}</tr></thead>
      <tbody>{note.lineas.map(line => <tr key={line.id}>
        <td className="p-2">{line.productoNombre}</td><td className="p-2"><span className="font-mono">{line.loteId.slice(0, 8)}</span><p className="mt-1 text-xs text-gray-500">{line.fechaVencimiento ? `Vence: ${line.fechaVencimiento}` : "Sin vencimiento"}</p></td>
        <td className="p-2">{presentation(line)}</td>
        <td className="p-2">{line.cantidad}</td><td className="p-2">{currency(line.costoUnitario)}</td>
        <td className="p-2">{currency(decimalMul(line.costoUnitario, line.cantidad))}</td>
      </tr>)}</tbody>
    </table>
    </div>
    <div className="text-right font-semibold"><p>Total unidades: {note.totalUnidades}</p><p>Costo total: {currency(note.totalCosto)}</p></div>
    </section>
    {writer && note.estado === "EJECUTADO" && <section aria-label="Devoluciones" className="no-print app-card p-6 space-y-4"><h2 className="font-semibold">Devoluciones</h2>{note.lineas.map(line => <ReturnForm key={line.id} despachoId={note.id} line={line} />)}</section>}
    <footer className="signatures hidden print:grid grid-cols-2 gap-12 pt-16 text-sm">
      {["Entregado por", "Recibido por"].map(label => <div key={label} className="space-y-3">
        <p className="border-t border-black pt-2 font-semibold">{label}</p>
        <p>Nombre: ________________________</p>
        <p>Fecha: _________________________</p>
      </div>)}
    </footer>
  </article>;
}

function presentation(line: DespachoLinea) {
  return `${line.cantidadPresentacion} ${line.unidadPresentacion === "caja" ? (line.cantidadPresentacion === 1 ? "caja" : "cajas") : (line.cantidadPresentacion === 1 ? "unidad" : "unidades")}`;
}

function ReturnForm({ despachoId, line }: { despachoId: string; line: DespachoLinea }) {
  const [open, setOpen] = useState(false);
  const [cantidad, setCantidad] = useState(1);
  const [motivo, setMotivo] = useState("");
  const qc = useQueryClient();
  const remaining = line.cantidadRetornable;
  const mutation = useMutation({
    mutationFn: () => api.post<{ data: { requiresAuthorization?: boolean } }>("/devoluciones", { despachoId, lineaId: line.id, cantidad, motivo: motivo || null }),
    onSuccess: result => {
      for (const key of ["despachos", "products", "lots", "kardex", "alerts", "reports", "request-detail"]) void qc.invalidateQueries({ queryKey: [key] });
      toast.success(result.data.requiresAuthorization ? "Solicitud enviada" : "Devolución registrada");
      setOpen(false); setCantidad(1); setMotivo("");
    },
    onError: e => toast.error(e instanceof ApiError ? e.problem.detail : "No se pudo registrar la devolución"),
  });
  return <div className="border-t pt-3 space-y-2">
    <p>{line.productoNombre} · Lote {line.loteId.slice(0, 8)} · Devueltas: {line.cantidadDevuelta} · Pendientes de devolución: {remaining}</p>
    {remaining > 0 && <Button onClick={() => setOpen(!open)} aria-expanded={open}>Registrar devolución</Button>}
    {open && remaining > 0 && <form className="space-y-3" onSubmit={e => { e.preventDefault(); mutation.mutate(); }}>
      <Input label="Cantidad a devolver" type="number" inputMode="numeric" required min={1} max={remaining} step="1" value={cantidad} onChange={e => setCantidad(Number(e.target.value))} />
      <Input label="Motivo (opcional)" maxLength={400} value={motivo} onChange={e => setMotivo(e.target.value)} />
      <Button type="submit" disabled={mutation.isPending}>Confirmar devolución</Button>
      <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => setOpen(false)}>Cancelar</Button>
    </form>}
  </div>;
}
