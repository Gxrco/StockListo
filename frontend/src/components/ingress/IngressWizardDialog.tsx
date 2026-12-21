import { Title, Description } from "@radix-ui/react-dialog";
import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { NumberField } from "@/components/ui/NumberField";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { toast } from "@/components/ui/Toast";
import { api, ApiError } from "@/lib/api";
import { needsAuthorization } from "@/lib/authorization";
import { currency, compareDecimal, decimalDiv, decimalMul, decimalAdd, formatDate } from "@/lib/formatters";
import { unidadOptions } from "@/lib/units";
import { useAuthStore } from "@/stores/authStore";
import { SearchSelect } from "@/components/ui/SearchSelect";
import { Select } from "@/components/ui/Select";
import { DataTable } from "@/components/ui/DataTable";
import { Skeleton } from "@/components/ui/Skeleton";
import type { SolicitudDetail } from "@/components/solicitudes/types";

const MAX_LINES = 100;
type Product = { id: string; nombre: string; codigo: string; unidadBase: string; categoria?: { nombre: string }; stockActual?: number };
type Envelope<T> = { data: T };
type CostMode = "total" | "unitario";
interface LineDraft {
  producto: Product | null;
  cantidadCajas: number | null;
  unidadesPorCaja: number | null;
  fechaVencimiento: string;
  descripcion: string;
  costMode: CostMode;
  /** Decimal strings: a cost never becomes a JS number. */
  costoTotal: string;
  costoUnitario: string;
}
type InvoiceLine = LineDraft & { key: number; producto: Product; cantidadCajas: number; unidadesPorCaja: number };

const emptyLine = (costMode: CostMode = "total"): LineDraft => ({
  producto: null, cantidadCajas: null, unidadesPorCaja: 1, fechaVencimiento: "", descripcion: "", costMode, costoTotal: "", costoUnitario: "",
});
function validCost(value: string): boolean {
  return /^\d+(?:\.\d+)?$/.test(value) && compareDecimal(value, "0") > 0;
}
const lineUnits = (line: { cantidadCajas: number; unidadesPorCaja: number }) => line.cantidadCajas * line.unidadesPorCaja;
const lineTotal = (line: InvoiceLine) => line.costMode === "total" ? line.costoTotal || "0" : decimalMul(line.costoUnitario || "0", lineUnits(line));

// ── Line form ─────────────────────────────────────────────────────────────────

const productKey = (product: Product) => product.id;
const productLabel = (product: Product) => product.codigo ? `${product.nombre} · ${product.codigo}` : product.nombre;
async function fetchProducts(search: string, page: number) {
  const result = await api.get<{ data: Product[]; meta: { total: number } }>(`/products?status=active&search=${encodeURIComponent(search)}&page=${page}&perPage=20`);
  return { items: result.data, total: result.meta.total };
}

