import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { LotPanel } from "./LotPanel";
import { api } from "@/lib/api";
vi.mock("@/lib/api", () => ({ api: { get: vi.fn(), patch: vi.fn() }, ApiError: class extends Error {} }));
let role = "VIEWER";
vi.mock("@/stores/authStore", () => ({ useAuthStore: (select: (s: { user: { rol: string } }) => unknown) => select({ user: { rol: role } }) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const lot = { id: "lot", proveedorNombre: "Proveedor", numeroFactura: "F1", fechaIngreso: "2026-01-01T12:00:00Z", fechaVencimiento: null, cantidadInicial: 10, cantidadActual: 5, costoUnitario: "1.25", descripcion: null, activo: true, estadoLote: "ACTIVO" };
function show() {
  vi.mocked(api.get).mockResolvedValue({ data: [lot] });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><LotPanel product={{ id: "product", nombre: "Producto" }} onClose={() => {}} /></QueryClientProvider>);
}
it.each(["VIEWER", "OPERATOR"])("keeps metadata read-only for %s", async r => {
  role = r; show();
  expect(await screen.findByText("Proveedor", { selector: "td" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Editar lote" })).not.toBeInTheDocument();
});
it("lets ADMIN save metadata only", async () => {
  role = "ADMIN"; show();
  vi.mocked(api.patch).mockResolvedValue({ data: lot });
  fireEvent.click(await screen.findByRole("button", { name: "Editar lote" }));
  fireEvent.change(screen.getByLabelText("Fecha de vencimiento"), { target: { value: "2026-12-01" } });
  fireEvent.click(screen.getByLabelText("Lote activo"));
  fireEvent.click(screen.getByRole("button", { name: "Guardar lote" }));
  await vi.waitFor(() => expect(api.patch).toHaveBeenCalledWith("/products/product/lots/lot", { fechaVencimiento: "2026-12-01", numeroFactura: "F1", descripcion: null, activo: false }));
});

it.each(["ADMIN", "OPERATOR", "VIEWER"])("limits adjustment actions for %s", async r => {
  role = r; show();
  await screen.findByText("Proveedor", { selector: "td" });
  if (r === "VIEWER") expect(screen.queryByRole("button", { name: "Ajustar" })).not.toBeInTheDocument();
  else expect(screen.getByRole("button", { name: "Ajustar" })).toBeInTheDocument();
});
it("offers write-off only for expired stocked lots", async () => {
  role = "ADMIN";
  vi.mocked(api.get).mockResolvedValue({ data: [{ ...lot, estadoLote: "VENCIDO" }] });
  render(<QueryClientProvider client={new QueryClient()}><LotPanel product={{ id: "product", nombre: "Producto" }} onClose={() => {}} /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Dar de baja" }));
  expect(screen.getByLabelText("Cantidad (positiva o negativa)")).toHaveValue(-5);
});
