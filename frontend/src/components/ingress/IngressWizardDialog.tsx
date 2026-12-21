import { Title, Description } from "@radix-ui/react-dialog";
import { useEffect, useRef, useState } from "react";
import { CircleHelp, PackagePlus, Plus } from "lucide-react";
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
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import type { SolicitudDetail } from "@/components/solicitudes/types";

const MAX_LINES = 100;
const LINE_FORM = "ingress-line";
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
/** `ready`: a product is chosen, so the line can be saved. */
type LineState = { dirty: boolean; ready: boolean };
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

/** With help on, one question of the product form: its title beside the fields from `lg`, above them
 * below it. Otherwise it dissolves into the quick grid. The fields stay mounted either way. */
function FieldGroup({ guided, title, hint, children }: { guided: boolean; title: string; hint: string; children: React.ReactNode }) {
  return <div className={guided ? "grid gap-5 py-8 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-12" : "contents"}>
    {guided && <div><h3 className="text-sm font-semibold text-gray-800">{title}</h3><p className="mt-1 text-sm text-gray-600">{hint}</p></div>}
    <div className={guided ? "min-w-0 space-y-5" : "contents"}>{children}</div>
  </div>;
}

/** One product of the invoice, on its own screen. The dialog footer submits it, and the parent
 * remounts it (by key) for the next one. */
