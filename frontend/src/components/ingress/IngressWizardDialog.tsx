import { gsap, motionAllowed, useGSAP } from "@/lib/motion";
import { SlidingIndicator } from "@/components/ui/SlidingIndicator";
import { Title, Description } from "@radix-ui/react-dialog";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { NumberField } from "@/components/ui/NumberField";
import { toast } from "@/components/ui/Toast";
import { api, ApiError } from "@/lib/api";
import { currency, compareDecimal, decimalDiv, decimalMul, decimalAdd } from "@/lib/formatters";
import { SearchSelect } from "@/components/ui/SearchSelect";

import { Select } from "@/components/ui/Select";
import { DataTable } from "@/components/ui/DataTable";
import { Skeleton } from "@/components/ui/Skeleton";
import type { SolicitudDetail } from "@/components/solicitudes/types";

// ── Schemas ───────────────────────────────────────────────────────────────────

const step2Schema = z.object({
  cantidadCajas: z.coerce.number({ required_error: "Requerido" }).int().positive("Debe ser > 0"),
  unidadesPorCaja: z.coerce.number({ required_error: "Requerido" }).int().min(1, "Mínimo 1"),
  fechaVencimiento: z.string().optional(),
  descripcion: z.string().optional(),
});

const step3Schema = z.object({
  costMode: z.enum(["total", "unitario"]),
  costoTotal: z.string().optional(),
  costoUnitario: z.string().optional(),
}).refine(
  (d) => validCost(d.costMode === "total" ? d.costoTotal : d.costoUnitario),
  { message: "Ingresa un costo válido mayor a 0", path: ["costMode"] },
);

function validCost(value: string | undefined): boolean {
  return !!value && /^\d+(?:\.\d+)?$/.test(value) && compareDecimal(value, "0") > 0;
}

type Step2Data = z.infer<typeof step2Schema>;
type Step3Data = z.infer<typeof step3Schema>;

// ── Wizard state ──────────────────────────────────────────────────────────────

type Product = { id: string; nombre: string; codigo: string; unidadBase: string; categoria?: { nombre: string }; stockActual?: number };
type Envelope<T> = { data: T };
interface WizardData {
  producto: { id: string; nombre: string; codigo: string; unidadBase: string } | null;
  step2: Step2Data | null;
  step3: Step3Data | null;
}

// ── Step indicator ────────────────────────────────────────────────────────────

function StepTransition({ step, children, focusInput = false }: { step: number; children: React.ReactNode; focusInput?: boolean }) {
  const scope = useRef<HTMLDivElement>(null);
  const previous = useRef(step);
  useGSAP(() => {
    const before = previous.current;
    previous.current = step;
    if (before === step) return;
    const body = scope.current?.querySelector<HTMLElement>("[data-modal-body]");
    const fine = window.matchMedia?.("(pointer: fine)").matches;
    const target = fine && focusInput
      ? body?.querySelector<HTMLElement>('input:not(:disabled):not([type="hidden"])')
      : body?.querySelector<HTMLElement>("h2");
    target?.focus({ preventScroll: true });
    if (body && motionAllowed()) gsap.fromTo(body, { x: step > before ? 24 : -24, opacity: 0 }, { x: 0, opacity: 1, duration: 0.28, clearProps: "all" });
  }, { scope, dependencies: [step, focusInput], revertOnUpdate: true });
  return <div ref={scope} className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>;
}

function StepDots({ current, total }: { current: number; total: number }) {
  const labels = ["Producto", "Lote", "Costos", "Confirmar"];

  return (
    <div className="flex w-full max-w-sm min-w-0 items-start justify-center">
      {Array.from({ length: total }, (_, i) => (
        <div key={i} className="flex flex-1 items-start last:flex-none">
          <div className="flex flex-col items-center gap-1">
            <span
              aria-current={i === current ? "step" : undefined}
              className={`grid h-3 w-3 place-items-center rounded-full border-2 transition-colors ${
                i <= current
                  ? "border-[hsl(var(--accent))] bg-[hsl(var(--accent))]"
                  : "border-gray-300 bg-white"
              }`}
            />
            <span className={`text-[10px] font-medium ${i === current ? "text-gray-900" : "text-gray-400"}`}>
              {labels[i] ?? `Paso ${i + 1}`}
            </span>
          </div>
          {i < total - 1 && (
            <span className="mt-1.5 h-px flex-1 bg-gray-300"><span className="block h-full origin-left bg-[hsl(var(--accent))] transition-transform duration-200" style={{ transform: `scaleX(${i < current ? 1 : 0})` }} /></span>
          )}
        </div>
      ))}
    </div>
  );
}

