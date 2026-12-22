import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import DespachoDetalle from "@/pages/DespachoDetalle";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toast";
vi.mock("@/lib/api", () => ({ api: { get: vi.fn(), post: vi.fn() }, ApiError: class extends Error {} }));
vi.mock("@/components/ui/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
let role = "ADMIN";
vi.mock("@/stores/authStore", () => ({ useAuthStore: (select: (s: { user: { rol: string } }) => unknown) => select({ user: { rol: role } }) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
function show(estado = "EJECUTADO", remaining = 3) {
  vi.mocked(api.get).mockResolvedValue({ data: {
    id: "note", numero: 1, estado, createdAt: "2026-11-14T12:00:00Z", solicitante: "Operador", destino: "Clínica", totalUnidades: 5, totalCosto: "10", lineas: [
      { id: "line", productoNombre: "Producto", loteId: "lot", fechaVencimiento: null, cantidad: 5, cantidadDevuelta: 5 - remaining, cantidadRetornable: remaining, unidadPresentacion: "unidad", cantidadPresentacion: 5, costoUnitario: "2" },
    ],
  } });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={["/despachos/note"]}><Routes><Route path="/despachos/:id" element={<DespachoDetalle />} /></Routes></MemoryRouter></QueryClientProvider>);
}
it.each(["ADMIN", "OPERATOR"])("registers a bounded return for %s", async r => {
  role = r;
  vi.mocked(api.post).mockResolvedValue({ data: { requiresAuthorization: r === "OPERATOR" } });
  show();
  fireEvent.click(await screen.findByRole("button", { name: /^Devolver / }));
  expect(screen.getByLabelText("Cantidad a devolver")).toHaveAttribute("max", "3");
  fireEvent.change(screen.getByLabelText("Cantidad a devolver"), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "Sobrante" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar devolución" }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/devoluciones", { despachoId: "note", lineaId: "line", cantidad: 2, motivo: "Sobrante" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith(r === "OPERATOR" ? "Solicitud enviada" : "Devolución registrada"));
});
it.each(["PENDIENTE", "RECHAZADO"])("hides returns for %s notes", async estado => {
  role = "ADMIN"; show(estado);
  await screen.findByRole("heading", { name: "Nota de despacho #1" });
  expect(screen.queryByRole("button", { name: /^Devolver / })).not.toBeInTheDocument();
});
it("hides returns for VIEWER", async () => {
  role = "VIEWER"; show();
  await screen.findByRole("heading", { name: "Nota de despacho #1" });
  expect(screen.queryByRole("button", { name: /^Devolver / })).not.toBeInTheDocument();
});
it("shows Devuelto instead of the action when every unit has been returned", async () => {
  role = "ADMIN"; show("EJECUTADO", 0);
  await screen.findByRole("heading", { name: "Nota de despacho #1" });
  expect(screen.getByText("Devuelto")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Devolver / })).not.toBeInTheDocument();
});
