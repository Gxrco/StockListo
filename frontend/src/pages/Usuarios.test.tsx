import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/components/ui/Toast";
import { useAuthStore } from "@/stores/authStore";
import { AppLayout } from "@/components/layout/AppLayout";
import Usuarios from "./Usuarios";

vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock("@/components/ui/Toast", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/components/layout/Sidebar", () => ({ Sidebar: () => <div>Sidebar</div> }));
const user = { id: "one", nombre: "Ana", email: "ana@test.dev", rol: "OPERATOR", activo: true };
function page() {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Usuarios /></QueryClientProvider>);
}
beforeEach(() => vi.clearAllMocks());
afterEach(() => { cleanup(); vi.useRealTimers(); useAuthStore.setState({ user: null, tokens: null }); });
it("shows loading, empty and query error states with retry", async () => {
  vi.mocked(api.get).mockReturnValue(new Promise(() => {}));
  const loading = page();
  expect(screen.getByRole("status", { name: "Cargando datos" })).toBeInTheDocument();
  loading.unmount();
  vi.mocked(api.get).mockResolvedValue({ data: [] });
  const empty = page();
  expect(await screen.findByText("Sin usuarios")).toBeInTheDocument();
  empty.unmount();
  vi.mocked(api.get).mockRejectedValue(new ApiError({ type: "conflict", title: "Error", status: 409, detail: "Carga rechazada" }));
  page();
  expect(await screen.findByRole("alert")).toHaveTextContent("Carga rechazada");
  vi.mocked(api.get).mockResolvedValue({ data: [user] });
  fireEvent.click(screen.getByText("Reintentar"));
  expect(await screen.findByText("Ana")).toBeInTheDocument();
});
it("requires confirmation and shows the deactivation problem detail", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [user] });
  vi.mocked(api.delete).mockRejectedValue(new ApiError({ type: "conflict", title: "Conflicto", status: 409, detail: "No puedes desactivarte" }));
  page();
  fireEvent.click(await screen.findByRole("button", { name: "Desactivar Ana" }));
  expect(api.delete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Cancelar"));
  expect(api.delete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Desactivar Ana" }));
  fireEvent.click(screen.getByText("Confirmar desactivación"));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("No puedes desactivarte"));
});
it("syncs the bare user on mount and every five minutes", async () => {
  vi.useFakeTimers();
  useAuthStore.getState().login(user, { accessToken: "access", refreshToken: "refresh" });
  vi.mocked(api.get).mockResolvedValue({ ...user, rol: "VIEWER" });
  const layout = render(<MemoryRouter><AppLayout /></MemoryRouter>);
  await vi.advanceTimersByTimeAsync(0);
  expect(api.get).toHaveBeenCalledWith("/auth/me");
  expect(useAuthStore.getState().user?.rol).toBe("VIEWER");
  await vi.advanceTimersByTimeAsync(300_000);
  expect(api.get).toHaveBeenCalledTimes(2);
  layout.unmount();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(api.get).toHaveBeenCalledTimes(2);
});
it.each([false, true])("logs out an inactive account (401: %s)", async unauthorized => {
  useAuthStore.getState().login(user, { accessToken: "access", refreshToken: "refresh" });
  const originalLogout = useAuthStore.getState().logout;
  const logout = vi.spyOn(useAuthStore.getState(), "logout").mockImplementation(() => useAuthStore.setState({ user: null, tokens: null }));
  if (unauthorized) vi.mocked(api.get).mockRejectedValue(new ApiError({ type: "invalid_credentials", title: "Error", status: 401, detail: "Inactivo" }));
  else vi.mocked(api.get).mockResolvedValue({ ...user, activo: false });
  render(<MemoryRouter><AppLayout /></MemoryRouter>);
  await waitFor(() => expect(logout).toHaveBeenCalled());
  logout.mockRestore();
  useAuthStore.setState({ logout: originalLogout });
});
it("shows create and edit problem details and confirms edit-form deactivation", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [user] });
  const problem = new ApiError({ type: "conflict", title: "Conflicto", status: 409, detail: "Cambio rechazado" });
  vi.mocked(api.post).mockRejectedValue(problem);
  vi.mocked(api.patch).mockRejectedValue(problem);
  page();
  fireEvent.click(screen.getByText("Nuevo usuario"));
  fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Ana" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ana@test.dev" } });
  fireEvent.change(screen.getByLabelText("Contraseña"), { target: { value: "Test1234!" } });
  fireEvent.click(screen.getByText("Crear usuario"));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Cambio rechazado"));
  fireEvent.click(screen.getByText("Cancelar"));
  fireEvent.click(await screen.findByRole("button", { name: "Editar Ana" }));
  fireEvent.click(screen.getByLabelText("Usuario activo"));
  fireEvent.click(screen.getByText("Guardar cambios"));
  await screen.findByText("Confirmar desactivación");
  expect(api.patch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Confirmar desactivación"));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/users/one", { nombre: "Ana", rol: "OPERATOR", activo: false }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
});
it("ignores a late response after logout and preserves sessions on transient errors", async () => {
  useAuthStore.getState().login(user, { accessToken: "access", refreshToken: "refresh" });
  let resolve!: (value: unknown) => void;
  vi.mocked(api.get).mockReturnValue(new Promise(done => { resolve = done; }));
  const layout = render(<MemoryRouter><AppLayout /></MemoryRouter>);
  useAuthStore.setState({ user: null, tokens: null });
  resolve(user);
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
  expect(useAuthStore.getState().user).toBeNull();
  layout.unmount();
  useAuthStore.getState().login(user, { accessToken: "new", refreshToken: "new-refresh" });
  vi.mocked(api.get).mockRejectedValue(new Error("Offline"));
  render(<MemoryRouter><AppLayout /></MemoryRouter>);
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  expect(useAuthStore.getState().user).toEqual(user);
});