/** One invoice line on a single form. The parent remounts it (by key) for the next line. */
function LineForm({ initial, editing, full, focusOnMount, onSave, onDiscard, onDirtyChange }: {
  initial: LineDraft; editing: boolean; full: boolean; focusOnMount: boolean;
  onSave: (line: Omit<InvoiceLine, "key">) => void; onDiscard: () => void; onDirtyChange: (dirty: boolean) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [creating, setCreating] = useState(false);
  const [costError, setCostError] = useState("");
  const [note, setNote] = useState(!!initial.descripcion);
  const section = useRef<HTMLElement>(null);
  const set = (patch: Partial<LineDraft>) => setDraft(current => ({ ...current, ...patch }));
  const focusField = (selector: string) => {
    // On touch, focusing a field would open the keyboard over the form.
    const fine = window.matchMedia?.("(pointer: fine)").matches;
    section.current?.querySelector<HTMLElement>(fine ? selector : "h2")?.focus();
  };
  const dirty = creating || editing || !!draft.producto || draft.cantidadCajas !== null || draft.unidadesPorCaja !== 1
    || !!(draft.fechaVencimiento || draft.descripcion || draft.costoTotal || draft.costoUnitario);
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => { if (focusOnMount) focusField('[role="combobox"]'); }, [focusOnMount]);

  const box = draft.producto?.unidadBase === "caja";
  const cost = draft.costMode === "total" ? draft.costoTotal : draft.costoUnitario;
  const units = (draft.cantidadCajas ?? 0) * (draft.unidadesPorCaja ?? 0);
  const preview = units > 0 && validCost(cost)
    ? draft.costMode === "total" ? { unitario: decimalDiv(cost, String(units), 4), total: cost } : { unitario: cost, total: decimalMul(cost, units) }
    : null;

  return <section ref={section} aria-label={editing ? "Editar línea" : "Agregar línea"} className="space-y-4 rounded-card border border-[hsl(var(--border))] p-4">
    <h2 tabIndex={-1} className="outline-none text-base font-semibold text-gray-800">{creating ? "Crear producto" : editing ? "Editar línea" : "Agregar línea"}</h2>
    {creating ? <InlineProduct onCancel={() => { setCreating(false); setTimeout(() => section.current?.querySelector("h2")?.focus(), 0); }}
      onSelect={producto => { set({ producto }); setCreating(false); setTimeout(() => focusField('input[inputmode="numeric"]'), 0); }} />
      : <form className="space-y-4" onSubmit={event => {
        event.preventDefault();
        const { producto, cantidadCajas, unidadesPorCaja } = draft;
        if (!validCost(cost)) { setCostError("Ingresa un costo válido mayor a 0"); return; }
        if (!producto || !cantidadCajas || !unidadesPorCaja || full) return;
        onSave({ ...draft, producto, cantidadCajas, unidadesPorCaja });
      }}>
      <SearchSelect
        openOnFocus={false} required label="Producto" placeholder="Nombre o código del producto..." fetchPage={fetchProducts}
        getKey={productKey} getLabel={productLabel} value={draft.producto} onChange={producto => { set({ producto }); if (producto) setTimeout(() => focusField('input[inputmode="numeric"]'), 0); }}
        emptyContent={<div className="space-y-2"><p>¿No encuentras el producto?</p><Button type="button" variant="outline" onClick={() => setCreating(true)}>Crear nuevo producto</Button></div>}
        renderOption={p => <><p>{p.nombre}</p><p className="text-xs text-gray-500">{p.codigo} · {p.categoria?.nombre ?? "Sin categoría"} · Stock: {p.stockActual ?? "—"}</p></>} />
      {draft.producto && <div className="space-y-4 animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <NumberField label={`Cantidad (${box ? "cajas" : "cajas / unidades"})`} required min={1} placeholder="10"
          value={draft.cantidadCajas} onValueChange={cantidadCajas => set({ cantidadCajas })} />
        <NumberField label={`Unidades por ${box ? "caja" : "presentación"}`} required min={1} hint="1 si se ingresa por unidad"
          value={draft.unidadesPorCaja} onValueChange={unidadesPorCaja => set({ unidadesPorCaja })} />
        <Input label="Fecha de vencimiento" type="date" className="w-full" value={draft.fechaVencimiento} onChange={e => set({ fechaVencimiento: e.target.value })} />
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <SegmentedControl aria-label="Cómo ingresar el costo" value={draft.costMode} onChange={mode => { set({ costMode: mode as CostMode }); setCostError(""); }}
          options={[{ value: "total", label: "Costo total" }, { value: "unitario", label: "Costo unitario" }]} />
        <div className="w-full sm:w-56">
          <Input key={draft.costMode} label={draft.costMode === "total" ? "Costo total del lote (Q)" : "Costo por unidad (Q)"}
            required type="number" inputMode="decimal" step="any" min="0" placeholder={draft.costMode === "total" ? "500.00" : "20.00"} error={costError}
            value={cost} onChange={e => { setCostError(""); set(draft.costMode === "total" ? { costoTotal: e.target.value } : { costoUnitario: e.target.value }); }} />
        </div>
        {preview && <p role="status" className="py-2 text-sm text-gray-600">{units} {units === 1 ? "unidad" : "unidades"} · {currency(preview.unitario)} c/u · <strong className="text-[hsl(var(--primary))]">{currency(preview.total)}</strong></p>}
      </div>
      {note && <Input label="Descripción" maxLength={255} placeholder="Notas del lote..." value={draft.descripcion} onChange={e => set({ descripcion: e.target.value })} />}
      </div>}
      {(draft.producto || dirty) && <div className="flex flex-wrap items-center justify-end gap-3">
        {draft.producto && !note && <Button type="button" variant="ghost" className="mr-auto" onClick={() => { setNote(true); setTimeout(() => section.current?.querySelector<HTMLElement>('input[maxlength="255"]')?.focus(), 0); }}>Agregar nota</Button>}
        {full && !editing && <p className="text-sm text-gray-600">Una factura admite hasta {MAX_LINES} líneas.</p>}
        {dirty && <Button type="button" variant="ghost" onClick={onDiscard}>{editing ? "Cancelar edición" : "Limpiar línea"}</Button>}
        {draft.producto && <Button type="submit" disabled={full && !editing}>{editing ? "Guardar línea" : "Agregar línea"}</Button>}
      </div>}
    </form>}
  </section>;
}

