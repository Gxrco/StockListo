import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { Select } from "@/components/ui/Select";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { toast } from "@/components/ui/Toast";

export function AdjustmentForm({ lot, writeOff, onClose }: { lot: { id: string; cantidadActual: number; cantidadInicial: number }; writeOff: boolean; onClose: () => void }) {
  const [cantidad, setCantidad] = useState(writeOff ? -lot.cantidadActual : 0);
  const [motivo, setMotivo] = useState(writeOff ? "VENCIMIENTO" : "CONTEO");
  const [detalle, setDetalle] = useState("");
  const [confirm, setConfirm] = useState(false);
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => api.post<{ data: { requiresAuthorization?: boolean } }>("/ajustes", { loteId: lot.id, cantidad, motivo, detalle: detalle || null }),
    onSuccess: result => {
      for (const key of ["lots", "products", "kardex", "alerts", "reports", "request-detail"]) void qc.invalidateQueries({ queryKey: [key] });
      toast.success(result.data.requiresAuthorization ? "Solicitud enviada" : "Ajuste registrado");
      onClose();
    },
    onError: e => { setConfirm(false); toast.error(e instanceof ApiError ? e.problem.detail : "No se pudo registrar el ajuste"); },
  });
  return <form className="mt-6 space-y-4" onSubmit={e => { e.preventDefault(); if (cantidad !== 0) setConfirm(true); }}>
    <h3 className="font-semibold">{writeOff ? "Dar de baja lote vencido" : "Ajustar lote"}</h3>
    <p>Actual: {lot.cantidadActual} unidades. Resultado: {lot.cantidadActual + cantidad} unidades.</p>
    <label className="block">Cantidad (positiva o negativa)<input className="block border rounded p-2" required type="number" step="1" min={-lot.cantidadActual} max={lot.cantidadInicial - lot.cantidadActual} value={cantidad} onChange={e => setCantidad(Number(e.target.value))} readOnly={writeOff} /></label>
    <Select label="Motivo" value={motivo} disabled={writeOff} onChange={e => setMotivo(e.target.value)} options={[
      { value: "CONTEO", label: "Conteo físico" }, { value: "DANO", label: "Daño" }, { value: "PERDIDA", label: "Pérdida" }, { value: "VENCIMIENTO", label: "Vencimiento" }, { value: "OTRO", label: "Otro" },
    ]} />
    <label className="block">Detalle<textarea className="block border rounded p-2" maxLength={400} value={detalle} onChange={e => setDetalle(e.target.value)} /></label>
    <button type="submit" disabled={!cantidad || mutation.isPending}>Registrar ajuste</button>
    <button type="button" className="ml-4" onClick={onClose}>Cancelar</button>
    <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => mutation.mutate()} title="Confirmar ajuste" description={`Se registrará un ajuste de ${cantidad} unidades. Si requiere autorización, quedará pendiente.`} confirmLabel="Confirmar ajuste" destructive={cantidad < 0} loading={mutation.isPending} />
  </form>;
}
