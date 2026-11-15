import * as Dialog from "@radix-ui/react-dialog";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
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

export function AdjustmentForm({ lot, writeOff, onClose, correction, intro }: { lot: { id: string; cantidadActual: number; cantidadInicial: number }; writeOff: boolean; onClose: () => void; correction?: AdjustmentCorrection; intro?: React.ReactNode }) {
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
  return <Modal open onClose={onClose} onSubmit={e => { e.preventDefault(); if (cantidad !== 0) setConfirm(true); }}>
    <ModalHeader><Dialog.Title className="font-semibold">{returning ? "Corregir devolución" : writeOff ? "Dar de baja lote vencido" : "Ajustar lote"}</Dialog.Title><Dialog.Description>Revisa la cantidad y el motivo antes de confirmar.</Dialog.Description></ModalHeader>
    <ModalBody className="space-y-4">
    {intro}
    <p>Actual: {lot.cantidadActual} unidades. Resultado: {lot.cantidadActual + cantidad} unidades.</p>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
    <Input label={returning ? "Cantidad a devolver" : "Cantidad (positiva o negativa)"} required type="number" inputMode="numeric" step="1" min={returning ? 1 : -lot.cantidadActual} max={Math.min(lot.cantidadInicial - lot.cantidadActual, correction?.cantidadRetornable ?? Infinity)} value={cantidad} onChange={e => setCantidad(Number(e.target.value))} readOnly={writeOff} />
    {returning ? <Input label="Motivo (opcional)" maxLength={400} value={motivo} onChange={e => setMotivo(e.target.value)} /> : <Select label="Motivo" value={motivo} disabled={writeOff} onChange={e => setMotivo(e.target.value)} options={[
      { value: "CONTEO", label: "Conteo físico" }, { value: "DANO", label: "Daño" }, { value: "PERDIDA", label: "Pérdida" }, { value: "VENCIMIENTO", label: "Vencimiento" }, { value: "OTRO", label: "Otro" },
    ]} />}
    </div>
    {!returning && <label className="block">Detalle<textarea className="block w-full border rounded p-2 text-base md:text-sm pointer-coarse:min-h-11" maxLength={400} value={detalle} onChange={e => setDetalle(e.target.value)} /></label>}
    {correction && <Input label="Comentario de la corrección (opcional)" maxLength={500} value={comentario} onChange={e => setComentario(e.target.value)} />}
    </ModalBody>
    <ModalFooter><Button type="submit" disabled={!cantidad || mutation.isPending}>{correction ? "Enviar corrección" : "Registrar ajuste"}</Button>
    <Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>Cancelar</Button></ModalFooter>
    <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => mutation.mutate()} title={correction ? "Confirmar corrección" : "Confirmar ajuste"} description={correction ? `Se enviará una nueva versión con ${cantidad} unidades para autorización.` : `Se registrará un ajuste de ${cantidad} unidades. Si requiere autorización, quedará pendiente.`} confirmLabel={correction ? "Confirmar corrección" : "Confirmar ajuste"} destructive={cantidad < 0} loading={mutation.isPending} />
  </Modal>;
}