// ── Step 1: Product search ────────────────────────────────────────────────────

const productKey = (product: Product) => product.id;
const productLabel = (product: Product) => `${product.nombre} · ${product.codigo}`;
async function fetchProducts(search: string, page: number) {
  const result = await api.get<{ data: Product[]; meta: { total: number } }>(`/products?status=active&search=${encodeURIComponent(search)}&page=${page}&perPage=20`);
  return { items: result.data, total: result.meta.total };
}

function Step1({ producto, onSelect, onInvoice, onClose, notice }: {
  producto: Product | null;
  onSelect: (p: Product) => void; onInvoice?: () => void; onClose: () => void; notice?: React.ReactNode;
}) {
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<Product | null>(producto);
  return <StepTransition step={creating ? 1 : 0}>{creating ? <InlineProduct onSelect={onSelect} onCancel={() => setCreating(false)} notice={notice} /> : <>
    <ModalBody className="space-y-4">
      {notice}
      <h2 tabIndex={-1} className="outline-none text-base font-semibold text-gray-800">Buscar producto</h2>
      <p className="text-xs text-gray-500">Selecciona el producto al que deseas agregar un lote</p>
      <SearchSelect
        required label="Producto" placeholder="Nombre o código del producto..." fetchPage={fetchProducts}
        getKey={productKey} getLabel={productLabel} value={selected} onChange={setSelected}
        emptyContent={<div className="space-y-2"><p>¿No encuentras el producto?</p><Button type="button" variant="outline" onClick={() => setCreating(true)}>Crear nuevo producto</Button></div>}
        renderOption={p => <><p>{p.nombre}</p><p className="text-xs text-gray-500">{p.codigo} · {p.categoria?.nombre ?? "Sin categoría"} · Stock: {p.stockActual ?? "—"}</p></>} />
    </ModalBody>
    <ModalFooter>
      <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
      {onInvoice && <Button type="button" variant="ghost" onClick={onInvoice}>Volver a la factura</Button>}
        <Button type="button" disabled={!selected} onClick={() => { if (selected) onSelect(selected); }}>Continuar</Button>
    </ModalFooter>
  </>}</StepTransition>;
}

// ── Step 2: Lot details ───────────────────────────────────────────────────────

function Step2({
  producto,
  saved,
  onNext,
  onBack,
  onInvoice,
  notice,
}: {
  producto: NonNullable<WizardData["producto"]>;
  saved: Step2Data | null;
  onNext: (data: Step2Data) => void;
  onBack: (data: Step2Data) => void;
  onInvoice?: () => void;
  notice?: React.ReactNode;
}) {
  const {
    register,
    control,
    handleSubmit,
    getValues,
    formState: { errors },
  } = useForm<Step2Data>({ resolver: zodResolver(step2Schema), defaultValues: saved ?? { unidadesPorCaja: 1 } });

  return (
    <form onSubmit={handleSubmit(onNext)} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <ModalBody className="space-y-5">
      {notice}
      <div>
        <h2 tabIndex={-1} className="outline-none text-base font-semibold text-gray-800">Detalles del lote</h2>
        <p className="text-xs text-gray-400 mt-0.5">
          Ingresando a: <span className="font-medium text-gray-600">{producto.nombre}</span>
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Controller name="cantidadCajas" control={control} render={({ field }) => <NumberField
          label={`Cantidad (${producto.unidadBase === "caja" ? "cajas" : "cajas / unidades"})`}
          required min={1} placeholder="10" error={errors.cantidadCajas?.message}
          name={field.name} ref={field.ref} onBlur={field.onBlur} value={field.value ?? null} onValueChange={field.onChange}
        />} />
        <Controller name="unidadesPorCaja" control={control} render={({ field }) => <NumberField
          label={`Unidades por ${producto.unidadBase === "caja" ? "caja" : "presentación"}`}
          required min={1} placeholder="25" error={errors.unidadesPorCaja?.message} hint="Ej: 1 si se ingresa por unidad"
          name={field.name} ref={field.ref} onBlur={field.onBlur} value={field.value ?? null} onValueChange={field.onChange}
        />} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Input
          label="Fecha de vencimiento"
          type="date"
          error={errors.fechaVencimiento?.message}
          {...register("fechaVencimiento")}
        />
        <Input
          label="Descripción"
          maxLength={255}
          placeholder="Notas del lote..."
          {...register("descripcion")}
        />
      </div>

      </ModalBody>
      <ModalFooter>
        {onInvoice && <Button type="button" variant="ghost" onClick={onInvoice}>Volver a la factura</Button>}
        <Button type="button" variant="ghost" onClick={() => onBack(getValues())}>Atrás</Button>
        <Button type="submit" variant="primary">Continuar</Button>
      </ModalFooter>
    </form>
  );
}

