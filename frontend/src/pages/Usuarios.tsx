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

type CreateForm = z.infer<typeof createSchema>;
type EditForm = z.infer<typeof editSchema>;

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
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<Usuario | null>(null);

  const [confirming, setConfirming] = useState<{ user: Usuario; data?: EditForm } | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["users"],
    queryFn: () => api.get<{ data: Usuario[] }>("/users"),
  });
  const users: Usuario[] = data?.data ?? [];

  const createForm = useForm<CreateForm>({
    resolver: zodResolver(createSchema),
    defaultValues: { rol: "OPERATOR" },
  });

  const editForm = useForm<EditForm>({
    resolver: zodResolver(editSchema),
  });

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
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-gray-800">Usuarios</h1>
        <button
          onClick={() => setShowCreate(true)}
          className="flex items-center gap-2 bg-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.9)] text-white text-sm font-medium px-4 py-2 rounded-btn transition-colors"
        >
          <UserPlus size={15} />
          Nuevo usuario
        </button>
      </div>

      <DataTable
        rows={users} rowKey={(u) => u.id} loading={isLoading} error={error}
        onRetry={() => void refetch()} empty={<EmptyState title="Sin usuarios" />}
        columns={[
          { id: "nombre", header: "Nombre", cell: (u) => u.nombre },
          { id: "email", header: "Email", cell: (u) => u.email },
          { id: "rol", header: "Rol", cell: (u) => <RolChip rol={u.rol} /> },
          { id: "estado", header: "Estado", cell: (u) => u.activo ? "Activo" : "Inactivo" },
          { id: "acciones", header: "Acciones", cell: (u) => <div className="flex gap-2">
            <button title="Editar" aria-label={`Editar ${u.nombre}`} onClick={() => openEdit(u)}><Pencil size={14} /></button>
            {u.activo && <button title="Desactivar" aria-label={`Desactivar ${u.nombre}`} disabled={deactivateMut.isPending} onClick={() => setConfirming({ user: u })}><UserX size={14} /></button>}
          </div> },
        ]}
      />

      {/* Create Modal */}
      <Modal open={showCreate} onClose={() => { setShowCreate(false); createForm.reset(); }}>
        <ModalHeader><Dialog.Title className="text-base font-semibold text-gray-800">Nuevo usuario</Dialog.Title></ModalHeader>
        <form onSubmit={createForm.handleSubmit((d) => createMut.mutate(d))}>
          <ModalBody>
            <Dialog.Description className="mb-4 text-sm text-gray-500">Completa los datos del usuario y su rol de acceso.</Dialog.Description>
            <div className="space-y-4">
              <div>
                <label htmlFor="create-nombre" className="block text-xs font-medium text-gray-700 mb-1">Nombre</label>
                <input id="create-nombre" {...createForm.register("nombre")}
                  className="w-full h-9 px-3 border border-gray-200 rounded-btn text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]" />
                {createForm.formState.errors.nombre && (
                  <p className="text-xs text-red-600 mt-1">{createForm.formState.errors.nombre.message}</p>
                )}
              </div>
              <div>
                <label htmlFor="create-email" className="block text-xs font-medium text-gray-700 mb-1">Email</label>
                <input id="create-email" {...createForm.register("email")} type="email"
                  className="w-full h-9 px-3 border border-gray-200 rounded-btn text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]" />
                {createForm.formState.errors.email && (
                  <p className="text-xs text-red-600 mt-1">{createForm.formState.errors.email.message}</p>
                )}
              </div>
              <div>
                <label htmlFor="create-password" className="block text-xs font-medium text-gray-700 mb-1">Contraseña</label>
                <input id="create-password" {...createForm.register("password")} type="password"
                  className="w-full h-9 px-3 border border-gray-200 rounded-btn text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]" />
                {createForm.formState.errors.password && (
                  <p className="text-xs text-red-600 mt-1">{createForm.formState.errors.password.message}</p>
                )}
              </div>
              <Select label="Rol" {...createForm.register("rol")} options={ROL_OPTIONS.map((r) => ({ value: r, label: r }))} />
            </div>
          </ModalBody>
          <ModalFooter>
            <button type="button" onClick={() => { setShowCreate(false); createForm.reset(); }}
              className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-btn transition-colors">
              Cancelar
            </button>
            <button type="submit" disabled={createMut.isPending}
              className="px-4 py-2 text-sm font-medium bg-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.9)] text-white rounded-btn transition-colors disabled:opacity-50">
              {createMut.isPending ? "Creando..." : "Crear usuario"}
            </button>
          </ModalFooter>
        </form>
      </Modal>

      {/* Edit Modal */}
      <Modal open={!!editing && !confirming} onClose={() => setEditing(null)}>
        <ModalHeader><Dialog.Title className="text-base font-semibold text-gray-800">Editar: {editing?.nombre ?? ""}</Dialog.Title></ModalHeader>
        <form onSubmit={editForm.handleSubmit((d) => {
          if (!editing) return;
          if (editing.activo && d.activo === false) setConfirming({ user: editing, data: d });
          else editMut.mutate({ id: editing.id, data: d });
        })}>
          <ModalBody>
            <Dialog.Description className="mb-4 text-sm text-gray-500">Completa los datos del usuario y su rol de acceso.</Dialog.Description>
            <div className="space-y-4">
              <div>
                <label htmlFor="edit-nombre" className="block text-xs font-medium text-gray-700 mb-1">Nombre</label>
                <input id="edit-nombre" {...editForm.register("nombre")}
                  className="w-full h-9 px-3 border border-gray-200 rounded-btn text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]" />
              </div>
              <Select label="Rol" {...editForm.register("rol")} options={ROL_OPTIONS.map((r) => ({ value: r, label: r }))} />
              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                <input type="checkbox" {...editForm.register("activo")} className="rounded" />
                Usuario activo
              </label>
            </div>
          </ModalBody>
          <ModalFooter>
            <button type="button" onClick={() => setEditing(null)}
              className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-btn transition-colors">
              Cancelar
            </button>
            <button type="submit" disabled={editMut.isPending}
              className="px-4 py-2 text-sm font-medium bg-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.9)] text-white rounded-btn transition-colors disabled:opacity-50">
              {editMut.isPending ? "Guardando..." : "Guardar cambios"}
            </button>
          </ModalFooter>
        </form>
      </Modal>
      <Modal open={!!confirming} onClose={() => setConfirming(null)}>
        <ModalHeader><Dialog.Title>Desactivar usuario</Dialog.Title></ModalHeader>
        <ModalBody><Dialog.Description>¿Desactivar a {confirming?.user.nombre}? Ya no podrá acceder al sistema.</Dialog.Description></ModalBody>
        <ModalFooter>
          <button type="button" className="px-4 py-2 text-sm rounded-btn hover:bg-gray-100" onClick={() => setConfirming(null)}>Cancelar</button>
          <button type="button" className="px-4 py-2 text-sm text-white bg-red-600 rounded-btn disabled:opacity-50" disabled={deactivateMut.isPending || editMut.isPending} onClick={() => {
            if (!confirming) return;
            if (confirming.data) editMut.mutate({ id: confirming.user.id, data: confirming.data });
            else deactivateMut.mutate(confirming.user.id);
          }}>Confirmar desactivación</button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
