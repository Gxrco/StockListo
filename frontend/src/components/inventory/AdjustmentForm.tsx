import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { Select } from "@/components/ui/Select";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { toast } from "@/components/ui/Toast";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";

export interface AdjustmentCorrection {
  solicitudId: string;
  tipo: "AJUSTE" | "DEVOLUCION";
  cantidad: number;
  motivo: string;
  detalle: string;
  despachoId?: string;
  lineaId?: string;
  cantidadRetornable?: number;
}

export function AdjustmentForm({ lot, writeOff, onClose, correction }: { lot: { id: string; cantidadActual: number; cantidadInicial: number }; writeOff: boolean; onClose: () => void; correction?: AdjustmentCorrection }) {
  const returning = correction?.tipo === "DEVOLUCION";
  const [cantidad, setCantidad] = useState(correction?.cantidad ?? (writeOff ? -lot.cantidadActual : 0));
  const [motivo, setMotivo] = useState(correction?.motivo ?? (writeOff ? "VENCIMIENTO" : "CONTEO"));
  const [detalle, setDetalle] = useState(correction?.detalle ?? "");
  const [comentario, setComentario] = useState("");
  const [confirm, setConfirm] = useState(false);
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => api.post<{ data: { requiresAuthorization?: boolean } }>(correction ? `/solicitudes/${correction.solicitudId}/versiones` : "/ajustes", {
      ...(returning ? { despachoId: correction.despachoId, lineaId: correction.lineaId } : { loteId: lot.id, detalle: detalle || null }),
      cantidad, motivo: returning ? motivo || null : motivo,
      ...(correction ? {comentario: comentario.trim() || null} : {}),
    }),
    onSuccess: result => {
      for (const key of ["lots", "products", "kardex", "alerts", "reports", "request-detail", "solicitud", "solicitudes", "my-dashboard"]) void qc.invalidateQueries({ queryKey: [key] });
      toast.success(correction ? "Corrección enviada para autorización" : result.data.requiresAuthorization ? "Solicitud enviada" : "Ajuste registrado");
      onClose();
    },
    onError: e => { setConfirm(false); toast.error(e instanceof ApiError ? e.problem.detail : "No se pudo registrar el ajuste"); },
  });
  return <form className="mt-6 space-y-4" onSubmit={e => { e.preventDefault(); if (cantidad !== 0) setConfirm(true); }}>
    <h3 className="font-semibold">{returning ? "Corregir devolución" : writeOff ? "Dar de baja lote vencido" : "Ajustar lote"}</h3>
    <p>Actual: {lot.cantidadActual} unidades. Resultado: {lot.cantidadActual + cantidad} unidades.</p>
    <Input label={returning ? "Cantidad a devolver" : "Cantidad (positiva o negativa)"} required type="number" step="1" min={returning ? 1 : -lot.cantidadActual} max={Math.min(lot.cantidadInicial - lot.cantidadActual, correction?.cantidadRetornable ?? Infinity)} value={cantidad} onChange={e => setCantidad(Number(e.target.value))} readOnly={writeOff} />
    {returning ? <Input label="Motivo (opcional)" maxLength={400} value={motivo} onChange={e => setMotivo(e.target.value)} /> : <Select label="Motivo" value={motivo} disabled={writeOff} onChange={e => setMotivo(e.target.value)} options={[
      { value: "CONTEO", label: "Conteo físico" }, { value: "DANO", label: "Daño" }, { value: "PERDIDA", label: "Pérdida" }, { value: "VENCIMIENTO", label: "Vencimiento" }, { value: "OTRO", label: "Otro" },
    ]} />}
    {!returning && <label className="block">Detalle<textarea className="block w-full border rounded p-2" maxLength={400} value={detalle} onChange={e => setDetalle(e.target.value)} /></label>}
    {correction && <Input label="Comentario de la corrección (opcional)" maxLength={500} value={comentario} onChange={e => setComentario(e.target.value)} />}
    <div className="flex flex-wrap gap-3"><Button type="submit" disabled={!cantidad || mutation.isPending}>{correction ? "Enviar corrección" : "Registrar ajuste"}</Button>
    <Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>Cancelar</Button></div>
    <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => mutation.mutate()} title={correction ? "Confirmar corrección" : "Confirmar ajuste"} description={correction ? `Se enviará una nueva versión con ${cantidad} unidades para autorización.` : `Se registrará un ajuste de ${cantidad} unidades. Si requiere autorización, quedará pendiente.`} confirmLabel={correction ? "Confirmar corrección" : "Confirmar ajuste"} destructive={cantidad < 0} loading={mutation.isPending} />
  </form>;
}
