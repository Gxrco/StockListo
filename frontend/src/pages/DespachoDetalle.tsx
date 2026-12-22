import { useDialogPresence } from "@/lib/useDialogPresence";
import { useEffect, useState } from "react";
import { useAuthStore } from "@/stores/authStore";
import { toast } from "@/components/ui/Toast";
import { useQuery, useQueries, useMutation, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { ArrowLeft, ClipboardCheck, Printer, Undo2 } from "lucide-react";
import { exportFilename } from "@/lib/download";
import { api, ApiError } from "@/lib/api";
import { currency, decimalMul, formatDateTime, lotLabel, type LotLabelData } from "@/lib/formatters";
import { Button } from "@/components/ui/Button";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { usePhoneLayout } from "@/components/ui/usePhoneLayout";
import { NumberField } from "@/components/ui/NumberField";
import { Textarea } from "@/components/ui/Textarea";
import { DataTable } from "@/components/ui/DataTable";
import { SidePanel } from "@/components/ui/SidePanel";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusChip, autoaprobadaChip } from "@/components/ui/StatusChip";
import { despachoEstados, type DespachoHeader } from "./Despachos";

interface DespachoLinea extends LotLabelData {
  id: string; productoId: string; productoNombre: string; productoCodigo?: string; loteId: string; fechaVencimiento: string | null;
  cantidadDevuelta: number; cantidadRetornable: number;
  cantidad: number; unidadPresentacion: string; cantidadPresentacion: number; costoUnitario: string;
}
function authorizationText(note: Pick<DespachoHeader, "estado" | "autorizo">): string {
  switch (note.estado) {
    case "PENDIENTE": return "Pendiente de autorización";
    case "RECHAZADO": return `Rechazado${note.autorizo ? ` por ${note.autorizo}` : ""}`;
    case "CANCELADO": return "No aplica: el solicitante canceló la solicitud";
    case "VENCIDO": return "No aplica: la solicitud venció sin autorización";
    default: return note.autorizo ?? "Ejecución directa (sin autorización requerida)";
  }
}

