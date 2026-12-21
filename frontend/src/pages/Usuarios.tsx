import { useDialogPresence } from "@/lib/useDialogPresence";
import { useAuthStore } from "@/stores/authStore";
import { Button } from "@/components/ui/Button";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { useState } from "react";
import { keepPreviousData, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { UserPlus, Pencil, UserX } from "lucide-react";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { Select } from "@/components/ui/Select";
import { Input } from "@/components/ui/Input";
import { api, ApiError } from "@/lib/api";
import { Modal, ModalHeader, ModalBody, ModalFooter, ModalTitle, ModalDescription } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toast";

interface Usuario { id: string; nombre: string; email: string; rol: "ADMIN" | "OPERATOR" | "VIEWER"; activo: boolean }

function mutationError(error: unknown) {
  toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo guardar el cambio. Intenta de nuevo.");
}

const ROL_OPTIONS = ["ADMIN", "OPERATOR", "VIEWER"] as const;

const createSchema = z.object({
  nombre: z.string().min(2, "Mínimo 2 caracteres"),
  email: z.string().email("Email inválido"),
  password: z.string().min(10, "Mínimo 10 caracteres").refine(value => value.trim().length > 0, "La contraseña no puede estar vacía"),
  rol: z.enum(ROL_OPTIONS),
});

const editSchema = z.object({
  nombre: z.string().min(2).optional(),
  rol: z.enum(ROL_OPTIONS).optional(),
  activo: z.boolean().optional(),
});

const passwordSchema = z.object({
  password: z.string().min(10, "Mínimo 10 caracteres").refine(value => value.trim().length > 0, "La contraseña no puede estar vacía"),
  confirmation: z.string(),
}).refine(data => data.password === data.confirmation, {
  message: "Las contraseñas no coinciden",
  path: ["confirmation"],
});

type CreateForm = z.infer<typeof createSchema>;
type EditForm = z.infer<typeof editSchema>;
type PasswordForm = z.infer<typeof passwordSchema>;

const ROLE_DESCRIPTIONS = {
  ADMIN: "Acceso a todo: aprueba solicitudes y administra usuarios, configuración y reportes.",
  OPERATOR: "Registra ingresos y despachos sujetos a aprobación según configuración; administra productos y envía ajustes y devoluciones como solicitud.",
  VIEWER: "Solo consulta inventario, Kardex y dashboard.",
};
function RoleSummary({ rol }: { rol: Usuario["rol"] }) {
  return <div className="rounded-card border bg-gray-50 p-3 text-sm text-gray-700" role="status" aria-live="polite">
    <p className="font-semibold">{rol}</p><p>{ROLE_DESCRIPTIONS[rol]}</p>
  </div>;
}

function RolChip({ rol }: { rol: string }) {
  const map: Record<string, string> = {
    ADMIN: "bg-purple-100 text-purple-800",
    OPERATOR: "bg-blue-100 text-blue-800",
    VIEWER: "bg-gray-100 text-gray-600",
  };
  return (
    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${map[rol] ?? "bg-gray-100 text-gray-600"}`}>
      {rol}
    </span>
  );
}

export default function Usuarios() {
  const user = useAuthStore(s => s.user);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), 300);
  const [page, setPage] = useState(1);
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<Usuario | null>(null);
  const [resetting, setResetting] = useState<Usuario | null>(null);

  const [confirming, setConfirming] = useState<{ user: Usuario; data?: EditForm } | null>(null);

  const editPresence = useDialogPresence(editing, u => u.id);
  const resetPresence = useDialogPresence(resetting, u => u.id);
  const confirmPresence = useDialogPresence(confirming, c => c.user.id);
  const { data, isLoading, isPlaceholderData, error, refetch } = useQuery({
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === user?.id && previousQuery?.queryKey[2] === user?.rol ? keepPreviousData(previous) : undefined,
    queryKey: ["users", user?.id, user?.rol, debouncedSearch, page],
    queryFn: () => api.get<{ data: Usuario[]; meta: { total: number } }>(`/users?${new URLSearchParams({ search: debouncedSearch, page: String(page), limit: "20" })}`),
  });
  const users: Usuario[] = data?.data ?? [];

  const createForm = useForm<CreateForm>({
    resolver: zodResolver(createSchema),
    defaultValues: { rol: "OPERATOR" },
  });

  const editForm = useForm<EditForm>({
    resolver: zodResolver(editSchema),
  });

  const passwordForm = useForm<PasswordForm>({ resolver: zodResolver(passwordSchema) });
  const passwordMut = useMutation({
    mutationFn: ({ id, password }: { id: string; password: string }) => api.patch(`/users/${id}`, { password }),
    onSuccess: () => {
      toast.success("Contraseña restablecida. El usuario deberá iniciar sesión de nuevo.");
      setResetting(null);
      passwordForm.reset();
    },
    onError: mutationError,
  });

  function closePasswordReset() {
    setResetting(null);
    passwordForm.reset();
  }

  const createMut = useMutation({
    mutationFn: (d: CreateForm) => api.post("/users", d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users"] });
      toast.success("Usuario creado");
      setShowCreate(false);
      createForm.reset();
    },
    onError: mutationError,
  });

  const editMut = useMutation({
    mutationFn: ({ id, data }: { id: string; data: EditForm }) => api.patch(`/users/${id}`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users"] });
      toast.success("Usuario actualizado");
      setEditing(null);
      setConfirming(null);
    },
    onError: mutationError,
  });

  const deactivateMut = useMutation({
    mutationFn: (id: string) => api.delete(`/users/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users"] });
      toast.success("Usuario desactivado");
      setConfirming(null);
    },
    onError: mutationError,
  });

  function openEdit(u: Usuario) {
    setEditing(u);
    editForm.reset({ nombre: u.nombre, rol: u.rol, activo: u.activo });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-gray-800">Usuarios</h1>
        <button
          onClick={() => setShowCreate(true)}
          className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 flex items-center gap-2 bg-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.9)] text-white text-sm font-medium px-4 py-2 rounded-btn transition-colors"
        >
          <UserPlus size={15} />
          Nuevo usuario
        </button>
      </div>

      <Input label="Buscar usuarios" placeholder="Nombre o email" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
      <DataTable
        pagination={{ mode: "server", page, pageSize: 20, total: data?.meta?.total ?? 0, onPageChange: setPage }}
        rows={users} rowKey={(u) => u.id} refreshing={isPlaceholderData} loading={isLoading} error={error}
        onRetry={() => void refetch()} empty={<EmptyState title="Sin usuarios" />}
        columns={[
          { id: "nombre", header: "Nombre", priority: "primary", cell: (u) => u.nombre },
          { id: "email", header: "Email", priority: "detail", cell: (u) => u.email },
          { id: "rol", header: "Rol", priority: "secondary", cell: (u) => <RolChip rol={u.rol} /> },
          { id: "estado", header: "Estado", priority: "secondary", cell: (u) => u.activo ? "Activo" : "Inactivo" },
          { id: "acciones", header: "Acciones", priority: "secondary", cell: (u) => <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" title="Editar" aria-label={`Editar ${u.nombre}`} onClick={() => openEdit(u)}><Pencil size={14} /></Button>
            <Button variant="outline" size="sm" aria-label={`Restablecer contraseña de ${u.nombre}`} onClick={() => { passwordForm.reset(); setResetting(u); }}>Restablecer contraseña</Button>
            {u.activo && <Button variant="outline" loading={deactivateMut.isPending} size="sm" title="Desactivar" aria-label={`Desactivar ${u.nombre}`} disabled={deactivateMut.isPending} onClick={() => setConfirming({ user: u })}><UserX size={14} /></Button>}
          </div> },
        ]}
      />

      <Modal open={!!resetting} onClose={closePasswordReset} onSubmit={passwordForm.handleSubmit(data => {
          if (resetting) passwordMut.mutate({ id: resetting.id, password: data.password });
        })}>
        <ModalHeader><ModalTitle>Restablecer contraseña</ModalTitle></ModalHeader>
        <ModalBody>
            <ModalDescription className="mb-4">Establece una nueva contraseña para {resetPresence.item?.nombre}. Debe tener al menos 10 caracteres. El usuario deberá iniciar sesión de nuevo.</ModalDescription>
            <div className="space-y-4">
              <Input required label="Nueva contraseña" type="password" autoComplete="new-password" {...passwordForm.register("password")} error={passwordForm.formState.errors.password?.message} />
              <Input required label="Confirmar contraseña" type="password" autoComplete="new-password" {...passwordForm.register("confirmation")} error={passwordForm.formState.errors.confirmation?.message} />
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="outline" type="button" onClick={closePasswordReset}>Cancelar</Button>
            <Button variant="primary" loading={passwordMut.isPending} type="submit" disabled={passwordMut.isPending}>{passwordMut.isPending ? "Restableciendo..." : "Guardar contraseña"}</Button>
          </ModalFooter>

      </Modal>

      {/* Create Modal */}
      <Modal open={showCreate} onClose={() => { setShowCreate(false); createForm.reset(); }} onSubmit={createForm.handleSubmit((d) => createMut.mutate(d))}>
        <ModalHeader><ModalTitle>Nuevo usuario</ModalTitle></ModalHeader>
        <ModalBody>
            <ModalDescription className="mb-4">Completa los datos del usuario y su rol de acceso.</ModalDescription>
            <div className="space-y-4">
              <Input required label="Nombre" id="create-nombre" type="text" {...createForm.register("nombre")} error={createForm.formState.errors.nombre?.message} />
              <Input required label="Email" id="create-email" type="email" {...createForm.register("email")} error={createForm.formState.errors.email?.message} />
              <Input required label="Contraseña" id="create-password" type="password" {...createForm.register("password")} error={createForm.formState.errors.password?.message} />
              <Select required label="Rol" {...createForm.register("rol")} options={ROL_OPTIONS.map((r) => ({ value: r, label: r }))} />
              <RoleSummary rol={createForm.watch("rol") ?? "OPERATOR"} />
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="outline" type="button" onClick={() => { setShowCreate(false); createForm.reset(); }}>
              Cancelar
            </Button>
            <Button variant="primary" loading={createMut.isPending} type="submit" disabled={createMut.isPending}>
              {createMut.isPending ? "Creando..." : "Crear usuario"}
            </Button>
          </ModalFooter>

      </Modal>

      {/* Edit Modal */}
      <Modal open={!!editing && !confirming} onClose={() => setEditing(null)} onSubmit={editForm.handleSubmit((d) => {
          if (!editing) return;
          if (editing.activo && d.activo === false) setConfirming({ user: editing, data: d });
          else editMut.mutate({ id: editing.id, data: d });
        })}>
        <ModalHeader><ModalTitle>Editar: {editPresence.item?.nombre ?? ""}</ModalTitle></ModalHeader>
        <ModalBody>
            <ModalDescription className="mb-4">Completa los datos del usuario y su rol de acceso.</ModalDescription>
            <div className="space-y-4">
              <Input required label="Nombre" id="edit-nombre" type="text" {...editForm.register("nombre")} error={editForm.formState.errors.nombre?.message} />
              <Select required label="Rol" {...editForm.register("rol")} options={ROL_OPTIONS.map((r) => ({ value: r, label: r }))} />
              <RoleSummary rol={editForm.watch("rol") ?? "OPERATOR"} />
              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                <input type="checkbox" {...editForm.register("activo")} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm rounded" />
                Usuario activo
              </label>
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
      <Modal open={!!confirming} onClose={() => setConfirming(null)}>
        <ModalHeader><ModalTitle>Desactivar usuario</ModalTitle></ModalHeader>
        <ModalBody><ModalDescription>¿Desactivar a {confirmPresence.item?.user.nombre}? Ya no podrá acceder al sistema.</ModalDescription></ModalBody>
        <ModalFooter>
          <Button variant="outline" type="button" onClick={() => setConfirming(null)}>Cancelar</Button>
          <Button variant="destructive" loading={deactivateMut.isPending || editMut.isPending} type="button" disabled={deactivateMut.isPending || editMut.isPending} onClick={() => {
            if (!confirming) return;
            if (confirming.data) editMut.mutate({ id: confirming.user.id, data: confirming.data });
            else deactivateMut.mutate(confirming.user.id);
          }}>Confirmar desactivación</Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