function InlineProduct({ onSelect, onCancel }: { onSelect: (p: Product) => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const [stockMinimo, setStockMinimo] = useState<number | null>(0);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["categories"], queryFn: () => api.get<Envelope<{id: string; nombre: string}[]>>("/categories"),
  });
  const mutation = useMutation({
    mutationFn: (body: object) => api.post<Envelope<Product>>("/products", body),
    onSuccess: (res) => { void qc.invalidateQueries({queryKey: ["products"]}); onSelect(res.data); },
    onError: (e) => setError(e instanceof ApiError ? e.problem.detail : "Error al crear producto"),
  });
  return <form id="inline-product" className="space-y-4" onSubmit={(e) => {
    e.preventDefault();
    if (mutation.isPending || isLoading || isError) return;
    const form = new FormData(e.currentTarget);
    mutation.mutate({codigo: form.get("codigo"), nombre: form.get("nombre"),
      idCategoria: form.get("idCategoria"), unidadBase: form.get("unidadBase"),
      stockMinimo: Number(form.get("stockMinimo"))});
  }}>
    <p className="text-sm text-gray-600">Crea el producto y sigue con la línea.</p>
    <div className="grid gap-4 sm:grid-cols-2">
    <Input label="Código" name="codigo" required maxLength={60} />
    <Input label="Nombre" name="nombre" required maxLength={200} />
    {isLoading ? <Skeleton className="h-10" /> : <Select label="Categoría" name="idCategoria" required placeholder="Seleccionar categoría"
      options={(data?.data ?? []).map(c => ({value:c.id, label:c.nombre}))} />}
    {isError && <Button type="button" onClick={() => void refetch()}>Reintentar categorías</Button>}
    <Select label="Unidad base" name="unidadBase" defaultValue="unidad" required options={unidadOptions} />
    <NumberField label="Stock mínimo" hint="Con 0 no se generan alertas de stock." name="stockMinimo" min={0} value={stockMinimo} onValueChange={setStockMinimo} required />
    </div>
    {error && <p role="alert">{error}</p>}
    {mutation.isPending && <p role="status">Creando producto…</p>}
    <div className="flex flex-wrap justify-end gap-3">
      <Button type="button" variant="ghost" disabled={mutation.isPending} onClick={onCancel}>Cancelar</Button>
      <Button type="submit" loading={mutation.isPending} disabled={isLoading || isError}>Crear y seleccionar</Button>
    </div>
  </form>;
}

// ── Main component ────────────────────────────────────────────────────────────

interface Props {
  open?: boolean;
  onClose: () => void;
  correction?: SolicitudDetail;
}

