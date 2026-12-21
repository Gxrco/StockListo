import { SlidingIndicator } from "@/components/ui/SlidingIndicator";
import { useDialogPresence } from "@/lib/useDialogPresence";
import { Input } from "@/components/ui/Input";
import { NumberField } from "@/components/ui/NumberField";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Textarea } from "@/components/ui/Textarea";
import { Button } from "@/components/ui/Button";
import { LotPanel } from "@/components/inventory/LotPanel";
import { useAuthStore } from "@/stores/authStore";
import { Select } from "@/components/ui/Select";
import { DataTable, type DataTableSort } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Search, Plus, Pencil, PackageMinus, PackagePlus, ArrowDownToLine } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "@/lib/api";
import { currency } from "@/lib/formatters";
import { toast } from "@/components/ui/Toast";
import { Modal, ModalHeader, ModalBody, ModalFooter, ModalTitle, ModalDescription } from "@/components/ui/Modal";
import { IngressWizardDialog } from "@/components/ingress/IngressWizardDialog";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { useUrlFilters } from "@/lib/useUrlFilters";
import { unidadOptions } from "@/lib/units";
const STATUS_OPTIONS = [
    { value: "", label: "Todos" },
    { value: "active", label: "Activos" },
    { value: "inactive", label: "Inactivos" },
    { value: "low", label: "Bajo stock" },
    { value: "out", label: "Sin stock" },
];
const productSchema = z.object({
    codigo: z.string().min(1, "Requerido").max(60),
    nombre: z.string().min(1, "Requerido").max(200),
    idCategoria: z.string().uuid("Selecciona una categoría"),
    unidadBase: z.string().min(1),
    stockMinimo: z.number().int().min(0),
    descripcion: z.string().optional(),
});
type ProductForm = z.infer<typeof productSchema>;
function StatusChip({ stock, minimo }: {
    stock: number;
    minimo: number;
}) {
    if (stock === 0)
        return <span className="bg-red-100 text-red-800 text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap">Sin stock</span>;
    if (stock <= minimo)
        return <span className="bg-yellow-100 text-yellow-800 text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap">Bajo stock</span>;
    return <span className="bg-green-100 text-green-800 text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap">Normal</span>;
}
export default function Inventario() {
    const rol = useAuthStore(state => state.user?.rol);
    const canWrite = rol === "ADMIN" || rol === "OPERATOR";
    const navigate = useNavigate();
    const qc = useQueryClient();
    const [lotProduct, setLotProduct] = useState<{ id: string; nombre: string } | null>(null);
    const { get, page, update } = useUrlFilters();
    const search = get("q"), status = get("estado"), lotsFor = get("lotes");
    const [q, setQ] = useState(search);
    const debouncedQ = useDebouncedValue(q.trim(), 300);
    // The last search this page wrote; any other value in the URL came from a link or "back".
    const written = useRef(search);
    useEffect(() => {
        if (search === written.current) return;
        written.current = search;
        setQ(search);
    }, [search]);
    useEffect(() => {
        if (debouncedQ === written.current) return;
        written.current = debouncedQ;
        update({ q: debouncedQ, pagina: null });
    }, [debouncedQ, update]);
    const [sort, setSort] = useState<DataTableSort | null>(null);
    const [showIngress, setShowIngress] = useState(false);
    const [showCreate, setShowCreate] = useState(false);
    const [editing, setEditing] = useState<any | null>(null);
    const lotPresence = useDialogPresence(lotProduct);
    const editPresence = useDialogPresence(editing);
    const { data, isLoading, isPlaceholderData, error, refetch } = useQuery({
        queryKey: ["products", search, status, page, sort],
        queryFn: () => {
            const params = new URLSearchParams({
                q: search,
                page: String(page),
                perPage: "50",
            });
            if (status)
                params.set("status", status);
            if (sort) {
                params.set("sort", sort.id);
                params.set("order", sort.descending ? "desc" : "asc");
            }
            return api.get<any>(`/products?${params.toString()}`);
        },
        placeholderData: keepPreviousData,
        staleTime: 15000,
    });
    const { data: catData } = useQuery({
        queryKey: ["categories"],
        queryFn: () => api.get<any>("/categories"),
    });
    const products: any[] = data?.data ?? [];
    // "?lotes=<id>" (expiry alerts) opens that product's lots once it is listed.
    const linkedProduct = lotsFor && !isPlaceholderData ? products.find(p => p.id === lotsFor) : undefined;
    useEffect(() => {
        if (!linkedProduct) return;
        setLotProduct(linkedProduct);
        update({ lotes: null });
    }, [linkedProduct, update]);
    const categories: any[] = catData?.data ?? [];
    const meta = data?.meta;
    const createForm = useForm<ProductForm>({
        resolver: zodResolver(productSchema),
        defaultValues: { unidadBase: "unidad", stockMinimo: 0 },
    });
    const editForm = useForm<ProductForm>({
        resolver: zodResolver(productSchema),
        defaultValues: { unidadBase: "unidad", stockMinimo: 0 },
    });
    const createMut = useMutation({
        mutationFn: (d: ProductForm) => api.post("/products", d),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ["products"] });
            toast.success("Producto creado");
            setShowCreate(false);
            createForm.reset();
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.problem.detail : "No se pudo crear el producto"),
    });
    const editMut = useMutation({
        mutationFn: ({ id, data }: {
            id: string;
            data: Partial<ProductForm>;
        }) => api.patch(`/products/${id}`, data),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ["products"] });
            toast.success("Producto actualizado");
            setEditing(null);
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.problem.detail : "No se pudo actualizar"),
    });
    const deactivateMut = useMutation({
        mutationFn: (id: string) => api.delete(`/products/${id}`),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ["products"] });
            toast.success("Producto desactivado");
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.problem.detail : "No se pudo desactivar"),
    });
    const reactivateMut = useMutation({
        mutationFn: (id: string) => api.patch(`/products/${id}`, { activo: true }),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ["products"] });
            toast.success("Producto reactivado");
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.problem.detail : "No se pudo reactivar"),
    });
    // Let the menu release its focus trap before opening a dialog.
    function openEdit(p: any) {
        setEditing(p);
        editForm.reset({
            codigo: p.codigo,
            nombre: p.nombre,
            idCategoria: p.idCategoria ?? p.categoria?.id ?? "",
            unidadBase: p.unidadBase ?? "unidad",
            stockMinimo: p.stockMinimo ?? 0,
            descripcion: p.descripcion ?? "",
        });
    }
    return (<div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-gray-800">Inventario</h1>
        <div className="flex gap-2">
          {canWrite && <><button onClick={() => setShowCreate(true)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 flex items-center gap-2 bg-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.9)] text-white text-sm font-medium px-4 py-2 rounded-btn transition-colors">
            <Plus size={15}/>
            Nuevo producto
          </button>
          <button onClick={() => setShowIngress(true)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 flex items-center gap-2 bg-[hsl(var(--accent))] hover:bg-[hsl(var(--accent)/0.9)] text-[hsl(var(--accent-foreground))] text-sm font-medium px-4 py-2 rounded-btn transition-colors">
            <ArrowDownToLine size={15}/>
            Ingreso
          </button></>}
        </div>
      </div>

      <IngressWizardDialog open={showIngress} onClose={() => setShowIngress(false)}/>

      {lotPresence.item && <LotPanel key={lotPresence.key} open={lotPresence.open} product={lotPresence.item} onClose={() => setLotProduct(null)} />}

      {/* Filters */}
      <div className="bg-white rounded-card p-4 shadow-sm border border-gray-100 flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[min(100%,16rem)]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"/>
          <input aria-label="Buscar producto" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o código..." className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full h-9 pl-8 pr-3 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]"/>
        </div>
        <div role="group" aria-label="Filtrar por estado" className="relative flex flex-wrap gap-1 self-center rounded-btn bg-gray-100">
          {STATUS_OPTIONS.map((opt) => (<button key={opt.value} onClick={() => update({ estado: opt.value, pagina: null })} aria-pressed={status === opt.value} className={`relative z-10 pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-3 py-1.5 text-xs font-medium rounded-btn transition-colors ${status === opt.value
                ? "text-white"
                : "text-gray-600 hover:bg-gray-200"}`}>
              {opt.label}
            </button>))}
          <SlidingIndicator value={status} selector='[aria-pressed="true"]' className="rounded-btn bg-[hsl(var(--primary))]" />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
        <DataTable sort={sort} onSortChange={next => { setSort(next); update({ pagina: null }); }} refreshing={isPlaceholderData} rows={products} rowKey={p => p.id} loading={isLoading} error={error} onRetry={() => void refetch()} empty={<EmptyState title="Sin productos" action={canWrite ? <Button variant="primary" size="sm" onClick={() => setShowCreate(true)}>Crear el primero</Button> : undefined}/>} pagination={meta ? { mode: "server", page, pageSize: 50, total: meta.total, onPageChange: next => update({ pagina: next > 1 ? String(next) : null }) } : undefined} columns={[{ id: "codigo", sortable: true, header: "Código", priority: "primary", cell: (p) => <>{p.codigo}</> }, { id: "nombre", sortable: true, header: "Nombre", priority: "primary", cell: (p) => <>{p.nombre}</> }, { id: "c2", header: "Categoría", priority: "detail", cell: (p) => <>{p.categoria?.nombre ?? "—"}</> }, { id: "c3", header: "Unidad", priority: "detail", cell: (p) => <>{p.unidadBase}</> }, { id: "stock", sortable: true, header: "Stock", priority: "secondary", cell: (p) => <>{p.stockActual}</> }, { id: "costo", sortable: true, header: "Costo prom.", priority: "detail", cell: (p) => <>{currency(p.costoPromedioPonderado ?? "0")}</> }, { id: "c6", header: "Estado", priority: "secondary", cell: (p) => <>{!p.activo ? <span className="whitespace-nowrap rounded-full bg-gray-100 px-2 py-1 text-gray-500">Inactivo</span> : <StatusChip stock={p.stockActual} minimo={p.stockMinimo}/>}</> }, { id: "c7", header: "", priority: "secondary", cell: (p) => <ActionMenu label={`Acciones de ${p.nombre}`} items={[
                    { label: "Ver lotes", onSelect: () => setLotProduct(p) },
                    { label: "Kardex", onSelect: () => navigate(`/kardex/${p.id}`) },
                    ...(canWrite ? [{ label: "Editar", icon: <Pencil size={13}/>, onSelect: () => openEdit(p) }] : []),
                    ...(rol === "ADMIN" && p.stockActual === 0 && p.activo ? [{ label: "Desactivar", icon: <PackageMinus size={13}/>, destructive: true, disabled: deactivateMut.isPending, onSelect: () => deactivateMut.mutate(p.id) }] : []),
                    ...(rol === "ADMIN" && !p.activo ? [{ label: "Reactivar", icon: <PackagePlus size={13}/>, disabled: reactivateMut.isPending, onSelect: () => reactivateMut.mutate(p.id) }] : []),
                  ]} /> }]}/>
      </div>

      {/* Create modal */}
      <Modal open={showCreate} onClose={() => { setShowCreate(false); createForm.reset(); }} onSubmit={createForm.handleSubmit((d) => createMut.mutate(d))}>
        <ModalHeader>
          <ModalTitle>Nuevo producto</ModalTitle>
          <ModalDescription>Define las características del producto</ModalDescription>
        </ModalHeader>
        <ModalBody>
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input required label="Código" error={createForm.formState.errors.codigo?.message} {...createForm.register("codigo")} placeholder="ej. PROD-001" />
                <Select required label="Unidad base" error={createForm.formState.errors.unidadBase?.message} {...createForm.register("unidadBase")} options={unidadOptions}/>
              </div>
              <Input required label="Nombre del producto" error={createForm.formState.errors.nombre?.message} {...createForm.register("nombre")} placeholder="ej. Agua pura 500ml" />
              <Select required label="Categoría" error={createForm.formState.errors.idCategoria?.message} {...createForm.register("idCategoria")} placeholder="Selecciona una categoría" options={categories.map(c => ({ value: c.id, label: c.nombre }))}/>
              <Controller name="stockMinimo" control={createForm.control} render={({ field }) => <NumberField required label="Stock mínimo (alerta)" hint="Con 0 no se generan alertas de stock." min={0} error={createForm.formState.errors.stockMinimo?.message} name={field.name} ref={field.ref} onBlur={field.onBlur} value={field.value} onValueChange={field.onChange} />} />
              <Textarea label="Descripción" {...createForm.register("descripcion")} rows={2} placeholder="Notas adicionales..." />
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="outline" type="button" onClick={() => { setShowCreate(false); createForm.reset(); }}>
              Cancelar
            </Button>
            <Button variant="primary" loading={createMut.isPending} type="submit" disabled={createMut.isPending}>
              {createMut.isPending ? "Creando..." : "Crear producto"}
            </Button>
          </ModalFooter>

      </Modal>

      {/* Edit modal */}
      <Modal open={!!editing} onClose={() => setEditing(null)} onSubmit={editForm.handleSubmit((d) => { if (editing) editMut.mutate({ id: editing.id, data: d }); })}>
        <ModalHeader>
          <ModalTitle>Editar: {editPresence.item?.nombre ?? ""}</ModalTitle>
          <ModalDescription className="font-mono">{editPresence.item?.codigo}</ModalDescription>
        </ModalHeader>
        <ModalBody>
            <div className="space-y-4">
              <Input required label="Nombre" error={editForm.formState.errors.nombre?.message} {...editForm.register("nombre")} />
              <Select required label="Categoría" error={editForm.formState.errors.idCategoria?.message} {...editForm.register("idCategoria")} placeholder="Selecciona una categoría" options={categories.map(c => ({ value: c.id, label: c.nombre }))}/>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select required label="Unidad base" error={editForm.formState.errors.unidadBase?.message} {...editForm.register("unidadBase")} options={unidadOptions}/>
                <Controller name="stockMinimo" control={editForm.control} render={({ field }) => <NumberField required label="Stock mínimo" hint="Con 0 no se generan alertas de stock." min={0} error={editForm.formState.errors.stockMinimo?.message} name={field.name} ref={field.ref} onBlur={field.onBlur} value={field.value} onValueChange={field.onChange} />} />
              </div>
              <Textarea label="Descripción" {...editForm.register("descripcion")} rows={2} />
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="outline" type="button" onClick={() => setEditing(null)}>
              Cancelar
            </Button>
            <Button variant="primary" loading={editMut.isPending} type="submit" disabled={editMut.isPending}>
              {editMut.isPending ? "Guardando..." : "Guardar cambios"}
            </Button>
          </ModalFooter>

      </Modal>
    </div>);
}