function LineForm({ initial, editing, guided, onGuidedChange, onSave, onStateChange }: {
  initial: LineDraft; editing: boolean; guided: boolean; onGuidedChange: (guided: boolean) => void;
  onSave: (line: Omit<InvoiceLine, "key">) => void; onStateChange: (state: LineState) => void;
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
  const ready = !!draft.producto && !creating;
  useEffect(() => { onStateChange({ dirty, ready }); }, [dirty, ready, onStateChange]);
  useEffect(() => { focusField('[role="combobox"]'); }, []);

  const box = draft.producto?.unidadBase === "caja";
  const cost = draft.costMode === "total" ? draft.costoTotal : draft.costoUnitario;
  const units = (draft.cantidadCajas ?? 0) * (draft.unidadesPorCaja ?? 0);
  const preview = units > 0 && validCost(cost)
    ? draft.costMode === "total" ? { unitario: decimalDiv(cost, String(units), 4), total: cost } : { unitario: cost, total: decimalMul(cost, units) }
    : null;
  const summary = preview && <p role="status" className="py-2 text-sm text-gray-600">{units} {units === 1 ? "unidad" : "unidades"} · {currency(preview.unitario)} c/u · <strong className="text-[hsl(var(--primary))]">{currency(preview.total)}</strong></p>;
  const setCostMode = (costMode: CostMode) => { set({ costMode }); setCostError(""); };

  return <section ref={section} aria-label={editing ? "Editar producto" : "Agregar producto"} className={creating ? "space-y-6" : undefined}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 tabIndex={-1} className="outline-none text-lg font-semibold text-gray-800">{creating ? "Crear producto" : editing ? "Editar producto" : "Agregar producto"}</h2>
      {!creating && <Button type="button" variant="outline" aria-pressed={guided} onClick={() => onGuidedChange(!guided)}><CircleHelp size={16} aria-hidden="true" />{guided ? "Ocultar ayuda" : "Ayuda"}</Button>}
    </div>
    {creating ? <InlineProduct onCancel={() => { setCreating(false); setTimeout(() => section.current?.querySelector("h2")?.focus(), 0); }}
      onSelect={producto => { set({ producto }); setCreating(false); setTimeout(() => focusField('input[inputmode="numeric"]'), 0); }} />
      : <form id={LINE_FORM} className={guided ? "divide-y divide-gray-200" : "grid gap-6 pt-6"} onSubmit={event => {
        event.preventDefault();
        const { producto, cantidadCajas, unidadesPorCaja } = draft;
        if (!validCost(cost)) { setCostError("Ingresa un costo válido mayor a 0"); return; }
        if (!producto || !cantidadCajas || !unidadesPorCaja) return;
        onSave({ ...draft, producto, cantidadCajas, unidadesPorCaja });
      }}>
      <FieldGroup guided={guided} title="¿Qué llegó?" hint="Búscalo por nombre o código.">
      <SearchSelect
        openOnFocus={false} required label="Producto" placeholder="Nombre o código del producto..." fetchPage={fetchProducts}
        getKey={productKey} getLabel={productLabel} value={draft.producto} onChange={producto => { set({ producto }); if (producto) setTimeout(() => focusField('input[inputmode="numeric"]'), 0); }}
        emptyContent={<div className="space-y-2"><p>¿No encuentras el producto?</p><Button type="button" variant="outline" onClick={() => setCreating(true)}>Crear nuevo producto</Button></div>}
        renderOption={p => <><p>{p.nombre}</p><p className="text-xs text-gray-500">{p.codigo} · {p.categoria?.nombre ?? "Sin categoría"} · Stock: {p.stockActual ?? "—"}</p></>} />
      </FieldGroup>
      {draft.producto && <div className={`${guided ? "divide-y divide-gray-200" : "grid items-start gap-6 sm:grid-cols-2 lg:grid-cols-4"} animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none`}>
        <FieldGroup guided={guided} title="¿Cuánto llegó?" hint="Si viene suelto, deja 1 unidad por presentación.">
          <div className={guided ? "grid gap-x-8 gap-y-5 sm:grid-cols-2" : "contents"}>
            <NumberField label={`Cantidad (${box ? "cajas" : "cajas / unidades"})`} required min={1} placeholder="10"
              value={draft.cantidadCajas} onValueChange={cantidadCajas => set({ cantidadCajas })} />
            <NumberField label={`Unidades por ${box ? "caja" : "presentación"}`} required min={1}
              value={draft.unidadesPorCaja} onValueChange={unidadesPorCaja => set({ unidadesPorCaja })} />
          </div>
        </FieldGroup>
        <FieldGroup guided={guided} title="¿Cuánto costó?" hint="Escribe el total del lote o el precio por unidad; el otro se calcula solo.">
          {guided && <SegmentedControl aria-label="Cómo ingresar el costo" value={draft.costMode} onChange={mode => setCostMode(mode as CostMode)}
            options={[{ value: "total", label: "Costo total" }, { value: "unitario", label: "Costo unitario" }]} />}
          <div className={guided ? "grid items-end gap-x-8 gap-y-5 sm:grid-cols-2" : "contents"}>
            <div>
              <Input key={draft.costMode} label={draft.costMode === "total" ? "Costo total del lote (Q)" : "Costo por unidad (Q)"}
                required type="number" inputMode="decimal" step="any" min="0" placeholder={draft.costMode === "total" ? "500.00" : "20.00"} error={costError}
                value={cost} onChange={e => { setCostError(""); set(draft.costMode === "total" ? { costoTotal: e.target.value } : { costoUnitario: e.target.value }); }} />
              {!guided && <button type="button" onClick={() => setCostMode(draft.costMode === "total" ? "unitario" : "total")}
                className="mt-1.5 rounded text-xs font-medium text-[hsl(var(--primary))] hover:underline pointer-coarse:min-h-11">{draft.costMode === "total" ? "Usar costo por unidad" : "Usar costo total"}</button>}
            </div>
            {guided && summary}
          </div>
        </FieldGroup>
        <FieldGroup guided={guided} title="Datos del lote" hint="Si el producto no vence, deja la fecha vacía.">
          <div className={guided ? "grid items-end gap-x-8 gap-y-5 sm:grid-cols-2" : "contents"}>
            <Input label="Fecha de vencimiento" type="date" className="w-full" value={draft.fechaVencimiento} onChange={e => set({ fechaVencimiento: e.target.value })} />
            {!note && <Button type="button" variant="outline" className={guided ? "justify-self-start" : "justify-self-start sm:col-span-full"} onClick={() => { setNote(true); setTimeout(() => section.current?.querySelector<HTMLElement>('input[maxlength="255"]')?.focus(), 0); }}><Plus size={16} aria-hidden="true" />Agregar nota</Button>}
          </div>
          {note && <div className="sm:col-span-full"><Input label="Descripción" maxLength={255} placeholder="Notas del lote..." value={draft.descripcion} onChange={e => set({ descripcion: e.target.value })} /></div>}
        </FieldGroup>
        {!guided && preview && <div className="rounded-card bg-gray-50 px-4 py-2 sm:col-span-full">{summary}</div>}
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
    <p className="text-sm text-gray-600">Crea el producto y sigue con la factura.</p>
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

/** The invoice (header, its products, total, send) is home; adding a product is a screen of its own. */
export function IngressWizardDialog({ open = true, onClose, correction }: Props) {
  const qc = useQueryClient();
  const queued = useAuthStore(state => needsAuthorization(state.user, "INGRESO")) === true;
  const [initialLines] = useState(() => correctionLines(correction));
  const [lines, setLines] = useState(initialLines);
  const [form, setForm] = useState<{ key: number; editing: number | null; initial: LineDraft }>({ key: 0, editing: null, initial: emptyLine() });
  const [step, setStep] = useState<"invoice" | "line">("invoice");
  const productsTitle = useRef<HTMLHeadingElement>(null);
  const addAnother = useRef(false);
  // Quick by default; the step-by-step layout is there for whoever asks for help.
  const [guided, setGuided] = useState(false);
  const [line, setLine] = useState<LineState>({ dirty: false, ready: false });
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [proveedorId, setProveedorId] = useState(correction?.proveedorId ?? "");
  const [numeroFactura, setNumeroFactura] = useState(correction?.numeroFactura ?? "");
  const [fecha, setFecha] = useState(correction?.fechaDocumento ?? "");
  const [comentario, setComentario] = useState("");
  const suppliers = useQuery({queryKey: ["suppliers"], queryFn: () => api.get<Envelope<{id: string; nombre: string}[]>>("/suppliers")});

  const openForm = (initial: LineDraft = emptyLine(lines.at(-1)?.costMode), editing: number | null = null) => {
    setForm(current => ({ key: current.key + 1, editing, initial })); setStep("line");
  };
  const showInvoice = () => { setLine({ dirty: false, ready: false }); setStep("invoice"); setTimeout(() => productsTitle.current?.focus(), 0); };

  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => {
      setLines([]); setProveedorId(""); setNumeroFactura(""); setFecha(""); setComentario("");
      setLine({ dirty: false, ready: false }); setStep("invoice"); setGuided(false);
    }, 350);
    return () => clearTimeout(timer);
  }, [open]);

  const removeLine = (removed: InvoiceLine) => {
    setLines(lines.filter(item => item !== removed));
    productsTitle.current?.focus();
  };

  const unsaved = line.dirty || !!comentario || (correction ? lines !== initialLines : lines.length > 0)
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

  const saveLine = (saved: Omit<InvoiceLine, "key">) => {
    setLines(old => form.editing === null ? [...old, { ...saved, key: form.key }] : old.map(l => l.key === form.editing ? { ...saved, key: l.key } : l));
    if (addAnother.current) openForm(emptyLine(saved.costMode)); else showInvoice();
    addAnother.current = false;
  };
  const saveAndAddAnother = () => {
    const element = document.getElementById(LINE_FORM) as HTMLFormElement | null;
    if (!element?.reportValidity()) return;
    addAnother.current = true;
    element.requestSubmit();
    // A rejected cost keeps the form open: the next save must not inherit this choice.
    addAnother.current = false;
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
        <Description className="mt-1 text-sm text-gray-500">{step === "line" ? "Al guardar, el producto queda en la factura." : "Completa los datos de la factura y agrega sus productos."}</Description>
      </ModalHeader>
      <ModalBody className="space-y-6">
        {correction?.comentarioDevolucion && <p className="rounded-card bg-amber-50 p-3 text-sm text-amber-900 break-words">Comentario del administrador: {correction.comentarioDevolucion}</p>}
        {step === "line" ? <div key="line" className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">
          <LineForm key={form.key} initial={form.initial} editing={form.editing !== null} guided={guided} onGuidedChange={setGuided} onSave={saveLine} onStateChange={setLine} />
        </div> : <div key="invoice" className="space-y-6 animate-in fade-in-0 duration-200 motion-reduce:animate-none">
          <section aria-label="Datos de la factura">
            <fieldset disabled={mutation.isPending} className="grid min-w-0 gap-4 md:grid-cols-3">
              <div>
                <Select label="Proveedor" value={proveedorId} onChange={e => setProveedorId(e.target.value)}
                  placeholder="Sin proveedor" options={(suppliers.data?.data ?? []).map(p => ({value:p.id, label:p.nombre}))} />
                {suppliers.isError && <Button onClick={() => void suppliers.refetch()}>Reintentar proveedores</Button>}
              </div>
              <Input label="N° Factura" maxLength={60} value={numeroFactura} onChange={e => setNumeroFactura(e.target.value)} />
              <Input label="Fecha de ingreso" type="date" value={fecha} onChange={e => setFecha(e.target.value)} />
            </fieldset>
          </section>
          <section aria-label="Productos de la factura" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 ref={productsTitle} tabIndex={-1} className="outline-none text-base font-semibold text-gray-800">Productos de la factura{lines.length > 0 && ` (${lines.length})`}</h2>
              {lines.length > 0 && <Button disabled={mutation.isPending || lines.length >= MAX_LINES} onClick={() => openForm()}><Plus size={16} aria-hidden="true" />Agregar producto</Button>}
            </div>
            {lines.length >= MAX_LINES && <p className="text-sm text-gray-600">Una factura admite hasta {MAX_LINES} productos.</p>}
            {lines.length === 0 ? <div className="rounded-card border border-dashed border-gray-300">
              <EmptyState title="Esta factura aún no tiene productos" description="Agrega el primero y aparecerá aquí."
                action={<Button onClick={() => openForm()}><PackagePlus size={16} aria-hidden="true" />Agregar producto</Button>} />
            </div> : <DataTable rowKey={l => l.key} rows={lines} columns={[
              {id:"producto", priority:"primary", header:"Producto", cell:l => l.producto.nombre},
              {id:"unidades", priority:"secondary", header:"Unidades", cell:l => lineUnits(l)},
              {id:"presentacion", priority:"secondary", header:"Presentación", cell:l => `${l.cantidadCajas} × ${l.unidadesPorCaja} u./caja`},
              {id:"vencimiento", priority:"secondary", header:"Vencimiento", cell:l => l.fechaVencimiento ? formatDate(l.fechaVencimiento) : "Sin vencimiento"},
              {id:"unitario", header:"Costo unitario", cell:l => <span className="whitespace-nowrap">{currency(decimalDiv(lineTotal(l), String(lineUnits(l)), 4))}</span>},
              {id:"total", priority:"secondary", header:"Total", cell:l => <span className="whitespace-nowrap">{currency(lineTotal(l))}</span>},
              {id:"acciones", priority:"secondary", header:"Acciones", cell:l => <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={mutation.isPending} onClick={() => openForm(l, l.key)}>Editar</Button>
                <Button variant="outline" size="sm" className="text-[hsl(var(--error))]" disabled={mutation.isPending} onClick={() => removeLine(l)}>Quitar</Button>
              </div>},
            ]} />}
          </section>
          {correction && <Input label="Comentario de la corrección" maxLength={500} value={comentario} onChange={e => setComentario(e.target.value)} />}
        </div>}
      </ModalBody>
      <ModalFooter>
        <div className="mr-auto min-w-0 space-y-1 text-sm">
          {lines.length > 0 && <p role="status" className="font-semibold text-gray-800">{lines.length === 1 ? "1 producto" : `${lines.length} productos`} · Total factura: {currency(lines.reduce((sum,l) => decimalAdd(sum, lineTotal(l)), "0"))}</p>}
          {step === "invoice" && lines.length > 0 && queued && !correction && <p className="text-gray-600">Un administrador debe aprobar este ingreso antes de que sume al stock.</p>}
        </div>
        {step === "line" ? <>
          <Button variant="outline" onClick={showInvoice}>{line.dirty ? "Cancelar" : "Volver a la factura"}</Button>
          {line.ready && form.editing === null && lines.length < MAX_LINES - 1 && <Button variant="outline" onClick={saveAndAddAnother}>Guardar y agregar otro</Button>}
          {line.ready && <Button type="submit" form={LINE_FORM}>{form.editing === null ? "Agregar a la factura" : "Guardar cambios"}</Button>}
        </> : <>
          <Button variant="outline" disabled={mutation.isPending} onClick={requestClose}>Cancelar</Button>
          <Button variant="accent" disabled={!lines.length} loading={mutation.isPending} onClick={handleConfirm}>{correction ? "Enviar corrección" : queued ? "Enviar a autorización" : "Confirmar ingreso"}</Button>
        </>}
      </ModalFooter>
    </Modal>
    <ConfirmDialog open={open && confirmDiscard} onClose={() => setConfirmDiscard(false)} destructive
      title={correction ? "¿Descartar la corrección?" : "¿Descartar la factura?"}
      description={lines.length ? `Se perderán los cambios sin enviar${correction ? "" : `, incluidos ${lines.length === 1 ? "1 producto" : `${lines.length} productos`}`}.` : "Se perderán los datos que ya escribiste."}
      confirmLabel="Descartar" cancelLabel="Seguir editando" onConfirm={() => { setConfirmDiscard(false); onClose(); }} />
  </>;
}
