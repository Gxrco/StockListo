import { AdjustmentForm } from "./AdjustmentForm";
import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { currency, formatDate, formatDateTime } from "@/lib/formatters";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusChip } from "@/components/ui/StatusChip";
import { Modal, ModalBody, ModalHeader } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toast";
import { useAuthStore } from "@/stores/authStore";

type Lot = {
  id: string; proveedorNombre: string | null; numeroFactura: string | null;
  fechaIngreso: string; fechaVencimiento: string | null; cantidadInicial: number;
  cantidadActual: number; costoUnitario: string; descripcion: string | null;
  activo: boolean; estadoLote: "ACTIVO" | "AGOTADO" | "VENCIDO" | "INACTIVO";
};
type Metadata = Pick<Lot, "fechaVencimiento" | "numeroFactura" | "descripcion" | "activo">;
const states = {
  ACTIVO: { label: "Activo", variant: "success" },
  AGOTADO: { label: "Agotado", variant: "neutral" },
  VENCIDO: { label: "Vencido", variant: "critical" },
  INACTIVO: { label: "Inactivo", variant: "neutral" },
} as const;

export function LotPanel({ product, onClose }: { product: { id: string; nombre: string }; onClose: () => void }) {
  const role = useAuthStore(s => s.user?.rol);
  const admin = role === "ADMIN";
  const writer = admin || role === "OPERATOR";
  const [adjusting, setAdjusting] = useState<{ lot: Lot; writeOff: boolean } | null>(null);
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Lot | null>(null);
  const query = useQuery({ queryKey: ["lots", product.id], queryFn: () => api.get<{ data: Lot[] }>(`/products/${product.id}/lots?include=all`) });
  const mutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Metadata }) => api.patch(`/products/${product.id}/lots/${id}`, data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["lots", product.id] });
      void qc.invalidateQueries({ queryKey: ["products"] });
      setEditing(null);
      toast.success("Lote actualizado");
    },
    onError: e => toast.error(e instanceof ApiError ? e.problem.detail : "No se pudo actualizar el lote"),
  });
  return <Modal open onClose={onClose}>
    <ModalHeader><Dialog.Title className="text-lg font-semibold">Lotes de {product.nombre}</Dialog.Title><Dialog.Description className="text-sm text-gray-500">Historial y estado de los lotes del producto.</Dialog.Description></ModalHeader>
    <ModalBody>
      <DataTable rows={query.data?.data ?? []} rowKey={l => l.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} empty={<EmptyState title="Sin lotes" />} columns={[
        { id: "supplier", header: "Proveedor", cell: l => l.proveedorNombre ?? "—" },
        { id: "invoice", header: "Factura", cell: l => l.numeroFactura ?? "—" },
        { id: "entry", header: "Ingreso", cell: l => formatDateTime(l.fechaIngreso) },
        { id: "expiry", header: "Vencimiento", cell: l => l.fechaVencimiento ? formatDate(`${l.fechaVencimiento}T12:00:00`) : "Sin vencimiento" },
        { id: "initial", header: "Cantidad inicial", cell: l => l.cantidadInicial },
        { id: "current", header: "Cantidad actual", cell: l => l.cantidadActual },
        { id: "cost", header: "Costo unitario", cell: l => currency(l.costoUnitario) },
        { id: "description", header: "Descripción", cell: l => l.descripcion ?? "—" },
        { id: "state", header: "Estado", cell: l => <StatusChip {...states[l.estadoLote]} /> },
        ...(writer ? [{ id: "edit", header: "Acciones", cell: (l: Lot) => <div className="flex flex-wrap gap-3">{admin && <button onClick={() => { setAdjusting(null); setEditing(l); }}>Editar lote</button>}<button onClick={() => { setEditing(null); setAdjusting({ lot: l, writeOff: false }); }}>Ajustar</button>{l.estadoLote === "VENCIDO" && l.cantidadActual > 0 && <button onClick={() => { setEditing(null); setAdjusting({ lot: l, writeOff: true }); }}>Dar de baja</button>}</div> }] : []),
      ]} />
      {writer && adjusting && <AdjustmentForm key={`${adjusting.lot.id}-${adjusting.writeOff}`} lot={adjusting.lot} writeOff={adjusting.writeOff} onClose={() => setAdjusting(null)} />}
      {admin && editing && <form className="mt-6 space-y-4" onSubmit={e => {
        e.preventDefault();
        mutation.mutate({ id: editing.id, data: { fechaVencimiento: editing.fechaVencimiento || null, numeroFactura: editing.numeroFactura || null, descripcion: editing.descripcion || null, activo: editing.activo } });
      }}>
        <h3 className="font-semibold">Editar lote</h3>
        <label className="block">Fecha de vencimiento<input className="block border rounded p-2" type="date" value={editing.fechaVencimiento ?? ""} onChange={e => setEditing({ ...editing, fechaVencimiento: e.target.value })} /></label>
        <label className="block">Número de factura<input className="block border rounded p-2" maxLength={60} value={editing.numeroFactura ?? ""} onChange={e => setEditing({ ...editing, numeroFactura: e.target.value })} /></label>
        <label className="block">Descripción<textarea className="block border rounded p-2" maxLength={255} value={editing.descripcion ?? ""} onChange={e => setEditing({ ...editing, descripcion: e.target.value })} /></label>
        <label className="block"><input type="checkbox" checked={editing.activo} onChange={e => setEditing({ ...editing, activo: e.target.checked })} /> Lote activo</label>
        <p className="text-sm text-gray-500">Desmarca para desactivar; marca para reactivar el lote.</p>
        <button type="submit" disabled={mutation.isPending} className="rounded-btn bg-[hsl(var(--primary))] text-white px-4 py-2">{mutation.isPending ? "Guardando..." : "Guardar lote"}</button>
        <button type="button" className="ml-4" onClick={() => setEditing(null)}>Cancelar</button>
      </form>}
    </ModalBody>
  </Modal>;
}