export default function DespachoDetalle() {
  const { id } = useParams();
  const phone = usePhoneLayout();
  const [returnLine, setReturnLine] = useState<DespachoLinea | null>(null);
  const returned = useDialogPresence(returnLine, line => line.id);
  const role = useAuthStore(s => s.user?.rol);
  const writer = role === "ADMIN" || role === "OPERATOR";
  const query = useQuery({ queryKey: ["despachos", id], queryFn: () => api.get<{ data: DespachoHeader & { autoaprobada: boolean; lineas: DespachoLinea[] } }>(`/despachos/${id}`) });
  const numero = query.data?.data.numero;
  useEffect(() => {
    if (numero == null) return;
    const previous = document.title;
    document.title = exportFilename("nota-despacho", String(numero));
    return () => { document.title = previous; };
  }, [numero]);
  const productIds = [...new Set((query.data?.data.lineas ?? []).map(line => line.productoId).filter(Boolean))];
  const products = useQueries({ queries: productIds.map(productId => ({
    queryKey: ["products", productId],
    queryFn: () => api.get<{ data: { codigo: string } }>(`/products/${productId}`),
    enabled: writer && query.data?.data.estado === "EJECUTADO",
    staleTime: 60_000,
  })) });
  const productCode = (line: DespachoLinea) => line.productoCodigo ?? products[productIds.indexOf(line.productoId)]?.data?.data.codigo;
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
      html, body, #root, #root > div, main { height: auto !important; overflow: visible !important; background: white !important; }
      @page { margin: 15mm; }
    }`}</style>
    <div className="no-print flex flex-wrap items-center gap-2">
      <ButtonLink variant="ghost" to="/despachos" className="mr-auto basis-full justify-start sm:basis-auto"><ArrowLeft size={16} aria-hidden="true" />Volver a despachos</ButtonLink>
      {note.solicitudId && <ButtonLink to={`/solicitudes?id=${note.solicitudId}`} aria-label={`Ver solicitud ${note.solicitudReferencia}`}><ClipboardCheck size={16} aria-hidden="true" />Ver solicitud</ButtonLink>}
      <Button onClick={() => window.print()}><Printer size={16} aria-hidden="true" />Imprimir</Button>
    </div>
    <header className="app-card p-6 space-y-5">
    <div>
    <p className="hidden print:block text-xl font-bold mb-2">StockListo</p>
    <h1 className="text-xl font-bold">Nota de despacho #{note.numero}</h1>
    </div>
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm [&_dd]:break-words">
      <div><dt>Estado</dt><dd className="flex flex-wrap gap-2"><StatusChip {...despachoEstados[note.estado]} />{note.autoaprobada && autoaprobadaChip()}</dd></div>
      <div><dt>Fecha de solicitud</dt><dd>{formatDateTime(note.createdAt)}</dd></div>
      <div><dt>Solicitante</dt><dd>{note.solicitante}</dd></div>
      <div><dt>Autorizó</dt><dd>{authorizationText(note)}</dd></div>
      <div><dt>Destino</dt><dd>{note.destino || "Sin especificar"}</dd></div>
      <div><dt>Fecha de ejecución</dt><dd>{note.fechaEjecucion ? formatDateTime(note.fechaEjecucion) : "Sin ejecutar"}</dd></div>
      {note.solicitudId && <div><dt>Solicitud</dt><dd>{note.solicitudReferencia}</dd></div>}
    </dl>
    {note.observaciones && <p className="whitespace-pre-wrap text-sm">Observaciones: {note.observaciones}</p>}
    </header>
    <section className="app-card p-6 space-y-4" aria-label="Detalle de productos">
    {phone && <ul aria-label="Líneas del despacho" className="space-y-3 md:hidden print:hidden no-print">
      {note.lineas.map(line => <li key={line.id} className="min-w-0 break-words rounded-card border border-gray-200 p-4 space-y-3">
        <h2 className="font-semibold">{line.productoNombre}</h2>
        <dl className="space-y-2 text-sm">
          <div><dt>Lote</dt><dd>{lotLabel(line)}</dd></div>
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
        <td className="p-2">{line.productoNombre}</td><td className="p-2">{lotLabel(line)}</td>
        <td className="p-2">{presentation(line)}</td>
        <td className="p-2">{line.cantidad}</td><td className="p-2">{currency(line.costoUnitario)}</td>
        <td className="p-2">{currency(decimalMul(line.costoUnitario, line.cantidad))}</td>
      </tr>)}</tbody>
    </table>
    </div>
    <div className="text-right font-semibold"><p>Total unidades: {note.totalUnidades}</p><p>Costo total: {currency(note.totalCosto)}</p></div>
    </section>
    {writer && note.estado === "EJECUTADO" && <section aria-label="Devoluciones" className="no-print space-y-3"><h2 className="font-semibold">Devoluciones</h2><DataTable rows={note.lineas} rowKey={line => line.id} columns={[
      { id: "producto", header: "Producto", priority: "primary", cell: line => <><p className="font-medium">{line.productoNombre}</p><p>{productCode(line)}</p></> },
      { id: "lote", header: "Lote", priority: "secondary", cell: line => lotLabel(line) },
      { id: "despachadas", header: "Despachadas", priority: "secondary", cell: line => line.cantidad },
      { id: "devueltas", header: "Devueltas", priority: "secondary", cell: line => line.cantidadDevuelta },
      { id: "pendientes", header: "Pendientes", priority: "secondary", cell: line => <strong>{line.cantidadRetornable}</strong> },
      { id: "accion", header: "Acción", priority: "secondary", cell: line => line.cantidadRetornable <= 0 ? <StatusChip variant="neutral" label="Devuelto" />
        : <Button variant="ghost" size="sm" className="-ml-2 px-2 text-[hsl(var(--primary))]" aria-label={`Devolver ${line.productoNombre}`} onClick={() => setReturnLine(line)}><Undo2 size={14} aria-hidden="true" />Devolver</Button> },
    ]} />
    {returned.item && <ReturnPanel key={returned.key} open={returned.open} despachoId={note.id} line={{ ...(note.lineas.find(line => line.id === returned.item?.id) ?? returned.item), productoCodigo: productCode(returned.item) }} isAdmin={role === "ADMIN"} onClose={() => setReturnLine(null)} />}</section>}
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

function ReturnPanel({ despachoId, line, isAdmin, open, onClose }: { open: boolean; despachoId: string; line: DespachoLinea; isAdmin: boolean; onClose: () => void }) {
  const [cantidad, setCantidad] = useState<number | null>(1);
  const [motivo, setMotivo] = useState("");
  const qc = useQueryClient();
  const remaining = line.cantidadRetornable;
  const mutation = useMutation({
    mutationFn: () => api.post<{ data: { requiresAuthorization?: boolean } }>("/devoluciones", { despachoId, lineaId: line.id, cantidad, motivo: motivo || null }),
    onSuccess: result => {
      for (const key of ["despachos", "products", "lots", "kardex", "alerts", "reports", "request-detail"]) void qc.invalidateQueries({ queryKey: [key] });
      toast.success(result.data.requiresAuthorization ? "Solicitud enviada" : "Devolución registrada");
      onClose();
    },
    onError: e => toast.error(e instanceof ApiError ? e.problem.detail : "No se pudo registrar la devolución"),
  });
  const valid = cantidad !== null && Number.isSafeInteger(cantidad) && cantidad >= 1 && cantidad <= remaining;
  return <SidePanel open={open} onClose={onClose} title="Registrar devolución" description="Indica las unidades que regresan al inventario."
    onSubmit={event => { event.preventDefault(); if (valid && !mutation.isPending) mutation.mutate(); }}
    footer={<><Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>Cancelar</Button><Button type="submit" disabled={!valid} loading={mutation.isPending}>Confirmar devolución</Button></>}>
    <div className="space-y-5">
      <div className="rounded-card border border-gray-200 p-4 text-sm space-y-2 break-words">
        <p className="font-semibold">{line.productoNombre}</p><p>{line.productoCodigo}</p><p>{lotLabel(line)}</p>
        <dl className="grid grid-cols-3 gap-2"><div><dt>Despachadas</dt><dd>{line.cantidad}</dd></div><div><dt>Devueltas</dt><dd>{line.cantidadDevuelta}</dd></div><div><dt>Pendientes</dt><dd className="font-bold">{remaining}</dd></div></dl>
      </div>
      <NumberField label="Cantidad a devolver" required min={1} max={remaining} value={cantidad} onValueChange={setCantidad} />
      <Textarea label="Motivo" maxLength={400} value={motivo} onChange={event => setMotivo(event.target.value)} />
      {!isAdmin && <p className="text-sm text-gray-600">La devolución se enviará como una solicitud para aprobación.</p>}
    </div>
  </SidePanel>;
}