function correctionLines(correction?: SolicitudDetail): InvoiceLine[] {
  return correction?.versiones.find(v => v.numero === correction.versionActual)?.lineas.map((l, index) => ({
    key: -1 - index,
    producto: { id: l.productoId, nombre: l.productoNombre ?? l.productoId, codigo: "", unidadBase: "unidad" },
    cantidadCajas: l.cantidadPresentacion ?? 1, unidadesPorCaja: l.unidadesPorCaja ?? l.cantidad,
    fechaVencimiento: l.fechaVencimiento ?? "", descripcion: l.descripcion ?? "",
    costMode: l.costoTotal !== null ? "total" : "unitario", costoTotal: l.costoTotal ?? "", costoUnitario: l.costoTotal !== null ? "" : l.costoUnitario ?? "",
  })) ?? [];
}

/** Two screens per invoice: entry (header and one line at a time) and summary (lines, total, send). */
export function IngressWizardDialog({ open = true, onClose, correction }: Props) {
  const qc = useQueryClient();
  const queued = useAuthStore(state => needsAuthorization(state.user, "INGRESO")) === true;
  const [initialLines] = useState(() => correctionLines(correction));
  const [lines, setLines] = useState(initialLines);
  const [form, setForm] = useState<{ key: number; editing: number | null; initial: LineDraft; focus: boolean }>({ key: 0, editing: null, initial: emptyLine(), focus: false });
  // A returned request already has its lines: start by showing them.
  const [step, setStep] = useState<"entry" | "summary">(correction ? "summary" : "entry");
  const header = useRef<HTMLElement>(null);
  const summaryTitle = useRef<HTMLHeadingElement>(null);
  const [lineDirty, setLineDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [proveedorId, setProveedorId] = useState(correction?.proveedorId ?? "");
  const [numeroFactura, setNumeroFactura] = useState(correction?.numeroFactura ?? "");
  const [fecha, setFecha] = useState(correction?.fechaDocumento ?? "");
  const [comentario, setComentario] = useState("");
  const suppliers = useQuery({queryKey: ["suppliers"], queryFn: () => api.get<Envelope<{id: string; nombre: string}[]>>("/suppliers")});

  const openForm = (initial: LineDraft, editing: number | null = null, focus = true) =>
    setForm(current => ({ key: current.key + 1, editing, initial, focus }));

  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => {
      setLines([]); setProveedorId(""); setNumeroFactura(""); setFecha(""); setComentario("");
      openForm(emptyLine(), null, false); setStep("entry");
    }, 350);
    return () => clearTimeout(timer);
  }, [open]);

  const showSummary = () => { setLineDirty(false); setStep("summary"); setTimeout(() => summaryTitle.current?.focus(), 0); };
  const showEntry = (initial: LineDraft = emptyLine(lines.at(-1)?.costMode), editing: number | null = null) => { openForm(initial, editing); setStep("entry"); };
  const editHeader = () => {
    openForm(emptyLine(lines.at(-1)?.costMode), null, false); setStep("entry");
    setTimeout(() => header.current?.querySelector("select")?.focus(), 0);
  };
  const removeLine = (line: InvoiceLine) => {
    const rest = lines.filter(item => item !== line);
    setLines(rest);
    if (rest.length) summaryTitle.current?.focus(); else showEntry();
  };

  const unsaved = lineDirty || !!comentario || (correction ? lines !== initialLines : lines.length > 0)
    || proveedorId !== (correction?.proveedorId ?? "") || numeroFactura !== (correction?.numeroFactura ?? "") || fecha !== (correction?.fechaDocumento ?? "");
  const requestClose = () => { if (unsaved) setConfirmDiscard(true); else onClose(); };

  const mutation = useMutation({
    mutationFn: (payload: object) => api.post<Envelope<{requiresAuthorization?: boolean}>>(correction ? `/solicitudes/${correction.id}/versiones` : "/stock-ingress/batch", payload),
    onSuccess: (res) => {
      if (correction) toast.success("Corrección enviada para autorización");
      else if (res?.data?.requiresAuthorization) toast.info("Ingreso enviado para autorización del administrador");
      else toast.success("Ingreso registrado exitosamente");
      for (const key of ["products", "reports", "alerts", "solicitudes", "solicitud", "request-detail", "my-dashboard"]) void qc.invalidateQueries({queryKey: [key]});
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.problem.detail : "Error al registrar el ingreso"),
  });

  const saveLine = (line: Omit<InvoiceLine, "key">) => {
    setLines(old => form.editing === null ? [...old, { ...line, key: form.key }] : old.map(l => l.key === form.editing ? { ...line, key: l.key } : l));
    openForm(emptyLine(line.costMode));
    if (form.editing !== null) showSummary();
  };
  const discardLine = () => {
    const editing = form.editing !== null;
    openForm(emptyLine(form.initial.costMode));
    if (editing) showSummary();
  };
  const handleConfirm = () => {
    if (!lines.length) return;
    mutation.mutate({
      ...(correction ? { comentario: comentario.trim() || null } : {}),
      header: { proveedorId: proveedorId || null, numeroFactura: numeroFactura || null, fecha: fecha || null },
      lineas: lines.map(line => ({
        productoId: line.producto.id, cantidadCajas: line.cantidadCajas, unidadesPorCaja: line.unidadesPorCaja,
        fechaVencimiento: line.fechaVencimiento || null, descripcion: line.descripcion || null,
        ...(line.costMode === "total" ? {costoTotal: line.costoTotal} : {costoUnitario: line.costoUnitario}),
      })),
    });
  };

  return <>
    <Modal open={open} onClose={requestClose}>
      <ModalHeader>
        <Title className="text-lg font-semibold">{correction ? "Corregir solicitud de ingreso" : "Nuevo ingreso de productos"}</Title>
        <Description className="mt-1 text-sm text-gray-500">{step === "entry" ? "Completa los datos de la factura y agrega los productos uno por uno." : "Revisa la factura antes de enviarla."}</Description>
      </ModalHeader>
      <ModalBody className="space-y-6">
        {correction?.comentarioDevolucion && <p className="rounded-card bg-amber-50 p-3 text-sm text-amber-900 break-words">Comentario del administrador: {correction.comentarioDevolucion}</p>}
        {step === "entry" ? <div key="entry" className="space-y-6 animate-in fade-in-0 duration-200 motion-reduce:animate-none">
          <section ref={header} aria-label="Datos de la factura" className="grid gap-4 md:grid-cols-3">
            <div>
              <Select label="Proveedor" value={proveedorId} onChange={e => setProveedorId(e.target.value)}
                placeholder="Sin proveedor" options={(suppliers.data?.data ?? []).map(p => ({value:p.id, label:p.nombre}))} />
              {suppliers.isError && <Button onClick={() => void suppliers.refetch()}>Reintentar proveedores</Button>}
            </div>
            <Input label="N° Factura" maxLength={60} value={numeroFactura} onChange={e => setNumeroFactura(e.target.value)} />
            <Input label="Fecha de ingreso" type="date" value={fecha} onChange={e => setFecha(e.target.value)} />
          </section>

          <LineForm key={form.key} initial={form.initial} editing={form.editing !== null} full={lines.length >= MAX_LINES} focusOnMount={form.focus}
            onSave={saveLine} onDiscard={discardLine} onDirtyChange={setLineDirty} />
        </div> : <div key="summary" className="space-y-6 animate-in fade-in-0 duration-200 motion-reduce:animate-none">
          <section aria-label="Datos de la factura" className="flex flex-wrap items-start justify-between gap-4 rounded-card border border-[hsl(var(--border))] p-4">
            <dl className="grid min-w-0 flex-1 gap-4 text-sm sm:grid-cols-3">
              {[["Proveedor", suppliers.data?.data.find(item => item.id === proveedorId)?.nombre ?? (proveedorId ? "—" : "Sin proveedor")], ["N° Factura", numeroFactura || "Sin número"], ["Fecha de ingreso", fecha ? formatDate(fecha) : "Hoy"]]
                .map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-gray-600">{label}</dt><dd className="break-words font-medium text-gray-800">{value}</dd></div>)}
            </dl>
            <Button variant="ghost" size="sm" disabled={mutation.isPending} onClick={editHeader}>Editar datos</Button>
          </section>
          <section aria-label="Líneas de la factura" className="space-y-3">
            <h2 ref={summaryTitle} tabIndex={-1} className="outline-none text-base font-semibold text-gray-800">Líneas de la factura ({lines.length})</h2>
            <DataTable rowKey={l => l.key} rows={lines} columns={[
              {id:"producto", priority:"primary", header:"Producto", cell:l => l.producto.nombre},
              {id:"unidades", priority:"secondary", header:"Unidades", cell:l => lineUnits(l)},
              {id:"presentacion", priority:"secondary", header:"Presentación", cell:l => `${l.cantidadCajas} × ${l.unidadesPorCaja} u./caja`},
              {id:"vencimiento", priority:"secondary", header:"Vencimiento", cell:l => l.fechaVencimiento ? formatDate(l.fechaVencimiento) : "Sin vencimiento"},
              {id:"unitario", header:"Costo unitario", cell:l => <span className="whitespace-nowrap">{currency(decimalDiv(lineTotal(l), String(lineUnits(l)), 4))}</span>},
              {id:"total", priority:"secondary", header:"Total", cell:l => <span className="whitespace-nowrap">{currency(lineTotal(l))}</span>},
              {id:"acciones", priority:"secondary", header:"Acciones", cell:l => <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" disabled={mutation.isPending} onClick={() => showEntry(l, l.key)}>Editar</Button>
                <Button variant="outline" size="sm" className="text-[hsl(var(--error))]" disabled={mutation.isPending} onClick={() => removeLine(l)}>Quitar</Button>
              </div>},
            ]} />
          </section>
          {correction && <Input label="Comentario de la corrección" maxLength={500} value={comentario} onChange={e => setComentario(e.target.value)} />}
        </div>}
      </ModalBody>
      <ModalFooter>
        <div className="mr-auto min-w-0 space-y-1 text-sm">
          {lines.length > 0 && <p role="status" className="font-semibold text-gray-800">{lines.length === 1 ? "1 línea" : `${lines.length} líneas`} · Total factura: {currency(lines.reduce((sum,l) => decimalAdd(sum, lineTotal(l)), "0"))}</p>}
          {step === "entry" && lines.length > 0 && lineDirty && <p className="text-amber-900">{form.editing !== null ? "Guarda o cancela la edición para volver al resumen." : "Termina o limpia la línea en curso para continuar."}</p>}
          {step === "summary" && queued && !correction && <p className="text-gray-600">Un administrador debe aprobar este ingreso antes de que sume al stock.</p>}
        </div>
        {step === "entry" ? <>
          <Button variant="outline" onClick={requestClose}>Cancelar</Button>
          <Button variant="primary" disabled={!lines.length || lineDirty} onClick={showSummary}>Ver resumen</Button>
        </> : <>
          <Button variant="outline" disabled={mutation.isPending || lines.length >= MAX_LINES} onClick={() => showEntry()}>Agregar otro producto</Button>
          <Button variant="accent" disabled={!lines.length} loading={mutation.isPending} onClick={handleConfirm}>{correction ? "Enviar corrección" : queued ? "Enviar a autorización" : "Confirmar ingreso"}</Button>
        </>}
      </ModalFooter>
    </Modal>
    <ConfirmDialog open={open && confirmDiscard} onClose={() => setConfirmDiscard(false)} destructive
      title={correction ? "¿Descartar la corrección?" : "¿Descartar la factura?"}
      description={lines.length ? `Se perderán los cambios sin enviar${correction ? "" : `, incluidas ${lines.length === 1 ? "1 línea" : `${lines.length} líneas`}`}.` : "Se perderán los datos que ya escribiste."}
      confirmLabel="Descartar" cancelLabel="Seguir editando" onConfirm={() => { setConfirmDiscard(false); onClose(); }} />
  </>;
}