// ── Step 3: Cost entry ────────────────────────────────────────────────────────

function Step3({
  step2,
  saved,
  onNext,
  onBack,
  onInvoice,
  notice,
}: {
  step2: Step2Data;
  saved: Step3Data | null;
  onNext: (data: Step3Data) => void;
  onBack: (data: Step3Data) => void;
  onInvoice?: () => void;
  notice?: React.ReactNode;
}) {
  const totalUnidades = step2.cantidadCajas * step2.unidadesPorCaja;

  const {
    register,
    handleSubmit,
    watch,
    getValues,
    setValue,
    formState: { errors },
  } = useForm<Step3Data>({
    resolver: zodResolver(step3Schema),
    defaultValues: saved ?? { costMode: "total" },
  });

  const costMode = watch("costMode");
  const costoTotal = watch("costoTotal") ?? "";
  const costoUnitario = watch("costoUnitario") ?? "";

  const selectedCost = costMode === "total" ? costoTotal : costoUnitario;
  const safeCost = validCost(selectedCost) ? selectedCost : "0";
  const preview = costMode === "total"
    ? { unitario: decimalDiv(safeCost, String(totalUnidades), 4), total: safeCost }
    : { unitario: safeCost, total: decimalMul(safeCost, totalUnidades) };

  return (
    <form onSubmit={handleSubmit(onNext)} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <ModalBody className="space-y-5">
      {notice}
      <div>
        <h2 tabIndex={-1} className="outline-none text-base font-semibold text-gray-800">Costos del lote</h2>
        <p className="text-xs text-gray-400 mt-0.5">
          {totalUnidades} unidades totales ({step2.cantidadCajas} × {step2.unidadesPorCaja})
        </p>
      </div>

      {/* Toggle */}
      <div className="relative flex gap-1 p-1 bg-gray-100 rounded-btn w-fit">
        {(["total", "unitario"] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={costMode === mode}
            onClick={() => setValue("costMode", mode)}
            className={`relative z-10 pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-1.5 text-xs font-medium rounded-[calc(var(--radius-btn)-2px)] transition-colors ${
              costMode === mode
                ? "text-gray-800"
                : "text-gray-500 hover:text-gray-700"
            }`}
          >
            {mode === "total" ? "Costo total" : "Costo unitario"}
          </button>
        ))}
        <SlidingIndicator value={costMode} selector='[aria-pressed="true"]' className="rounded-[calc(var(--radius-btn)-2px)] bg-white shadow-sm" />
      </div>

      {costMode === "total" ? (
        <Input key="total"
          label="Costo total del lote (Q)"
          required type="number" inputMode="decimal"
          step="any"
          min="0"
          placeholder="500.00"
          error={errors.costoTotal?.message ?? errors.costMode?.message}
          {...register("costoTotal")}
        />
      ) : (
        <Input key="unitario"
          label="Costo por unidad (Q)"
          required type="number" inputMode="decimal"
          step="any"
          min="0"
          placeholder="20.00"
          error={errors.costoUnitario?.message ?? errors.costMode?.message}
          {...register("costoUnitario")}
        />
      )}

      {/* Live preview */}
      {(compareDecimal(preview.total, "0") > 0 || compareDecimal(preview.unitario, "0") > 0) && (
        <div className="animate-in fade-in-0 duration-200 motion-reduce:animate-none bg-[hsl(var(--primary)/0.04)] border border-[hsl(var(--primary)/0.12)] rounded-btn p-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <p className="text-[11px] uppercase text-gray-400 font-semibold tracking-wide">Costo unitario</p>
            <p className="text-xl font-bold text-[hsl(var(--primary))] mt-1">
              {currency(preview.unitario)}
            </p>
          </div>
          <div>
            <p className="text-[11px] uppercase text-gray-400 font-semibold tracking-wide">Costo total</p>
            <p className="text-xl font-bold text-[hsl(var(--primary))] mt-1">
              {currency(preview.total)}
            </p>
          </div>
        </div>
      )}

      </ModalBody>
      <ModalFooter>
        {onInvoice && <Button type="button" variant="ghost" onClick={onInvoice}>Volver a la factura</Button>}
        <Button type="button" variant="ghost" onClick={() => onBack(getValues())}>Atrás</Button>
        <Button type="submit" variant="primary">Revisar</Button>
      </ModalFooter>
    </form>
  );
}

