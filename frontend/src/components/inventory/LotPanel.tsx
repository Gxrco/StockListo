import { useDialogPresence } from "@/lib/useDialogPresence";
import { Textarea } from "@/components/ui/Textarea";
import { AdjustmentForm } from "./AdjustmentForm";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { currency, decimalMul, formatDate, formatDateTime } from "@/lib/formatters";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusChip } from "@/components/ui/StatusChip";
import { Modal, ModalBody, ModalHeader, ModalFooter, ModalTitle, ModalDescription } from "@/components/ui/Modal";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { DateCell } from "@/components/ui/DateCell";
import { toast } from "@/components/ui/Toast";
import { useAuthStore } from "@/stores/authStore";

type Lot = {
  id: string; proveedorNombre: string | null; numeroFactura: string | null;
  fechaIngreso: string; fechaVencimiento: string | null; cantidadInicial: number;
  cantidadActual: number; unidadesPorCaja: number; costoUnitario: string; descripcion: string | null;
  activo: boolean; estadoLote: "ACTIVO" | "AGOTADO" | "VENCIDO" | "INACTIVO";
};
type Metadata = Pick<Lot, "fechaVencimiento" | "numeroFactura" | "descripcion" | "activo">;
const states = {
  ACTIVO: { label: "Activo", variant: "success" },
  AGOTADO: { label: "Agotado", variant: "neutral" },
  VENCIDO: { label: "Vencido", variant: "critical" },
  INACTIVO: { label: "Inactivo", variant: "neutral" },
} as const;