it("validates password length and confirmation before resetting", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [user] });
  vi.mocked(api.patch).mockResolvedValue({ data: { id: user.id } });
  page();
  fireEvent.click(await screen.findByRole("button", { name: "Restablecer contraseña de Ana" }));
  expect(screen.getByRole("dialog", { name: "Restablecer contraseña" })).toBeInTheDocument();
  const password = screen.getByLabelText("Nueva contraseña");
  const confirmation = screen.getByLabelText("Confirmar contraseña");
  expect(password).toHaveAttribute("type", "password");
  expect(confirmation).toHaveAttribute("type", "password");
  fireEvent.change(password, { target: { value: "corta" } });
  fireEvent.change(confirmation, { target: { value: "corta" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar contraseña" }));
  expect(await screen.findByText("Mínimo 10 caracteres")).toBeInTheDocument();
  expect(api.patch).not.toHaveBeenCalled();
  fireEvent.change(password, { target: { value: "NuevaClave123!" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar contraseña" }));
  expect(await screen.findByText("Las contraseñas no coinciden")).toBeInTheDocument();
  expect(api.patch).not.toHaveBeenCalled();
  fireEvent.change(confirmation, { target: { value: "NuevaClave123!" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar contraseña" }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/users/one", { password: "NuevaClave123!" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(toast.success).toHaveBeenCalledWith("Contraseña restablecida. El usuario deberá iniciar sesión de nuevo.");
});

it("shows the reset problem detail and clears passwords after cancellation", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [user] });
  vi.mocked(api.patch).mockRejectedValue(new ApiError({ type: "conflict", title: "Conflicto", status: 409, detail: "No se pudo restablecer la contraseña" }));
  page();
  const open = await screen.findByRole("button", { name: "Restablecer contraseña de Ana" });
  fireEvent.click(open);
  for (const label of ["Nueva contraseña", "Confirmar contraseña"]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value: "NuevaClave123!" } });
  }
  fireEvent.click(screen.getByRole("button", { name: "Guardar contraseña" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("No se pudo restablecer la contraseña"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  fireEvent.click(open);
  expect(screen.getByLabelText("Nueva contraseña")).toHaveValue("");
  expect(screen.getByLabelText("Confirmar contraseña")).toHaveValue("");
});