type CompleteLine = { producto: NonNullable<WizardData["producto"]>; step2: Step2Data; step3: Step3Data };
function lineTotal(line: CompleteLine) {
  return line.step3.costMode === "total" ? line.step3.costoTotal ?? "0"
    : decimalMul(line.step3.costoUnitario ?? "0", line.step2.cantidadCajas * line.step2.unidadesPorCaja);
}

function InlineProduct({ onSelect, onCancel, notice }: { onSelect: (p: Product) => void; onCancel: () => void; notice?: React.ReactNode }) {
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
  return <>
    <ModalBody>
    {notice}
    <form id="inline-product" className="space-y-3 border rounded-card p-4" onSubmit={(e) => {
    e.preventDefault();
    if (mutation.isPending || isLoading || isError) return;
    const form = new FormData(e.currentTarget);
    mutation.mutate({codigo: form.get("codigo"), nombre: form.get("nombre"),
      idCategoria: form.get("idCategoria"), unidadBase: form.get("unidadBase"),
      stockMinimo: Number(form.get("stockMinimo"))});
  }}>
    <h2 tabIndex={-1} className="outline-none">Crear producto</h2>
    <Input label="Código" name="codigo" required maxLength={60} />
    <Input label="Nombre" name="nombre" required maxLength={200} />
    {isLoading ? <Skeleton className="h-10" /> : <Select label="Categoría" name="idCategoria" required placeholder="Seleccionar categoría"
      options={(data?.data ?? []).map(c => ({value:c.id, label:c.nombre}))} />}
    {isError && <Button type="button" onClick={() => void refetch()}>Reintentar categorías</Button>}
    <Input label="Unidad base" name="unidadBase" defaultValue="unidad" required />
    <NumberField label="Stock mínimo" name="stockMinimo" min={0} value={stockMinimo} onValueChange={setStockMinimo} required />
    {error && <p role="alert">{error}</p>}
    {mutation.isPending && <p role="status">Creando producto…</p>}
    </form>
    </ModalBody>
    <ModalFooter>
      <Button type="button" variant="ghost" disabled={mutation.isPending} onClick={onCancel}>Cancelar</Button>
      <Button type="submit" form="inline-product" loading={mutation.isPending} disabled={isLoading || isError}>Crear y seleccionar</Button>
    </ModalFooter>
  </>;
}

// ── Main component ────────────────────────────────────────────────────────────

interface Props {
  open?: boolean;
  onClose: () => void;
  correction?: SolicitudDetail;
}

