import { MAX_PREFIX, normalizePrefix, prefixProblem, suggestPrefix } from "@/lib/productCode";
import { useDialogPresence } from "@/lib/useDialogPresence";
import { Skeleton } from "@/components/ui/Skeleton";
import { SlidingIndicator } from "@/components/ui/SlidingIndicator";
import { useEffect, useState, useId, cloneElement, isValidElement } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import * as Tabs from "@radix-ui/react-tabs";
import { Plus, Pencil, Trash2, Check, X } from "lucide-react";
import { useAuthStore } from "@/stores/authStore";
import { Select } from "@/components/ui/Select";
import { compareDecimal, setDisplayTimeZone } from "@/lib/formatters";
import { api, ApiError } from "@/lib/api";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Button } from "@/components/ui/Button";
import { NumberField } from "@/components/ui/NumberField";
import { Input } from "@/components/ui/Input";
import { toast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils";

// ── Toggle switch ──────────────────────────────────────────────────────────────
function Toggle({
  checked,
  onChange,
  disabled,
  "aria-labelledby": labelledBy,
}: {
  "aria-labelledby"?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-labelledby={labelledBy}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      disabled={disabled}
      className={cn(
        "pointer-coarse:min-h-11 pointer-coarse:min-w-11",
        "relative inline-flex h-5 w-9 items-center justify-center shrink-0 cursor-pointer rounded-full",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
        "focus-visible:ring-[hsl(var(--primary))] disabled:opacity-50 disabled:pointer-events-none",
      )}
    >
      <span className={cn("inline-flex h-5 w-9 shrink-0 rounded-full transition-colors duration-200", checked ? "bg-[hsl(var(--primary))]" : "bg-gray-200")}>
        <span
          className={cn(
            "pointer-events-none inline-block h-4 w-4 translate-y-0.5 rounded-full bg-white shadow-sm transition-transform duration-200 motion-reduce:transition-none",
            checked ? "translate-x-4.5" : "translate-x-0.5",
          )}
        />
      </span>
    </button>
  );
}

// ── Section card ──────────────────────────────────────────────────────────────
/** Content of one tab. The tab card is the only frame, and the tab itself is the visible title. */
function Section({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-b-card">
      <div className="flex flex-wrap items-center gap-3 border-b border-gray-100 px-5 py-4">
        <h2 className="sr-only">{title}</h2>
        <p className="min-w-48 flex-1 text-sm text-gray-600">{description}</p>
        {action && <div className="ml-auto shrink-0">{action}</div>}
      </div>
      {children}
    </div>
  );
}

// ── Setting row ───────────────────────────────────────────────────────────────
function SettingRow({
  label,
  required,
  description,
  children,
}: {
  label: string;
  required?: boolean;
  description?: string;
  children: React.ReactNode;
}) {
  const labelId = useId();
  return (
    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 sm:gap-6 px-5 py-4 border-b border-gray-50 last:border-0">
      <div className="min-w-0">
        <p id={labelId} className="text-sm font-medium text-gray-800">{label}{required && <span aria-hidden="true" className="text-[hsl(var(--error))]"> *</span>}</p>
        {description && <p className="text-xs text-gray-500 mt-0.5">{description}</p>}
      </div>
      <div className="shrink-0">{isValidElement(children) ? cloneElement(children as React.ReactElement<{ "aria-labelledby"?: string }>, { "aria-labelledby": labelId }) : children}</div>
    </div>
  );
}

// ── System config (Alertas + Autorizaciones tabs) ─────────────────────────────
interface SysConfig {
  sugerirCodigo: boolean;
  zonaHoraria: string;
  alertasStockActivas: boolean;
  alertasVencimientoActivas: boolean;
  alertasIngresoPendiente: boolean;
  alertasDespachoPendiente: boolean;
  diasAnticipacionVencimiento: number;
  requerirAuthIngresoOperador: boolean;
  requerirAuthDespacho: boolean;
  despachoAuthUmbralUnidades: number;
  despachoAuthUmbralMonto: string;
}

function AlertasSection({ config, onPatch }: { config: SysConfig; onPatch: (patch: Partial<SysConfig>) => void }) {
  const [dias, setDias] = useState<number | null>(config.diasAnticipacionVencimiento);

  useEffect(() => setDias(config.diasAnticipacionVencimiento), [config.diasAnticipacionVencimiento]);

  function commitDias() {
    if (dias !== null && Number.isInteger(dias) && dias >= 1 && dias <= 365) {
      onPatch({ diasAnticipacionVencimiento: dias });
    }
  }

  return (
    <Section
      title="Alertas"
      description="Controla qué tipos de alertas se generan automáticamente"
    >
      <SettingRow
        label="Stock mínimo"
        description="Alerta cuando el stock de un producto alcanza o cae por debajo del mínimo configurado"
      >
        <Toggle
          checked={config.alertasStockActivas}
          onChange={(v) => onPatch({ alertasStockActivas: v })}
        />
      </SettingRow>
      <SettingRow
        label="Vencimiento de lotes"
        description="Alerta cuando un lote se acerca a su fecha de vencimiento"
      >
        <Toggle
          checked={config.alertasVencimientoActivas}
          onChange={(v) => onPatch({ alertasVencimientoActivas: v })}
        />
      </SettingRow>
      <SettingRow
        required label="Días de anticipación — vencimientos"
        description="Cuántos días antes del vencimiento se genera la alerta"
      >
        <NumberField required
          min={1}
          max={365}
          value={dias}
          onValueChange={setDias}
          onBlur={commitDias}
          onKeyDown={(e) => e.key === "Enter" && commitDias()}
          className={cn(
            "pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm",
            "w-20 h-9 px-3 border rounded-btn  text-center bg-white",
            "border-[hsl(var(--border))] focus:outline-none focus:ring-2",
            "focus:ring-[hsl(var(--primary))] focus:border-transparent",
          )}
        />
      </SettingRow>
    </Section>
  );
}

function AutorizacionesSection({ config, onPatch }: { config: SysConfig; onPatch: (patch: Partial<SysConfig>) => void }) {
  const [umbralU, setUmbralU] = useState<number | null>(config.despachoAuthUmbralUnidades);
  const [umbralM, setUmbralM] = useState(config.despachoAuthUmbralMonto);

  useEffect(() => setUmbralU(config.despachoAuthUmbralUnidades), [config.despachoAuthUmbralUnidades]);
  useEffect(() => setUmbralM(config.despachoAuthUmbralMonto), [config.despachoAuthUmbralMonto]);

  function commitUmbralU() {
    if (umbralU !== null && Number.isInteger(umbralU) && umbralU >= 1) onPatch({ despachoAuthUmbralUnidades: umbralU });
  }

  function commitUmbralM() {
    if (/^\d+(?:\.\d+)?$/.test(umbralM) && compareDecimal(umbralM, "0") >= 0) onPatch({ despachoAuthUmbralMonto: umbralM });
  }

  return (
    <Section
      title="Autorizaciones"
      description="Define qué operaciones requieren aprobación del administrador"
    >
      <SettingRow
        label="Autorización en ingreso de operadores"
        description="Los operadores crean una solicitud pendiente en lugar de ejecutar el ingreso directamente"
      >
        <Toggle
          checked={config.requerirAuthIngresoOperador}
          onChange={(v) => onPatch({ requerirAuthIngresoOperador: v })}
        />
      </SettingRow>
      <SettingRow
        label="Autorización en despacho"
        description="Los usuarios no ADMIN requieren aprobación antes de ejecutar el despacho; los umbrales se aplican a todos."
      >
        <Toggle
          checked={config.requerirAuthDespacho}
          onChange={(v) => onPatch({ requerirAuthDespacho: v })}
        />
      </SettingRow>
      <SettingRow
        required label="Umbral de unidades para autorización"
        description="Al alcanzar o superar estas unidades se requiere autorización para todos los roles, ADMIN incluido."
      >
        <NumberField required
          min={1}
          value={umbralU}
          onValueChange={setUmbralU}
          onBlur={commitUmbralU}
          onKeyDown={(e) => e.key === "Enter" && commitUmbralU()}
          className={cn(
            "pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm",
            "w-24 h-9 px-3 border rounded-btn  text-center bg-white",
            "border-[hsl(var(--border))] focus:outline-none focus:ring-2",
            "focus:ring-[hsl(var(--primary))] focus:border-transparent",
          )}
        />
      </SettingRow>
      <SettingRow
        required label="Umbral de monto para autorización"
        description="Al alcanzar o superar este monto se requiere autorización para todos los roles, ADMIN incluido."
      >
        <div className="flex items-center gap-1">
          <span className="text-sm text-gray-500">Q</span>
          <Input required
            type="number" inputMode="decimal"
            min={0}
            step="any"
            aria-label="Umbral de monto para autorización" value={umbralM}
            onChange={(e) => setUmbralM(e.target.value)}
            onBlur={commitUmbralM}
            onKeyDown={(e) => e.key === "Enter" && commitUmbralM()}
            className={cn(
              "pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm",
              "w-28 h-9 px-3 border rounded-btn  text-center bg-white",
              "border-[hsl(var(--border))] focus:outline-none focus:ring-2",
              "focus:ring-[hsl(var(--primary))] focus:border-transparent",
            )}
          />
        </div>
      </SettingRow>
    </Section>
  );
}

// ── Categories ────────────────────────────────────────────────────────────────
interface Categoria {
  id: string;
  nombre: string;
  descripcion: string | null;
  prefijoCodigo: string | null;
}

function CategoriasSection({ suggests }: { suggests: boolean }) {
  const [confirming, setConfirming] = useState<{ id: string; nombre: string } | null>(null);
  const qc = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [addNombre, setAddNombre] = useState("");
  const [addDesc, setAddDesc] = useState("");
  /** null: still following the prefix suggested from the name. */
  const [addPrefijo, setAddPrefijo] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [editNombre, setEditNombre] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editPrefijo, setEditPrefijo] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.get<{ data: Categoria[] }>("/categories"),
  });
  const categorias = data?.data ?? [];
  const prefixesExcept = (id?: string) => new Map(categorias.flatMap(cat => cat.prefijoCodigo && cat.id !== id ? [[cat.prefijoCodigo.toUpperCase(), cat.nombre] as const] : []));
  const usedPrefixes = prefixesExcept();
  const prefijo = addPrefijo ?? suggestPrefix(addNombre, usedPrefixes);
  const newPrefix = normalizePrefix(prefijo);
  const addProblem = prefixProblem(prefijo, usedPrefixes);
  const editProblem = editId ? prefixProblem(editPrefijo, prefixesExcept(editId)) : null;

  const createMut = useMutation({
    mutationFn: (body: { nombre: string; descripcion?: string; prefijoCodigo: string }) =>
      api.post("/categories", body),
    onSuccess: (_, body) => {
      qc.invalidateQueries({ queryKey: ["categories"] });
      setAddOpen(false);
      setAddNombre("");
      setAddDesc("");
      setAddPrefijo(null);
      toast.success(suggests ? `Categoría creada. Su primer código será ${body.prefijoCodigo}001` : "Categoría creada");
    },
    onError: (e: any) => toast.error(e?.problem?.detail ?? "Error al crear"),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: { nombre?: string; descripcion?: string; prefijoCodigo?: string } }) =>
      api.patch(`/categories/${id}`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["categories"] });
      setEditId(null);
      toast.success("Categoría actualizada");
    },
    onError: (e: any) => toast.error(e?.problem?.detail ?? "Error al actualizar"),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => api.delete(`/categories/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["categories"] });
      setConfirming(null);
      toast.info("Categoría desactivada");
    },
    onError: (e: any) => toast.error(e?.problem?.detail ?? "Error al eliminar"),
  });

  function startEdit(cat: Categoria) {
    setEditId(cat.id);
    setEditNombre(cat.nombre);
    setEditDesc(cat.descripcion ?? "");
    setEditPrefijo(cat.prefijoCodigo ?? "");
    setAddOpen(false);
  }

  function cancelEdit() {
    setEditId(null);
  }

  function saveEdit() {
    if (!editId || !editNombre.trim() || editProblem) return;
    const next = normalizePrefix(editPrefijo);
    const changed = next !== normalizePrefix(categorias.find(cat => cat.id === editId)?.prefijoCodigo ?? "");
    updateMut.mutate({
      id: editId,
      body: { nombre: editNombre.trim(), descripcion: editDesc.trim() || undefined, prefijoCodigo: changed && next ? next : undefined },
    });
  }

  function saveAdd() {
    if (!addNombre.trim() || !newPrefix || addProblem) return;
    createMut.mutate({ nombre: addNombre.trim(), descripcion: addDesc.trim() || undefined, prefijoCodigo: newPrefix });
  }

  const confirmation = useDialogPresence(confirming, item => item.id);
  return (
    <Section
      title="Categorías"
      description="Organiza tus productos. Cada categoría tiene un prefijo con el que empiezan los códigos de sus productos"
      action={
        <Button variant="outline" size="sm" onClick={() => { setAddOpen(true); setEditId(null); }}>
          <Plus size={13} />
          Nueva categoría
        </Button>
      }
    >
      <ConfirmDialog open={!!confirming} onClose={() => setConfirming(null)} onConfirm={() => { if (confirming) deleteMut.mutate(confirming.id); }} title="Desactivar categoría" description={`¿Desactivar «${confirmation.item?.nombre ?? ""}»? Dejará de estar disponible para nuevos registros.`} confirmLabel="Desactivar" destructive loading={deleteMut.isPending} />

      {/* Add form */}
      {addOpen && (
        <div className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none px-5 py-4 bg-gray-50/60 border-b border-gray-100">
          <div className="flex flex-wrap items-end gap-3">
            <Input
              required label="Nombre"
              value={addNombre}
              onChange={(e) => setAddNombre(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && saveAdd()}
              autoFocus
              className="w-40"
            />
            <Input
              required label="Prefijo de código"
              value={prefijo}
              maxLength={MAX_PREFIX}
              onChange={(e) => setAddPrefijo(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && saveAdd()}
              className="w-32 uppercase"
            />
            <Input
              label="Descripción"
              value={addDesc}
              onChange={(e) => setAddDesc(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && saveAdd()}
              className="w-36"
            />
            <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="primary"
              onClick={saveAdd}
              loading={createMut.isPending}
              disabled={!addNombre.trim() || !newPrefix || !!addProblem}
            >
              Guardar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancelar
            </Button>
            </div>
          </div>
          <p role="status" className={`mt-3 text-sm ${addProblem ? "text-[hsl(var(--error))]" : "text-gray-600"}`}>
            {addProblem ? <>Prefijo {newPrefix}: {addProblem}</>
              : newPrefix ? <>Sus productos llevarán los códigos <strong className="font-medium text-gray-800">{newPrefix}001, {newPrefix}002, {newPrefix}003…</strong> {suggests ? "El que sigue se propone solo al crear un producto." : "La sugerencia está desactivada: se escriben a mano."}</>
              : "Escribe el nombre y se sugiere el prefijo con el que empezarán los códigos de sus productos."}
          </p>
        </div>
      )}

      {/* List */}
      {isLoading ? (
        <div role="status" aria-label="Cargando configuración" className="space-y-3 p-5">{[0, 1, 2].map(row => <Skeleton key={row} className="h-12 w-full" />)}</div>
      ) : categorias.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-gray-400">Sin categorías registradas</p>
      ) : (
        <div className="divide-y divide-gray-50">
          {categorias.map((cat) =>
            editId === cat.id ? (
              <div key={cat.id} className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none flex flex-wrap items-end gap-3 px-5 py-3 bg-gray-50/60">
                <Input
                  required label="Nombre" value={editNombre}
                  onChange={(e) => setEditNombre(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && saveEdit()}
                  autoFocus
                  className="w-44"
                />
                <Input
                  label="Prefijo de código" value={editPrefijo} maxLength={MAX_PREFIX}
                  onChange={(e) => setEditPrefijo(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && saveEdit()}
                  className="w-36 uppercase"
                />
                <Input
                  label="Descripción" value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && saveEdit()}
                  placeholder="Descripción"
                  className="flex-1"
                />
                <button
                  aria-label="Guardar cambios"
                  onClick={saveEdit}
                  disabled={updateMut.isPending || !!editProblem}
                  className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 grid h-9 w-9 shrink-0 place-items-center rounded-btn bg-[hsl(var(--primary))] text-white hover:bg-[hsl(var(--primary)/0.9)] disabled:opacity-50"
                >
                  <Check size={14} />
                </button>
                <button
                  aria-label="Cancelar edición" onClick={cancelEdit}
                  className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 grid h-9 w-9 shrink-0 place-items-center rounded-btn border border-gray-200 text-gray-500 hover:bg-gray-100"
                >
                  <X size={14} />
                </button>
                <p role="status" className={`basis-full text-sm ${editProblem ? "text-[hsl(var(--error))]" : "text-gray-600"}`}>
                  {editProblem ? <>Prefijo {normalizePrefix(editPrefijo)}: {editProblem}</> : "Cambiar el prefijo solo afecta a los próximos productos; los códigos actuales no cambian."}
                </p>
              </div>
            ) : (
              <div key={cat.id} className="flex items-center gap-3 px-5 py-3.5 hover:bg-gray-50 group">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-800">{cat.nombre}</p>
                  {cat.descripcion && (
                    <p className="text-xs text-gray-500 truncate">{cat.descripcion}</p>
                  )}
                </div>
                <p className="shrink-0 text-xs text-gray-600">{cat.prefijoCodigo ? <>Prefijo <span className="font-medium text-gray-800">{cat.prefijoCodigo}</span></> : "Sin prefijo"}</p>
                <div className="flex items-center gap-1 opacity-100">
                  <button
                    aria-label={`Editar categoría ${cat.nombre}`}
                    onClick={() => startEdit(cat)}
                    className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 grid h-7 w-7 place-items-center rounded-btn text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    aria-label={`Desactivar categoría ${cat.nombre}`}
                    onClick={() => setConfirming(cat)}
                    disabled={deleteMut.isPending}
                    className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 grid h-7 w-7 place-items-center rounded-btn text-gray-400 hover:text-red-500 hover:bg-red-50"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      )}
    </Section>
  );
}

// ── Suppliers ─────────────────────────────────────────────────────────────────
interface Proveedor {
  id: string;
  nombre: string;
  contacto: string | null;
  telefono: string | null;
  email: string | null;
}

function ProveedoresSection() {
  const [confirming, setConfirming] = useState<{ id: string; nombre: string } | null>(null);
  const qc = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState({ nombre: "", contacto: "", telefono: "", email: "" });
  const [editId, setEditId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ nombre: "", contacto: "", telefono: "", email: "" });

  const { data, isLoading } = useQuery({
    queryKey: ["suppliers"],
    queryFn: () => api.get<{ data: Proveedor[] }>("/suppliers"),
  });
  const proveedores = data?.data ?? [];

  const createMut = useMutation({
    mutationFn: (body: { nombre: string; contacto: string | null; telefono: string | null; email: string | null }) => api.post("/suppliers", body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["suppliers"] });
      setAddOpen(false);
      setAddForm({ nombre: "", contacto: "", telefono: "", email: "" });
      toast.success("Proveedor creado");
    },
    onError: (e: any) => toast.error(e?.problem?.detail ?? "Error al crear"),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<typeof editForm> }) =>
      api.patch(`/suppliers/${id}`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["suppliers"] });
      setEditId(null);
      toast.success("Proveedor actualizado");
    },
    onError: (e: any) => toast.error(e?.problem?.detail ?? "Error al actualizar"),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => api.delete(`/suppliers/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["suppliers"] });
      setConfirming(null);
      toast.info("Proveedor desactivado");
    },
    onError: (e: any) => toast.error(e?.problem?.detail ?? "Error al eliminar"),
  });

  function startEdit(p: Proveedor) {
    setEditId(p.id);
    setEditForm({ nombre: p.nombre, contacto: p.contacto ?? "", telefono: p.telefono ?? "", email: p.email ?? "" });
    setAddOpen(false);
  }

  function saveAdd() {
    if (!addForm.nombre.trim()) return;
    createMut.mutate({
      nombre: addForm.nombre.trim(),
      contacto: addForm.contacto.trim() || null,
      telefono: addForm.telefono.trim() || null,
      email: addForm.email.trim() || null,
    });
  }

  function saveEdit() {
    if (!editId || !editForm.nombre.trim()) return;
    updateMut.mutate({
      id: editId,
      body: {
        nombre: editForm.nombre.trim(),
        contacto: editForm.contacto.trim(),
        telefono: editForm.telefono.trim(),
        email: editForm.email.trim(),
      },
    });
  }

  const inputCls = cn(
    "h-9 px-3 border rounded-btn text-sm bg-white",
    "border-[hsl(var(--border))] focus:outline-none focus:ring-2",
    "focus:ring-[hsl(var(--primary))] focus:border-transparent",
  );

  const confirmation = useDialogPresence(confirming, item => item.id);
  return (
    <Section
      title="Proveedores"
      description="Registra los proveedores disponibles para asignarlos en el ingreso de lotes"
      action={
        <Button variant="outline" size="sm" onClick={() => { setAddOpen(true); setEditId(null); }}>
          <Plus size={13} />
          Nuevo proveedor
        </Button>
      }
    >
      <ConfirmDialog open={!!confirming} onClose={() => setConfirming(null)} onConfirm={() => { if (confirming) deleteMut.mutate(confirming.id); }} title="Desactivar proveedor" description={`¿Desactivar «${confirmation.item?.nombre ?? ""}»? Dejará de estar disponible para nuevos registros.`} confirmLabel="Desactivar" destructive loading={deleteMut.isPending} />

      {/* Add form */}
      {addOpen && (
        <div className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none px-5 py-4 bg-gray-50/60 border-b border-gray-100">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <Input
              required label="Nombre"
              value={addForm.nombre}
              onChange={(e) => setAddForm((f) => ({ ...f, nombre: e.target.value }))}
              autoFocus
            />
            <Input
              label="Contacto"
              value={addForm.contacto}
              onChange={(e) => setAddForm((f) => ({ ...f, contacto: e.target.value }))}
            />
            <Input
              label="Teléfono"
              value={addForm.telefono}
              onChange={(e) => setAddForm((f) => ({ ...f, telefono: e.target.value }))}
            />
            <Input
              label="Email"
              type="email"
              value={addForm.email}
              onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))}
            />
          </div>
          <div className="flex gap-2 mt-3">
            <Button
              size="sm"
              variant="primary"
              onClick={saveAdd}
              loading={createMut.isPending}
              disabled={!addForm.nombre.trim()}
            >
              Guardar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancelar
            </Button>
          </div>
        </div>
      )}

      {/* List */}
      {isLoading ? (
        <div role="status" aria-label="Cargando configuración" className="space-y-3 p-5">{[0, 1, 2].map(row => <Skeleton key={row} className="h-12 w-full" />)}</div>
      ) : proveedores.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-gray-400">Sin proveedores registrados</p>
      ) : (
        <div className="divide-y divide-gray-50">
          {proveedores.map((p) =>
            editId === p.id ? (
              <div key={p.id} className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none px-5 py-3 bg-gray-50/60">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <Input required label="Nombre"
                    value={editForm.nombre}
                    onChange={(e) => setEditForm((f) => ({ ...f, nombre: e.target.value }))}
                    placeholder="Nombre"
                    autoFocus
                    className={cn(inputCls, "w-full")}
                  />
                  <Input label="Contacto"
                    value={editForm.contacto}
                    onChange={(e) => setEditForm((f) => ({ ...f, contacto: e.target.value }))}
                    placeholder="Contacto"
                    className={cn(inputCls, "w-full")}
                  />
                  <Input label="Teléfono"
                    value={editForm.telefono}
                    onChange={(e) => setEditForm((f) => ({ ...f, telefono: e.target.value }))}
                    placeholder="Teléfono"
                    className={cn(inputCls, "w-full")}
                  />
                  <Input label="Email"
                    value={editForm.email}
                    onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="Email"
                    className={cn(inputCls, "w-full")}
                  />
                </div>
                <div className="flex gap-2 mt-3">
                  <button
                    aria-label="Guardar cambios"
                  onClick={saveEdit}
                    disabled={updateMut.isPending}
                    className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 flex items-center gap-1.5 h-8 px-3 rounded-btn bg-[hsl(var(--primary))] text-white text-xs font-medium hover:bg-[hsl(var(--primary)/0.9)] disabled:opacity-50"
                  >
                    <Check size={12} /> Guardar
                  </button>
                  <button
                    onClick={() => setEditId(null)}
                    className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 flex items-center gap-1.5 h-8 px-3 rounded-btn border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-50"
                  >
                    <X size={12} /> Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <div key={p.id} className="flex items-center gap-4 px-5 py-3.5 hover:bg-gray-50 group">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-800">{p.nombre}</p>
                  {(p.contacto || p.telefono) && (
                    <p className="text-xs text-gray-500 truncate">
                      {[p.contacto, p.telefono].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1 opacity-100">
                  <button
                    aria-label={`Editar proveedor ${p.nombre}`}
                    onClick={() => startEdit(p)}
                    className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 grid h-7 w-7 place-items-center rounded-btn text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    aria-label={`Desactivar proveedor ${p.nombre}`}
                    onClick={() => setConfirming(p)}
                    disabled={deleteMut.isPending}
                    className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 grid h-7 w-7 place-items-center rounded-btn text-gray-400 hover:text-red-500 hover:bg-red-50"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      )}
    </Section>
  );
}

const TIME_ZONES = [
  "America/Guatemala", "America/Belize", "America/Costa_Rica", "America/El_Salvador",
  "America/Tegucigalpa", "America/Managua", "America/Panama", "America/Mexico_City",
  "America/Bogota", "America/Lima", "America/Caracas", "America/La_Paz",
  "America/Santiago", "America/Argentina/Buenos_Aires", "America/Sao_Paulo",
  "America/Santo_Domingo", "America/Puerto_Rico", "America/Havana",
  "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles",
  "America/Anchorage", "America/Toronto", "America/Vancouver", "UTC",
];

// ── Main page ─────────────────────────────────────────────────────────────────
const TAB_TRIGGER =
  "relative z-10 px-4 py-3 text-sm font-medium transition-colors " +
  "data-[state=active]:text-[hsl(var(--primary))] " +
  "border-transparent text-gray-500 hover:text-gray-700";

export default function Configuracion() {
  const [tab, setTab] = useState("alertas");
  const [resetVersion, setResetVersion] = useState(0);
  const qc = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["config"],
    queryFn: () => api.get<{ data: SysConfig }>("/config"),
  });

  const patchMut = useMutation({
    mutationFn: (patch: Partial<SysConfig>) => api.patch<{ data: SysConfig }>("/config", patch),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: ["config"] });
      const prev = qc.getQueryData<{ data: SysConfig }>(["config"]);
      qc.setQueryData(["config"], (old: { data: SysConfig } | undefined) =>
        old ? { data: { ...old.data, ...patch } } : old,
      );
      return { prev };
    },
    onError: (e, _v, ctx) => {
      qc.setQueryData(["config"], ctx?.prev);
      setResetVersion(v => v + 1);
      toast.error(e instanceof ApiError ? e.problem.detail : "Error al guardar la configuración");
      void qc.invalidateQueries({ queryKey: ["config"] });
    },
    onSuccess: (res) => {
      qc.setQueryData(["config"], res);
      setDisplayTimeZone(res.data.zonaHoraria);
      const session = useAuthStore.getState();
      if (session.user) session.setUser({ ...session.user, zonaHoraria: res.data.zonaHoraria, autorizaciones: {
        ingresoOperador: res.data.requerirAuthIngresoOperador, despacho: res.data.requerirAuthDespacho,
        umbralUnidades: res.data.despachoAuthUmbralUnidades, umbralMonto: String(res.data.despachoAuthUmbralMonto),
      } });
      void qc.invalidateQueries({ predicate: query => query.queryKey[0] !== "config" });
      toast.success("Configuración guardada");
    },
  });

  const config = data?.data;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-gray-800">Configuración</h1>
        <p className="text-xs text-gray-500 mt-0.5">Administra alertas, autorizaciones, categorías, proveedores y zona horaria</p>
      </div>

      <Tabs.Root value={tab} onValueChange={setTab}>
        <div className="bg-white rounded-card shadow-sm border border-[hsl(var(--border))] mb-5">
          <Tabs.List className="relative flex gap-0 px-4 border-b border-[hsl(var(--border))]">
            <Tabs.Trigger value="alertas" className={TAB_TRIGGER}>
              Alertas
            </Tabs.Trigger>
            <Tabs.Trigger value="autorizaciones" className={TAB_TRIGGER}>
              Autorizaciones
            </Tabs.Trigger>
            <Tabs.Trigger value="categorias" className={TAB_TRIGGER}>
              Categorías
            </Tabs.Trigger>
            <Tabs.Trigger value="proveedores" className={TAB_TRIGGER}>
              Proveedores
            </Tabs.Trigger>
            <Tabs.Trigger value="regional" className={TAB_TRIGGER}>
              Regional
            </Tabs.Trigger>
          <SlidingIndicator value={tab} selector='[role="tab"][data-state="active"]' variant="underline" className="bg-[hsl(var(--primary))]" /></Tabs.List>

          <Tabs.Content value="alertas" className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none">
            {isLoading || !config ? (
              <div role="status" aria-label="Cargando configuración" className="space-y-3 p-5">{[0, 1, 2].map(row => <Skeleton key={row} className="h-12 w-full" />)}</div>
            ) : (
              <AlertasSection key={resetVersion} config={config} onPatch={(p) => patchMut.mutate(p)} />
            )}
          </Tabs.Content>

          <Tabs.Content value="autorizaciones" className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none">
            {isLoading || !config ? (
              <div role="status" aria-label="Cargando configuración" className="space-y-3 p-5">{[0, 1, 2].map(row => <Skeleton key={row} className="h-12 w-full" />)}</div>
            ) : (
              <AutorizacionesSection key={resetVersion} config={config} onPatch={(p) => patchMut.mutate(p)} />
            )}
          </Tabs.Content>

          <Tabs.Content value="categorias" className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none">
            {/* The setting beside the list from `lg`, above it on smaller screens. */}
            <div className="lg:grid lg:grid-cols-[19rem_minmax(0,1fr)]">
              <div className="border-b-8 border-gray-100 px-5 py-6 lg:border-b-0 lg:border-r lg:p-6">
                {config && <>
                  <div className="flex items-start justify-between gap-6">
                    <p id="sugerir-codigo" className="text-sm font-medium text-gray-800">Sugerir código al registrar productos</p>
                    <Toggle aria-labelledby="sugerir-codigo" checked={config.sugerirCodigo} onChange={sugerirCodigo => patchMut.mutate({ sugerirCodigo })} />
                  </div>
                  <p className="mt-3 text-sm leading-relaxed text-gray-600">Al elegir la categoría se llena el código que sigue, y se puede cambiar.</p>
                  <p className="mt-2 text-sm leading-relaxed text-gray-600">Si lo desactivas, se escribe a mano.</p>
                </>}
              </div>
              <CategoriasSection suggests={config?.sugerirCodigo ?? true} />
            </div>
          </Tabs.Content>

          <Tabs.Content value="proveedores" className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none">
            <ProveedoresSection />
          </Tabs.Content>

          <Tabs.Content value="regional" className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none">
            {config && <Section title="Regional" description="Zona horaria compartida para fechas, filtros y reportes de la plataforma">
              <div className="px-5 py-4"><div className="max-w-sm">
                <Select required label="Zona horaria" value={config.zonaHoraria ?? "America/Guatemala"} disabled={patchMut.isPending}
                  onChange={e => patchMut.mutate({ zonaHoraria: e.target.value })}
                  className="max-w-full sm:max-w-sm" options={[
                    ...TIME_ZONES.map(value => ({ value, label: value })),
                    ...(config.zonaHoraria && !TIME_ZONES.includes(config.zonaHoraria) ? [{ value: config.zonaHoraria, label: config.zonaHoraria }] : []),
                  ]} />
              </div></div>
            </Section>}
          </Tabs.Content>
        </div>
      </Tabs.Root>
    </div>
  );
}