export function LotPanel({ product, onClose, open = true }: { open?: boolean; product: { id: string; nombre: string }; onClose: () => void }) {
  const role = useAuthStore(s => s.user?.rol);
  const admin = role === "ADMIN";
  const writer = admin || role === "OPERATOR";
  const [adjusting, setAdjusting] = useState<{ lot: Lot; writeOff: boolean } | null>(null);
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Lot | null>(null);
  const adjustment = useDialogPresence(adjusting);
  const edit = useDialogPresence(editing, lot => lot.id);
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
  const lotActions = (l: Lot) => [
    ...(admin ? [{ label: "Editar lote", onSelect: () => { setAdjusting(null); setEditing(l); } }] : []),
    { label: "Ajustar", onSelect: () => { setEditing(null); setAdjusting({ lot: l, writeOff: false }); } },
    ...(l.estadoLote === "VENCIDO" && l.cantidadActual > 0 ? [{ label: "Dar de baja", destructive: true, onSelect: () => { setEditing(null); setAdjusting({ lot: l, writeOff: true }); } }] : []),
  ];
  const renderActions = (l: Lot) => <div className="flex flex-wrap gap-3">{lotActions(l).map(action => <Button key={action.label} type="button" variant="ghost" size="sm" onClick={action.onSelect}>{action.label}</Button>)}</div>;
  return <Modal open={open} onClose={onClose}>
    <ModalHeader><ModalTitle>Lotes de {product.nombre}</ModalTitle><ModalDescription>Historial y estado de los lotes del producto.</ModalDescription></ModalHeader>
    <ModalBody>
      <DataTable mobileCard={l => <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="font-semibold">{l.proveedorNombre ?? "Sin proveedor"}</h3><StatusChip {...states[l.estadoLote]} /></div>
        <dl className="space-y-2 text-sm">
          <div><dt>Cantidad actual</dt><dd>{l.cantidadActual} unidades</dd></div>
          <div><dt>Presentación</dt><dd>{l.unidadesPorCaja} u./caja</dd></div>
          <div><dt>Vencimiento</dt><dd>{l.fechaVencimiento ? formatDate(`${l.fechaVencimiento}T12:00:00`) : "Sin vencimiento"}</dd></div>
          <div><dt>Costo unitario</dt><dd>{currency(l.costoUnitario)}</dd></div>
          <div><dt>Costo actual</dt><dd>{currency(decimalMul(l.costoUnitario, l.cantidadActual))}</dd></div>
        </dl>
        {writer && renderActions(l)}
        <details><summary className="cursor-pointer text-sm text-[hsl(var(--primary))] pointer-coarse:min-h-11 content-center">Ver detalles</summary>
          <dl className="mt-3 space-y-2 text-sm">
            <div><dt>Lote</dt><dd>{l.id}</dd></div>
            <div><dt>Factura</dt><dd>{l.numeroFactura ?? "—"}</dd></div>
            <div><dt>Ingreso</dt><dd>{formatDateTime(l.fechaIngreso)}</dd></div>
            <div><dt>Cantidad inicial</dt><dd>{l.cantidadInicial} unidades</dd></div>
            <div><dt>Descripción</dt><dd className="whitespace-pre-wrap">{l.descripcion ?? "—"}</dd></div>
          </dl>
        </details>
      </div>} rows={query.data?.data ?? []} rowKey={l => l.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} empty={<EmptyState title="Sin lotes" />} columns={[
        { id: "supplier", priority: "primary", header: "Proveedor / factura", cell: l => <><p>{l.proveedorNombre ?? "Sin proveedor"}</p>{l.numeroFactura && <p className="text-gray-600">Fact. {l.numeroFactura}</p>}{l.descripcion && <p className="max-w-80 break-words text-xs text-gray-600">{l.descripcion}</p>}</> },
        { id: "entry", header: "Ingreso", cell: l => <DateCell iso={l.fechaIngreso} /> },
        { id: "expiry", priority: "secondary", header: "Vencimiento", cell: l => l.fechaVencimiento ? formatDate(`${l.fechaVencimiento}T12:00:00`) : "Sin vencimiento" },
        { id: "current", priority: "secondary", header: "Quedan", cell: l => <>{l.cantidadActual} <span className="text-gray-600">de {l.cantidadInicial}</span></> },
        { id: "cost", header: "Costo unitario", cell: l => currency(l.costoUnitario) },
        { id: "state", priority: "secondary", header: "Estado", cell: l => <StatusChip {...states[l.estadoLote]} /> },
        ...(writer ? [{ id: "edit", priority: "secondary" as const, header: "", cell: (l: Lot) => <ActionMenu label={`Acciones del lote ${l.numeroFactura ?? l.id.slice(0, 8)}`} items={lotActions(l)} /> }] : []),
      ]} />
    </ModalBody>
      {writer && adjustment.item && <AdjustmentForm key={`adjustment-${adjustment.key}`} open={adjustment.open} lot={adjustment.item.lot} writeOff={adjustment.item.writeOff} onClose={() => setAdjusting(null)} />}
      {admin && edit.item && <Modal key={`edit-${edit.key}`} open={edit.open} onClose={() => setEditing(null)} onSubmit={e => {
        e.preventDefault();
        if (!editing) return;
        mutation.mutate({ id: editing.id, data: { fechaVencimiento: editing.fechaVencimiento || null, numeroFactura: editing.numeroFactura || null, descripcion: editing.descripcion || null, activo: editing.activo } });
      }}>
        <ModalHeader><ModalTitle>Editar lote</ModalTitle><ModalDescription>Actualiza los datos de este lote.</ModalDescription></ModalHeader>
        <ModalBody className="space-y-4">
        <Input label="Fecha de vencimiento" type="date" value={edit.item.fechaVencimiento ?? ""} onChange={e => setEditing({ ...edit.item!, fechaVencimiento: e.target.value })} />
        <Input label="Número de factura" maxLength={60} value={edit.item.numeroFactura ?? ""} onChange={e => setEditing({ ...edit.item!, numeroFactura: e.target.value })} />
        <Textarea label="Descripción" maxLength={255} value={edit.item.descripcion ?? ""} onChange={e => setEditing({ ...edit.item!, descripcion: e.target.value })} />
        <label className="flex items-center gap-2 pointer-coarse:min-h-11"><input type="checkbox" className="pointer-coarse:h-6 pointer-coarse:w-6" checked={edit.item.activo} onChange={e => setEditing({ ...edit.item!, activo: e.target.checked })} /> Lote activo</label>
        <p className="text-sm text-gray-500">Desmarca para desactivar; marca para reactivar el lote.</p>
        </ModalBody>
        <ModalFooter>
        <Button type="submit" disabled={mutation.isPending} className="rounded-btn bg-[hsl(var(--primary))] text-white px-4 py-2">{mutation.isPending ? "Guardando..." : "Guardar lote"}</Button>
        <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancelar</Button>
        </ModalFooter>
      </Modal>}
  </Modal>;
}
