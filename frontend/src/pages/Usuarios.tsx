import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { UserPlus, Pencil, UserX } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { Select } from "@/components/ui/Select";
import { Input } from "@/components/ui/Input";
import { api, ApiError } from "@/lib/api";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toast";

interface Usuario { id: string; nombre: string; email: string; rol: "ADMIN" | "OPERATOR" | "VIEWER"; activo: boolean }

function mutationError(error: unknown) {
  toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo guardar el cambio. Intenta de nuevo.");
}

const ROL_OPTIONS = ["ADMIN", "OPERATOR", "VIEWER"] as const;

const createSchema = z.object({
  nombre: z.string().min(2, "Mínimo 2 caracteres"),
  email: z.string().email("Email inválido"),
  password: z.string().min(8, "Mínimo 8 caracteres"),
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
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), 300);
  const [page, setPage] = useState(1);
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<Usuario | null>(null);
  const [resetting, setResetting] = useState<Usuario | null>(null);

  const [confirming, setConfirming] = useState<{ user: Usuario; data?: EditForm } | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["users", debouncedSearch, page],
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
        rows={users} rowKey={(u) => u.id} loading={isLoading} error={error}
        onRetry={() => void refetch()} empty={<EmptyState title="Sin usuarios" />}
        columns={[
          { id: "nombre", header: "Nombre", priority: "primary", cell: (u) => u.nombre },
          { id: "email", header: "Email", priority: "detail", cell: (u) => u.email },
          { id: "rol", header: "Rol", priority: "secondary", cell: (u) => <RolChip rol={u.rol} /> },
          { id: "estado", header: "Estado", priority: "secondary", cell: (u) => u.activo ? "Activo" : "Inactivo" },
          { id: "acciones", header: "Acciones", priority: "secondary", cell: (u) => <div className="flex flex-wrap gap-2">
            <button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" title="Editar" aria-label={`Editar ${u.nombre}`} onClick={() => openEdit(u)}><Pencil size={14} /></button>
            <button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 rounded-btn text-sm text-[hsl(var(--primary))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))]" aria-label={`Restablecer contraseña de ${u.nombre}`} onClick={() => { passwordForm.reset(); setResetting(u); }}>Restablecer contraseña</button>
            {u.activo && <button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" title="Desactivar" aria-label={`Desactivar ${u.nombre}`} disabled={deactivateMut.isPending} onClick={() => setConfirming({ user: u })}><UserX size={14} /></button>}
          </div> },
        ]}
      />

      <Modal open={!!resetting} onClose={closePasswordReset} onSubmit={passwordForm.handleSubmit(data => {
          if (resetting) passwordMut.mutate({ id: resetting.id, password: data.password });
        })}>
        <ModalHeader><Dialog.Title className="text-base font-semibold text-gray-800">Restablecer contraseña</Dialog.Title></ModalHeader>
        <ModalBody>
            <Dialog.Description className="mb-4 text-sm text-gray-600">Establece una nueva contraseña para {resetting?.nombre}. Debe tener al menos 10 caracteres. El usuario deberá iniciar sesión de nuevo.</Dialog.Description>
            <div className="space-y-4">
              <Input label="Nueva contraseña" type="password" autoComplete="new-password" {...passwordForm.register("password")} error={passwordForm.formState.errors.password?.message} />
              <Input label="Confirmar contraseña" type="password" autoComplete="new-password" {...passwordForm.register("confirmation")} error={passwordForm.formState.errors.confirmation?.message} />
            </div>
          </ModalBody>
          <ModalFooter>
            <button type="button" onClick={closePasswordReset} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 rounded-btn px-4 py-2 text-sm text-gray-700 hover:bg-gray-100">Cancelar</button>
            <button type="submit" disabled={passwordMut.isPending} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 rounded-btn bg-[hsl(var(--primary))] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{passwordMut.isPending ? "Restableciendo..." : "Guardar contraseña"}</button>
          </ModalFooter>

      </Modal>

      {/* Create Modal */}
      <Modal open={showCreate} onClose={() => { setShowCreate(false); createForm.reset(); }} onSubmit={createForm.handleSubmit((d) => createMut.mutate(d))}>
        <ModalHeader><Dialog.Title className="text-base font-semibold text-gray-800">Nuevo usuario</Dialog.Title></ModalHeader>
        <ModalBody>
            <Dialog.Description className="mb-4 text-sm text-gray-500">Completa los datos del usuario y su rol de acceso.</Dialog.Description>
            <div className="space-y-4">
              <div>
                <label htmlFor="create-nombre" className="block text-xs font-medium text-gray-700 mb-1">Nombre</label>
                <input id="create-nombre" {...createForm.register("nombre")}
                  className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full h-9 px-3 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]" />
                {createForm.formState.errors.nombre && (
                  <p className="text-xs text-red-600 mt-1">{createForm.formState.errors.nombre.message}</p>
                )}
              </div>
              <div>
                <label htmlFor="create-email" className="block text-xs font-medium text-gray-700 mb-1">Email</label>
                <input id="create-email" {...createForm.register("email")} type="email"
                  className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full h-9 px-3 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]" />
                {createForm.formState.errors.email && (
                  <p className="text-xs text-red-600 mt-1">{createForm.formState.errors.email.message}</p>
                )}
              </div>
              <div>
                <label htmlFor="create-password" className="block text-xs font-medium text-gray-700 mb-1">Contraseña</label>
                <input id="create-password" {...createForm.register("password")} type="password"
                  className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full h-9 px-3 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]" />
                {createForm.formState.errors.password && (
                  <p className="text-xs text-red-600 mt-1">{createForm.formState.errors.password.message}</p>
                )}
              </div>
              <Select label="Rol" {...createForm.register("rol")} options={ROL_OPTIONS.map((r) => ({ value: r, label: r }))} />
            </div>
          </ModalBody>
          <ModalFooter>
            <button type="button" onClick={() => { setShowCreate(false); createForm.reset(); }}
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-btn transition-colors">
              Cancelar
            </button>
            <button type="submit" disabled={createMut.isPending}
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-2 text-sm font-medium bg-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.9)] text-white rounded-btn transition-colors disabled:opacity-50">
              {createMut.isPending ? "Creando..." : "Crear usuario"}
            </button>
          </ModalFooter>

      </Modal>

      {/* Edit Modal */}
      <Modal open={!!editing && !confirming} onClose={() => setEditing(null)} onSubmit={editForm.handleSubmit((d) => {
          if (!editing) return;
          if (editing.activo && d.activo === false) setConfirming({ user: editing, data: d });
          else editMut.mutate({ id: editing.id, data: d });
        })}>
        <ModalHeader><Dialog.Title className="text-base font-semibold text-gray-800">Editar: {editing?.nombre ?? ""}</Dialog.Title></ModalHeader>
        <ModalBody>
            <Dialog.Description className="mb-4 text-sm text-gray-500">Completa los datos del usuario y su rol de acceso.</Dialog.Description>
            <div className="space-y-4">
              <div>
                <label htmlFor="edit-nombre" className="block text-xs font-medium text-gray-700 mb-1">Nombre</label>
                <input id="edit-nombre" {...editForm.register("nombre")}
                  className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full h-9 px-3 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]" />
              </div>
              <Select label="Rol" {...editForm.register("rol")} options={ROL_OPTIONS.map((r) => ({ value: r, label: r }))} />
              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                <input type="checkbox" {...editForm.register("activo")} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm rounded" />
                Usuario activo
              </label>
            </div>
          </ModalBody>
          <ModalFooter>
            <button type="button" onClick={() => setEditing(null)}
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-btn transition-colors">
              Cancelar
            </button>
            <button type="submit" disabled={editMut.isPending}
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-2 text-sm font-medium bg-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.9)] text-white rounded-btn transition-colors disabled:opacity-50">
              {editMut.isPending ? "Guardando..." : "Guardar cambios"}
            </button>
          </ModalFooter>

      </Modal>
      <Modal open={!!confirming} onClose={() => setConfirming(null)}>
        <ModalHeader><Dialog.Title>Desactivar usuario</Dialog.Title></ModalHeader>
        <ModalBody><Dialog.Description>¿Desactivar a {confirming?.user.nombre}? Ya no podrá acceder al sistema.</Dialog.Description></ModalBody>
        <ModalFooter>
          <button type="button" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-2 text-sm rounded-btn hover:bg-gray-100" onClick={() => setConfirming(null)}>Cancelar</button>
          <button type="button" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-2 text-sm text-white bg-red-600 rounded-btn disabled:opacity-50" disabled={deactivateMut.isPending || editMut.isPending} onClick={() => {
            if (!confirming) return;
            if (confirming.data) editMut.mutate({ id: confirming.user.id, data: confirming.data });
            else deactivateMut.mutate(confirming.user.id);
          }}>Confirmar desactivación</button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
