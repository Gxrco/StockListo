import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Modal, ModalHeader, ModalBody, ModalFooter, ModalTitle, ModalDescription } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { NumberField } from "@/components/ui/NumberField";
import { Select } from "@/components/ui/Select";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/components/ui/Toast";
import { SearchSelect } from "@/components/ui/SearchSelect";
import type { SolicitudDetail } from "@/components/solicitudes/types";

type Product = { id: string; nombre: string };
const productKey = (product: Product) => product.id;
const productLabel = (product: Product) => product.nombre;
async function fetchProducts(search: string, page: number) {
  const result = await api.get<{ data: Product[]; meta: { total: number } }>(`/products?status=active&search=${encodeURIComponent(search)}&page=${page}&perPage=20`);
  return { items: result.data, total: result.meta.total };
}

export function DispatchRequestEditor({ request, onClose, open = true }: { request: SolicitudDetail; open?: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [destino, setDestino] = useState(request.destino ?? "");
  const [observaciones, setObservaciones] = useState(request.observaciones ?? "");
  const [comentario, setComentario] = useState("");
  const [product, setProduct] = useState<Product | null>(null);
  const [lines, setLines] = useState(() => {
    const groups = new Map<number, { productoId: string; nombre: string; cantidad: number | null; unit: string }>();
    for (const line of request.versiones.find(v => v.numero === request.versionActual)?.lineas ?? []) {
      const group = groups.get(line.grupo);
      if (group) {
        if (line.cantidadSolicitada == null) group.cantidad = (group.cantidad ?? 0) + line.cantidad;
      } else groups.set(line.grupo, { productoId: line.productoId, nombre: line.productoNombre ?? line.productoId,
        cantidad: line.cantidadSolicitada ?? line.cantidad, unit: line.cantidadSolicitada != null ? line.unidadPresentacion ?? "unidad" : "unidad" });
    }
    return [...groups.values()];
  });
  const valid = !!destino.trim() && lines.length > 0 && lines.every(line => line.cantidad !== null && Number.isSafeInteger(line.cantidad) && line.cantidad >= 1);
  const mutation = useMutation({
    mutationFn: () => api.post(`/solicitudes/${request.id}/versiones`, { destino: destino.trim(), observaciones: observaciones || null,
      comentario: comentario.trim() || null, lineas: lines.map(({ productoId, cantidad, unit }) => ({ productoId, cantidad, unit })) }),
    onSuccess: () => {
      for (const key of ["alerts", "solicitudes", "solicitud", "request-detail", "reports", "my-dashboard"]) void qc.invalidateQueries({ queryKey: [key] });
      toast.success("Corrección enviada para autorización"); onClose();
    },
    onError: error => toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo enviar la corrección."),
  });
  return <Modal open={open} onClose={onClose} onSubmit={event => { event.preventDefault(); if (valid) mutation.mutate(); }}>
    <ModalHeader><ModalTitle>Corregir solicitud de despacho</ModalTitle><ModalDescription>Modifica las cantidades y la presentación de cada producto.</ModalDescription></ModalHeader>
    <ModalBody className="min-w-0 space-y-4">
      <p className="rounded-card bg-amber-50 p-3 text-sm text-amber-900 break-words">Comentario del administrador: {request.comentarioDevolucion}</p>
      <p className="text-sm text-gray-700">Los lotes se asignarán por FEFO al aprobar. Se descartan las selecciones manuales anteriores.</p>

        <Input label="Destino" required maxLength={160} value={destino} onChange={e => setDestino(e.target.value)} />
        <Input label="Observaciones" maxLength={500} value={observaciones} onChange={e => setObservaciones(e.target.value)} />
        {lines.map((line, index) => <fieldset key={index} className="min-w-0 rounded-card border p-3 space-y-3">
          <legend className="max-w-full break-words px-1 font-medium">{line.nombre}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <NumberField label={`Cantidad de ${line.nombre}`} min={1} required value={line.cantidad} onValueChange={cantidad => setLines(old => old.map((l, i) => i === index ? { ...l, cantidad } : l))} />
            <Select label={`Presentación de ${line.nombre}`} value={line.unit} options={[{ value: "unidad", label: "Unidades" }, { value: "caja", label: "Cajas" }]} onChange={e => setLines(old => old.map((l, i) => i === index ? { ...l, unit: e.target.value } : l))} />
          </div>
          <Button type="button" variant="outline" size="sm" disabled={lines.length === 1 || mutation.isPending} onClick={() => setLines(old => old.filter((_, i) => i !== index))}>Quitar {line.nombre}</Button>
        </fieldset>)}
        <fieldset className="min-w-0 rounded-card border p-3 space-y-3">
          <legend className="px-1 font-medium">Agregar producto</legend>
          <SearchSelect label="Producto para agregar" fetchPage={fetchProducts} getKey={productKey} getLabel={productLabel} value={product} onChange={setProduct} />
          <Button type="button" variant="outline" disabled={!product || lines.length >= 100 || mutation.isPending} onClick={() => {
            if (product) setLines(old => [...old, { productoId: product.id, nombre: product.nombre, cantidad: 1, unit: "unidad" }]);
            setProduct(null);
          }}>Agregar línea</Button>
        </fieldset>
        <Input label="Comentario de la corrección" maxLength={500} value={comentario} onChange={e => setComentario(e.target.value)} />
    </ModalBody>
    <ModalFooter><Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>Cancelar</Button><Button type="submit" loading={mutation.isPending} disabled={!valid}>Enviar corrección</Button></ModalFooter>
  </Modal>;
}
