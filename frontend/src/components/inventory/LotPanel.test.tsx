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
const lot = { id: "lot", proveedorNombre: "Proveedor", numeroFactura: "F1", fechaIngreso: "2026-01-01T12:00:00Z", fechaVencimiento: null, cantidadInicial: 10, cantidadActual: 5, unidadesPorCaja: 25, costoUnitario: "1.25", descripcion: null, activo: true, estadoLote: "ACTIVO" };
function show() {
  vi.mocked(api.get).mockResolvedValue({ data: [lot] });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><LotPanel product={{ id: "product", nombre: "Producto" }} onClose={() => {}} /></QueryClientProvider>);
}
async function act(item: string) {
  const menu = "Acciones del lote F1";
  fireEvent.keyDown(await screen.findByRole("button", { name: menu }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
  await screen.findByRole("dialog", { name: /^(?!Lotes de)/ });
}
it.each(["VIEWER", "OPERATOR"])("keeps metadata read-only for %s", async r => {
  role = r; show();
  expect(await screen.findByText("Proveedor", { selector: "p" })).toBeInTheDocument();
  const menu = screen.queryByRole("button", { name: "Acciones del lote F1" });
  if (r === "VIEWER") { expect(menu).not.toBeInTheDocument(); return; }
  fireEvent.keyDown(menu!, { key: "Enter" });
  expect((await screen.findAllByRole("menuitem")).map(item => item.textContent)).toEqual(["Ajustar"]);
});
it("lets ADMIN save metadata only", async () => {
  role = "ADMIN"; show();
  vi.mocked(api.patch).mockResolvedValue({ data: lot });
  await act("Editar lote");
  fireEvent.change(screen.getByLabelText("Fecha de vencimiento"), { target: { value: "2026-12-01" } });
  fireEvent.click(screen.getByLabelText("Lote activo"));
  fireEvent.click(screen.getByRole("button", { name: "Guardar lote" }));
  await vi.waitFor(() => expect(api.patch).toHaveBeenCalledWith("/products/product/lots/lot", { fechaVencimiento: "2026-12-01", numeroFactura: "F1", descripcion: null, activo: false }));
});

it.each(["ADMIN", "OPERATOR", "VIEWER"])("limits adjustment actions for %s", async r => {
  role = r; show();
  await screen.findByText("Proveedor", { selector: "p" });
  if (r === "VIEWER") { expect(screen.queryByRole("button", { name: /^Acciones/ })).not.toBeInTheDocument(); return; }
  await act("Ajustar");
  expect(screen.getByLabelText("Cantidad (positiva o negativa)")).toBeInTheDocument();
});
it("offers write-off only for expired stocked lots", async () => {
  role = "ADMIN";
  vi.mocked(api.get).mockResolvedValue({ data: [{ ...lot, estadoLote: "VENCIDO" }] });
  render(<QueryClientProvider client={new QueryClient()}><LotPanel product={{ id: "product", nombre: "Producto" }} onClose={() => {}} /></QueryClientProvider>);
  await act("Dar de baja");
  expect(screen.getByLabelText("Cantidad (positiva o negativa)")).toHaveValue("-5");
});

it("shows phone lot cards with stock, expiry and warnings and opens editors in nested dialogs", async () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({matches:true, addEventListener:vi.fn(), removeEventListener:vi.fn()})));
  try {
    role = "ADMIN";
    vi.mocked(api.get).mockResolvedValue({data:Array.from({length:50}, (_,i) => ({...lot, id:`lot-${i}`, proveedorNombre:`Proveedor ${i}`, estadoLote:"VENCIDO", fechaVencimiento:"2025-01-01"}))});
    render(<QueryClientProvider client={new QueryClient()}><LotPanel product={{id:"p", nombre:"Producto"}} onClose={vi.fn()} /></QueryClientProvider>);
    const cards = await screen.findByRole("list", {name:"Registros"});
    expect(cards.children).toHaveLength(50);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(cards.children[49]).toHaveTextContent("Proveedor 49");
    expect(cards.children[49]).toHaveTextContent("Cantidad actual5");
    expect(cards.children[49]).toHaveTextContent("Vencido");
    expect(cards.children[49]).toHaveTextContent("2025");
    expect(cards.children[49]).toHaveTextContent("25 u./caja");
    expect(cards.children[49]).toHaveTextContent("6.25");
    fireEvent.click(screen.getAllByRole("button", {name:"Editar lote"})[49]);
    const save = screen.getByRole("button", {name:"Guardar lote"});
    expect(save.closest('[class*="safe-area-inset-bottom"]')).not.toBeNull();
    expect(save.closest(".overflow-y-auto")).toBeNull();
    expect(screen.getByLabelText("Fecha de vencimiento")).toHaveClass("w-full");
    fireEvent.click(screen.getByRole("button", {name:"Cancelar"}));
    fireEvent.click(screen.getAllByRole("button", {name:"Ajustar"})[49]);
    expect(screen.getByRole("dialog")).toHaveTextContent("Ajustar lote");
    const submit = screen.getByRole("button", {name:"Registrar ajuste"});
    expect(submit.closest('[class*="safe-area-inset-bottom"]')).not.toBeNull();
    expect(submit.closest(".overflow-y-auto")).toBeNull();
  } finally { vi.unstubAllGlobals(); }
});

it("uses an editable integer field for a lot adjustment", async () => {
  role = "ADMIN"; show();
  await act("Ajustar");
  const field = screen.getByLabelText("Cantidad (positiva o negativa)");
  fireEvent.change(field, {target:{value:""}});
  expect(field).toHaveValue("");
  fireEvent.change(field, {target:{value:"-2"}});
  expect(field).toHaveValue("-2");
});
