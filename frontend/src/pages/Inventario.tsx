import * as Dialog from "@radix-ui/react-dialog";
import { LotPanel } from "@/components/inventory/LotPanel";
import { useAuthStore } from "@/stores/authStore";
import { Select } from "@/components/ui/Select";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Search, Plus, Pencil, PackageMinus, ArrowDownToLine } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "@/lib/api";
import { currency } from "@/lib/formatters";
import { toast } from "@/components/ui/Toast";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import { IngressWizardDialog } from "@/components/ingress/IngressWizardDialog";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
const STATUS_OPTIONS = [
    { value: "", label: "Todos" },
    { value: "active", label: "Activos" },
    { value: "low", label: "Bajo stock" },
    { value: "out", label: "Sin stock" },
];
const UNIDADES = ["unidad", "caja", "bolsa", "paquete", "litro", "kg", "par"];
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
        return <span className="bg-red-100 text-red-800 text-[11px] font-semibold px-2 py-0.5 rounded-full">Sin stock</span>;
    if (stock <= minimo)
        return <span className="bg-yellow-100 text-yellow-800 text-[11px] font-semibold px-2 py-0.5 rounded-full">Bajo stock</span>;
    return <span className="bg-green-100 text-green-800 text-[11px] font-semibold px-2 py-0.5 rounded-full">Normal</span>;
}
function FieldRow({ label, error, children }: {
    label: string;
    error?: string;
    children: React.ReactNode;
}) {
    return (<div>
      <label className="block text-xs font-medium text-gray-700 mb-1">{label}</label>
      {children}
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>);
}
export default function Inventario() {
    const rol = useAuthStore(state => state.user?.rol);
    const canWrite = rol === "ADMIN" || rol === "OPERATOR";
    const navigate = useNavigate();
    const qc = useQueryClient();
    const [lotProduct, setLotProduct] = useState<{ id: string; nombre: string } | null>(null);
    const [q, setQ] = useState("");
    const debouncedQ = useDebouncedValue(q.trim(), 300);
    const [status, setStatus] = useState("");
    const [page, setPage] = useState(1);
    const [showIngress, setShowIngress] = useState(false);
    const [showCreate, setShowCreate] = useState(false);
    const [editing, setEditing] = useState<any | null>(null);
    const { data, isLoading, error, refetch } = useQuery({
        queryKey: ["products", debouncedQ, status, page],
        queryFn: () => {
            const params = new URLSearchParams({
                q: debouncedQ,
                page: String(page),
                perPage: "50",
            });
            if (status)
                params.set("status", status);
            return api.get<any>(`/products?${params.toString()}`);
        },
        staleTime: 15000,
    });
    const { data: catData } = useQuery({
        queryKey: ["categories"],
        queryFn: () => api.get<any>("/categories"),
    });
    const products: any[] = data?.data ?? [];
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

      {lotProduct && <LotPanel product={lotProduct} onClose={() => setLotProduct(null)} />}

      {/* Filters */}
      <div className="bg-white rounded-card p-4 shadow-sm border border-gray-100 flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[min(100%,16rem)]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"/>
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Buscar por nombre o código..." className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full h-9 pl-8 pr-3 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]"/>
        </div>
        <div className="flex flex-wrap gap-1">
          {STATUS_OPTIONS.map((opt) => (<button key={opt.value} onClick={() => { setStatus(opt.value); setPage(1); }} className={`pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-3 py-1.5 text-xs font-medium rounded-btn transition-colors ${status === opt.value
                ? "bg-[hsl(var(--primary))] text-white"
                : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>
              {opt.label}
            </button>))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
        <DataTable rows={products} rowKey={p => p.id} loading={isLoading} error={error} onRetry={() => void refetch()} empty={<EmptyState title="Sin productos" action={canWrite ? <button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => setShowCreate(true)}>Crear el primero</button> : undefined}/>} pagination={meta ? { mode: "server", page, pageSize: 50, total: meta.total, onPageChange: setPage } : undefined} columns={[{ id: "c0", header: "Código", priority: "primary", cell: (p) => <>{p.codigo}</> }, { id: "c1", header: "Nombre", priority: "primary", cell: (p) => <>{p.nombre}</> }, { id: "c2", header: "Categoría", priority: "detail", cell: (p) => <>{p.categoria?.nombre ?? "—"}</> }, { id: "c3", header: "Unidad", priority: "detail", cell: (p) => <>{p.unidadBase}</> }, { id: "c4", header: "Stock", priority: "secondary", cell: (p) => <>{p.stockActual}</> }, { id: "c5", header: "Costo prom.", priority: "detail", cell: (p) => <>{currency(p.costoPromedioPonderado ?? "0")}</> }, { id: "c6", header: "Estado", priority: "secondary", cell: (p) => <>{!p.activo ? <span className="rounded-full bg-gray-100 px-2 py-1 text-gray-500">Inactivo</span> : <StatusChip stock={p.stockActual} minimo={p.stockMinimo}/>}</> }, { id: "c7", header: "", priority: "secondary", cell: (p) => <>
                  <div className="flex flex-wrap items-center gap-1 justify-end">
                    <button onClick={() => setLotProduct(p)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-xs text-[hsl(var(--primary))] px-2">Lotes</button>
                    <button onClick={() => navigate(`/kardex/${p.id}`)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-xs text-[hsl(var(--primary))] hover:underline font-medium px-2">
                      Kardex
                    </button>
                    {canWrite && <button onClick={() => openEdit(p)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 p-1.5 text-gray-400 hover:text-[hsl(var(--primary))] rounded hover:bg-gray-100 transition-colors" title="Editar">
                      <Pencil size={13}/>
                    </button>}
                    {rol === "ADMIN" && p.stockActual === 0 && p.activo && (<button onClick={() => deactivateMut.mutate(p.id)} disabled={deactivateMut.isPending} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 p-1.5 text-gray-400 hover:text-red-600 rounded hover:bg-red-50 transition-colors" title="Desactivar">
                        <PackageMinus size={13}/>
                      </button>)}
                  </div>
                </> }]}/>
      </div>

      {/* Create modal */}
      <Modal open={showCreate} onClose={() => { setShowCreate(false); createForm.reset(); }} onSubmit={createForm.handleSubmit((d) => createMut.mutate(d))}>
        <ModalHeader>
          <Dialog.Title className="text-base font-semibold text-gray-800">Nuevo producto</Dialog.Title>
          <Dialog.Description className="text-xs text-gray-400 mt-0.5">Define las características del producto</Dialog.Description>
        </ModalHeader>
        <ModalBody>
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FieldRow label="Código" error={createForm.formState.errors.codigo?.message}>
                  <input {...createForm.register("codigo")} placeholder="ej. PROD-001" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full h-9 px-3 border border-gray-200 rounded-btn"/>
                </FieldRow>
                <FieldRow label="Unidad base" error={createForm.formState.errors.unidadBase?.message}>
                  <Select {...createForm.register("unidadBase")} options={UNIDADES.map(u => ({ value: u, label: u }))}/>
                </FieldRow>
              </div>
              <FieldRow label="Nombre del producto" error={createForm.formState.errors.nombre?.message}>
                <input {...createForm.register("nombre")} placeholder="ej. Agua pura 500ml" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full h-9 px-3 border border-gray-200 rounded-btn"/>
              </FieldRow>
              <FieldRow label="Categoría" error={createForm.formState.errors.idCategoria?.message}>
                <Select {...createForm.register("idCategoria")} placeholder="Selecciona una categoría" options={categories.map(c => ({ value: c.id, label: c.nombre }))}/>
              </FieldRow>
              <FieldRow label="Stock mínimo (alerta)" error={createForm.formState.errors.stockMinimo?.message}>
                <input {...createForm.register("stockMinimo", { valueAsNumber: true })} type="number" inputMode="numeric" min="0" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full h-9 px-3 border border-gray-200 rounded-btn"/>
              </FieldRow>
              <FieldRow label="Descripción (opcional)">
                <textarea {...createForm.register("descripcion")} rows={2} placeholder="Notas adicionales..." className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full px-3 py-2 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)] resize-none"/>
              </FieldRow>
            </div>
          </ModalBody>
          <ModalFooter>
            <button type="button" onClick={() => { setShowCreate(false); createForm.reset(); }} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-btn transition-colors">
              Cancelar
            </button>
            <button type="submit" disabled={createMut.isPending} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-2 text-sm font-medium bg-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.9)] text-white rounded-btn transition-colors disabled:opacity-50">
              {createMut.isPending ? "Creando..." : "Crear producto"}
            </button>
          </ModalFooter>

      </Modal>

      {/* Edit modal */}
      <Modal open={!!editing} onClose={() => setEditing(null)} onSubmit={editForm.handleSubmit((d) => editMut.mutate({ id: editing.id, data: d }))}>
        <ModalHeader>
          <Dialog.Title className="text-base font-semibold text-gray-800">Editar: {editing?.nombre ?? ""}</Dialog.Title>
          <Dialog.Description className="text-xs text-gray-400 mt-0.5 font-mono">{editing?.codigo}</Dialog.Description>
        </ModalHeader>
        <ModalBody>
            <div className="space-y-4">
              <FieldRow label="Nombre" error={editForm.formState.errors.nombre?.message}>
                <input {...editForm.register("nombre")} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full h-9 px-3 border border-gray-200 rounded-btn"/>
              </FieldRow>
              <FieldRow label="Categoría" error={editForm.formState.errors.idCategoria?.message}>
                <Select {...editForm.register("idCategoria")} placeholder="Selecciona una categoría" options={categories.map(c => ({ value: c.id, label: c.nombre }))}/>
              </FieldRow>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FieldRow label="Unidad base">
                  <Select {...editForm.register("unidadBase")} options={UNIDADES.map(u => ({ value: u, label: u }))}/>
                </FieldRow>
                <FieldRow label="Stock mínimo">
                  <input {...editForm.register("stockMinimo", { valueAsNumber: true })} type="number" inputMode="numeric" min="0" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full h-9 px-3 border border-gray-200 rounded-btn"/>
                </FieldRow>
              </div>
              <FieldRow label="Descripción">
                <textarea {...editForm.register("descripcion")} rows={2} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full px-3 py-2 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)] resize-none"/>
              </FieldRow>
            </div>
          </ModalBody>
          <ModalFooter>
            <button type="button" onClick={() => setEditing(null)} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-btn transition-colors">
              Cancelar
            </button>
            <button type="submit" disabled={editMut.isPending} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-2 text-sm font-medium bg-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.9)] text-white rounded-btn transition-colors disabled:opacity-50">
              {editMut.isPending ? "Guardando..." : "Guardar cambios"}
            </button>
          </ModalFooter>

      </Modal>
    </div>);
}