export function IngressWizardDialog({ open = true, onClose, correction }: Props) {
  const qc = useQueryClient();
  const [step, setStep] = useState(correction ? 3 : 0);
  const [lines, setLines] = useState<CompleteLine[]>(() => correction?.versiones.find(v => v.numero === correction.versionActual)?.lineas.map(l => ({
    producto: { id: l.productoId, nombre: l.productoNombre ?? l.productoId, codigo: "", unidadBase: "unidad" },
    step2: { cantidadCajas: l.cantidadPresentacion ?? 1, unidadesPorCaja: l.unidadesPorCaja ?? l.cantidad,
      fechaVencimiento: l.fechaVencimiento ?? "", descripcion: l.descripcion ?? "" },
    step3: l.costoTotal !== null ? { costMode: "total", costoTotal: l.costoTotal } : { costMode: "unitario", costoUnitario: l.costoUnitario ?? "" },
  })) ?? []);
  const [editing, setEditing] = useState<number | null>(null);
  const [proveedorId, setProveedorId] = useState(correction?.proveedorId ?? "");
  const [numeroFactura, setNumeroFactura] = useState(correction?.numeroFactura ?? "");
  const [fecha, setFecha] = useState(correction?.fechaDocumento ?? "");
  const [comentario, setComentario] = useState("");
  const suppliers = useQuery({queryKey: ["suppliers"], queryFn: () => api.get<Envelope<{id: string; nombre: string}[]>>("/suppliers")});
  const [wizard, setWizard] = useState<WizardData>({ producto: null, step2: null, step3: null });

  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => {
      setStep(0);
      setLines([]); setEditing(null); setProveedorId(""); setNumeroFactura(""); setFecha("");
      setWizard({ producto: null, step2: null, step3: null });
    }, 350);
    return () => clearTimeout(timer);
  }, [open]);

  const handleClose = () => { onClose(); };
  const correctionNotice = correction?.comentarioDevolucion && <p className="rounded-card bg-amber-50 p-3 text-sm text-amber-900 break-words">Comentario del administrador: {correction.comentarioDevolucion}</p>;
  const returnToInvoice = lines.length ? () => {
    setEditing(null); setWizard({producto:null, step2:null, step3:null}); setStep(3);
  } : undefined;

  const mutation = useMutation({
    mutationFn: (payload: object) => api.post<Envelope<{requiresAuthorization?: boolean}>>(correction ? `/solicitudes/${correction.id}/versiones` : "/stock-ingress/batch", payload),
    onSuccess: (res) => {
      if (correction) toast.success("Corrección enviada para autorización");
      else if (res?.data?.requiresAuthorization) {
        toast.info("Ingreso enviado para autorización del administrador");
      } else {
        toast.success("Ingreso registrado exitosamente");
      }
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["reports"] });
      qc.invalidateQueries({ queryKey: ["alerts"] });
      for (const key of ["solicitudes", "solicitud", "request-detail", "my-dashboard"]) void qc.invalidateQueries({queryKey: [key]});
      handleClose();
    },
    onError: (e) => {
      if (e instanceof ApiError) toast.error(e.problem.detail);
      else toast.error("Error al registrar el ingreso");
    },
  });

  const handleConfirm = () => {
    if (!lines.length) return;
    mutation.mutate({
      ...(correction ? { comentario: comentario.trim() || null } : {}),
      header: { proveedorId: proveedorId || null, numeroFactura: numeroFactura || null, fecha: fecha || null },
      lineas: lines.map(({producto, step2, step3}) => ({
        productoId: producto.id, cantidadCajas: step2.cantidadCajas, unidadesPorCaja: step2.unidadesPorCaja,
        fechaVencimiento: step2.fechaVencimiento || null, descripcion: step2.descripcion || null,
        ...(step3.costMode === "total" ? {costoTotal: step3.costoTotal} : {costoUnitario: step3.costoUnitario}),
      })),
    });
  };

  return (
    <Modal open={open} onClose={handleClose}>
      <ModalHeader>
        <div className="flex flex-wrap gap-4 items-center justify-between pr-8">
          <Title className="text-sm font-semibold text-gray-500 uppercase tracking-wide">
            {correction ? "Corregir solicitud de ingreso" : "Nuevo ingreso de productos"}
          </Title>
          <StepDots current={step} total={4} />
          <Description className="sr-only">Agrega líneas y confirma una factura de ingreso.</Description>
        </div>
      </ModalHeader>

        <StepTransition step={step} focusInput={step === 1 || step === 2}>
        {step === 0 && (
          <Step1 producto={wizard.producto} notice={correctionNotice} onClose={handleClose} onInvoice={returnToInvoice}
            onSelect={(p) => {
              setWizard((w) => ({ ...w, producto: p }));
              setStep(1);
            }}
          />
        )}
        {step === 1 && wizard.producto && (
          <Step2 notice={correctionNotice} onInvoice={returnToInvoice}
            producto={wizard.producto}
            saved={wizard.step2}
            onNext={(data) => { setWizard((w) => ({ ...w, step2: data })); setStep(2); }}
            onBack={(data) => { setWizard((w) => ({ ...w, step2: data })); setStep(0); }}
          />
        )}
        {step === 2 && wizard.step2 && (
          <Step3 notice={correctionNotice} onInvoice={returnToInvoice}
            step2={wizard.step2}
            saved={wizard.step3}
            onNext={(data) => {
              if (!wizard.producto || !wizard.step2) return;
              const line = {producto: wizard.producto, step2: wizard.step2, step3: data};
              setLines(old => editing === null ? [...old, line] : old.map((l, i) => i === editing ? line : l));
              setEditing(null); setWizard({producto: null, step2: null, step3: null}); setStep(3);
            }}
            onBack={(data) => { setWizard((w) => ({ ...w, step3: data })); setStep(1); }}
          />
        )}
        {step === 3 && <>
          <ModalBody className="space-y-4">
          {correctionNotice}
          <div>
            <h2 tabIndex={-1} className="outline-none text-base font-semibold text-gray-800">Revisar factura · {lines.length} líneas</h2>
            <p className="text-xs text-gray-400 mt-0.5">Proveedor, factura y líneas del ingreso</p>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <div>
              <Select label="Proveedor" value={proveedorId} onChange={e => setProveedorId(e.target.value)}
                placeholder="Sin proveedor" options={(suppliers.data?.data ?? []).map(p => ({value:p.id, label:p.nombre}))} />
              {suppliers.isError && <Button onClick={() => void suppliers.refetch()}>Reintentar proveedores</Button>}
            </div>
            <Input label="N° Factura" maxLength={60} value={numeroFactura} onChange={e => setNumeroFactura(e.target.value)} />
            <Input label="Fecha de ingreso" type="date" value={fecha} onChange={e => setFecha(e.target.value)} />
          </div>
          <DataTable rowKey={l => lines.indexOf(l)} rows={lines} columns={[
            {id:"producto", priority:"primary", header:"Producto", cell:l => l.producto.nombre},
            {id:"unidades", priority:"secondary", header:"Unidades", cell:l => l.step2.cantidadCajas * l.step2.unidadesPorCaja},
            {id:"presentacion", priority:"secondary", header:"Presentación", cell:l => `${l.step2.cantidadCajas} × ${l.step2.unidadesPorCaja} u./caja`},
            {id:"vencimiento", priority:"secondary", header:"Vencimiento", cell:l => l.step2.fechaVencimiento || "Sin vencimiento"},
            {id:"unitario", header:"Costo unitario", cell:l => currency(decimalDiv(lineTotal(l), String(l.step2.cantidadCajas * l.step2.unidadesPorCaja), 4))},
            {id:"total", priority:"secondary", header:"Total", cell:l => currency(lineTotal(l))},
            {id:"acciones", priority:"secondary", header:"Acciones", cell:l => <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" disabled={mutation.isPending} onClick={() => {setEditing(lines.indexOf(l)); setWizard(l); setStep(0);}}>Editar</Button>
              <Button variant="outline" size="sm" className="text-[hsl(var(--error))]" disabled={mutation.isPending} onClick={() => setLines(old => old.filter(item => item !== l))}>Quitar</Button>
            </div>},
          ]} />
          <p className="text-right text-sm font-semibold">Total factura: {currency(lines.reduce((sum,l) => decimalAdd(sum, lineTotal(l)), "0"))}</p>
          {correction && <Input label="Comentario de la corrección" maxLength={500} value={comentario} onChange={e => setComentario(e.target.value)} />}
          </ModalBody>
          <ModalFooter>
            <Button variant="ghost" disabled={lines.length >= 100 || mutation.isPending} onClick={() => {setWizard({producto:null, step2:null, step3:null}); setStep(0);}}>Agregar línea</Button>
            <Button variant="accent" disabled={!lines.length} loading={mutation.isPending} onClick={handleConfirm}>{correction ? "Enviar corrección" : "Confirmar ingreso"}</Button>
          </ModalFooter>
        </>}
        </StepTransition>
    </Modal>
  );
}
