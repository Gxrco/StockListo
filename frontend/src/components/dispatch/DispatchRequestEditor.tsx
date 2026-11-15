import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/components/ui/Toast";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import type { SolicitudDetail } from "@/components/solicitudes/types";

export function DispatchRequestEditor({ request, onClose }: { request: SolicitudDetail; onClose: () => void }) {
  const qc = useQueryClient();
  const [destino, setDestino] = useState(request.destino ?? "");
  const [observaciones, setObservaciones] = useState(request.observaciones ?? "");
  const [comentario, setComentario] = useState("");
  const [search, setSearch] = useState("");
  const [productId, setProductId] = useState("");
  const debounced = useDebouncedValue(search.trim(), 300);
  const products = useQuery({ queryKey: ["products", "correction", debounced],
    queryFn: () => api.get<{ data: { id: string; nombre: string }[] }>(`/products?status=active&q=${encodeURIComponent(debounced)}&perPage=20`), enabled: !!debounced });
  const [lines, setLines] = useState(() => {
    const groups = new Map<number, { productoId: string; nombre: string; cantidad: number; unit: string }>();
    for (const line of request.versiones.find(v => v.numero === request.versionActual)?.lineas ?? []) {
      const group = groups.get(line.grupo);
      if (group) {
        if (line.cantidadSolicitada == null) group.cantidad += line.cantidad;
      } else groups.set(line.grupo, { productoId: line.productoId, nombre: line.productoNombre ?? line.productoId,
        cantidad: line.cantidadSolicitada ?? line.cantidad, unit: line.cantidadSolicitada != null ? line.unidadPresentacion ?? "unidad" : "unidad" });
    }
    return [...groups.values()];
  });
  const mutation = useMutation({
    mutationFn: () => api.post(`/solicitudes/${request.id}/versiones`, { destino: destino.trim(), observaciones: observaciones || null,
      comentario: comentario.trim() || null, lineas: lines.map(({ productoId, cantidad, unit }) => ({ productoId, cantidad, unit })) }),
    onSuccess: () => {
      for (const key of ["alerts", "solicitudes", "solicitud", "request-detail", "reports", "my-dashboard"]) void qc.invalidateQueries({ queryKey: [key] });
      toast.success("Corrección enviada para autorización"); onClose();
    },
    onError: error => toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo enviar la corrección."),
  });
  return <Modal open onClose={onClose}>
    <ModalHeader><Dialog.Title>Corregir solicitud de despacho</Dialog.Title><Dialog.Description>Modifica las cantidades y la presentación de cada producto.</Dialog.Description></ModalHeader>
    <ModalBody className="min-w-0 space-y-4">
      <p className="rounded-card bg-amber-50 p-3 text-sm text-amber-900 break-words">Comentario del administrador: {request.comentarioDevolucion}</p>
      <p className="text-sm text-gray-700">Los lotes se asignarán por FEFO al aprobar. Se descartan las selecciones manuales anteriores.</p>
      <form className="space-y-4" onSubmit={event => { event.preventDefault(); mutation.mutate(); }}>
        <Input label="Destino" required maxLength={160} value={destino} onChange={e => setDestino(e.target.value)} />
        <Input label="Observaciones (opcional)" maxLength={500} value={observaciones} onChange={e => setObservaciones(e.target.value)} />
        {lines.map((line, index) => <fieldset key={index} className="min-w-0 rounded-card border p-3 space-y-3">
          <legend className="max-w-full break-words px-1 font-medium">{line.nombre}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label={`Cantidad de ${line.nombre}`} type="number" min={1} step={1} required value={line.cantidad} onChange={e => setLines(old => old.map((l, i) => i === index ? { ...l, cantidad: Number(e.target.value) } : l))} />
            <Select label={`Presentación de ${line.nombre}`} value={line.unit} options={[{ value: "unidad", label: "Unidades" }, { value: "caja", label: "Cajas" }]} onChange={e => setLines(old => old.map((l, i) => i === index ? { ...l, unit: e.target.value } : l))} />
          </div>
          <Button type="button" variant="outline" size="sm" disabled={lines.length === 1 || mutation.isPending} onClick={() => setLines(old => old.filter((_, i) => i !== index))}>Quitar {line.nombre}</Button>
        </fieldset>)}
        <fieldset className="min-w-0 rounded-card border p-3 space-y-3">
          <legend className="px-1 font-medium">Agregar producto</legend>
          <Input label="Buscar producto" type="search" value={search} onChange={e => { setSearch(e.target.value); setProductId(""); }} />
          <Select label="Producto para agregar" placeholder="Seleccionar producto" value={productId} onChange={e => setProductId(e.target.value)} options={(products.data?.data ?? []).map(p => ({ value: p.id, label: p.nombre }))} />
          {products.isFetching && <p role="status" className="text-sm">Buscando productos…</p>}
          {products.error && <div role="alert"><p>No se pudieron buscar los productos.</p><Button type="button" variant="outline" onClick={() => void products.refetch()}>Reintentar búsqueda</Button></div>}
          <Button type="button" variant="outline" disabled={!productId || lines.length >= 100 || mutation.isPending} onClick={() => {
            const product = products.data?.data.find(p => p.id === productId);
            if (product) setLines(old => [...old, { productoId: product.id, nombre: product.nombre, cantidad: 1, unit: "unidad" }]);
            setProductId(""); setSearch("");
          }}>Agregar línea</Button>
        </fieldset>
        <Input label="Comentario de la corrección (opcional)" maxLength={500} value={comentario} onChange={e => setComentario(e.target.value)} />
        <div className="flex flex-wrap gap-3"><Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>Cancelar</Button><Button type="submit" loading={mutation.isPending} disabled={!destino.trim() || !lines.length}>Enviar corrección</Button></div>
      </form>
    </ModalBody>
  </Modal>;
}
