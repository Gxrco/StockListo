import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { CartDrawer } from "@/components/dispatch/CartDrawer";
import { useCartStore } from "@/stores/cartStore";
import Despachos from "./Despachos";
import DespachoDetalle from "./DespachoDetalle";
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
const header = { id: "note", numero: 42, estado: "EJECUTADO", solicitante: "Ana", autorizo: "Luis", destino: "Clínica", observaciones: "Frágil", totalUnidades: 9, totalCosto: "0.9", createdAt: "2026-11-14T12:00:00Z", fechaEjecucion: "2026-11-14T12:00:00Z" };
function show(children: React.ReactNode, path = "/") {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[path]}>{children}</MemoryRouter></QueryClientProvider>);
}
beforeEach(() => { vi.resetAllMocks(); useCartStore.getState().clearCart(); });
afterEach(cleanup);
it("lists notes with links and sends state/date filters", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [header], meta: { total: 1 } });
  show(<Despachos />);
  expect(await screen.findByRole("link", { name: "Ver nota #42" })).toHaveAttribute("href", "/despachos/note");
  expect(screen.getByText("Ejecutado", { selector: "span" })).toHaveClass("bg-green-100");
  fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "EJECUTADO" } });
  fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-11-01" } });
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining("desde=2026-11-01")));
  expect(vi.mocked(api.get).mock.lastCall?.[0]).toContain("estado=EJECUTADO");
  fireEvent.click(screen.getByRole("button", { name: "Limpiar filtros" }));
  await waitFor(() => expect(screen.getByLabelText("Desde")).toHaveValue(""));
  expect(screen.queryByRole("button", { name: "Limpiar filtros" })).not.toBeInTheDocument();
});
it("prints every lot line and the note header without paging", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: { ...header, lineas: Array.from({ length: 45 }, (_, i) => ({ id: String(i), productoNombre: `Producto ${i}`, loteId: `lote-${i}`, fechaVencimiento: null, cantidad: 1, unidadPresentacion: "unidad", cantidadPresentacion: 1, costoUnitario: "0.1" })) } });
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  show(<Routes><Route path="/despachos/:id" element={<DespachoDetalle />} /></Routes>, "/despachos/note");
  expect(await screen.findByText("Producto 44")).toBeInTheDocument();
  expect(screen.getAllByRole("row")).toHaveLength(46);
  expect(screen.getByText("Ana")).toBeInTheDocument();
  expect(screen.getByText("Luis")).toBeInTheDocument();
  expect(screen.getByText("Clínica")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Imprimir" }));
  expect(print).toHaveBeenCalledOnce();
});
it("requires a destination and includes the trimmed header at checkout", async () => {
  const item = { lineId: "line", productoId: "p", productoNombre: "Producto", cantidad: 1, unit: "unidad", expiresAt: 9999999999, lotes: [{ loteId: "lot", cantidad: 1, costoUnitario: "0.1" }] };
  useCartStore.setState({ cartId: "cart", items: [item] });
  vi.mocked(api.get).mockResolvedValue({ data: { items: [item], expiresAt: 9999999999 } });
  vi.mocked(api.post).mockResolvedValue({ data: { requiresAuthorization: false, despachoId: "note" } });
  show(<CartDrawer open onClose={() => {}} />);
  expect(screen.getByRole("button", { name: "Confirmar despacho" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/^Destino/), { target: { value: " Clínica " } });
  fireEvent.change(screen.getByLabelText("Observaciones"), { target: { value: " Frágil " } });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar despacho" }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/dispatch-carts/cart/checkout", { destino: "Clínica", observaciones: "Frágil" }));
});

it.each([
  ["EJECUTADO", null, "Ejecución directa (sin autorización requerida)", "Ejecutado", "bg-green-100"],
  ["PENDIENTE", null, "Pendiente de autorización", "Pendiente", "bg-yellow-100"],
  ["RECHAZADO", null, "Rechazado", "Rechazado", "bg-red-100"],
  ["RECHAZADO", "Luis", "Rechazado por Luis", "Rechazado", "bg-red-100"],
])("shows authorization wording for %s (%s)", async (estado, autorizo, wording, label, color) => {
  vi.mocked(api.get).mockResolvedValue({ data: { ...header, estado, autorizo, lineas: [] } });
  show(<Routes><Route path="/despachos/:id" element={<DespachoDetalle />} /></Routes>, "/despachos/note");
  expect(await screen.findByText(wording, { selector: "dd" })).toBeInTheDocument();
  expect(screen.getByText(label, { selector: "span" })).toHaveClass(color);
});
it("labels legacy lots with formatted expiry and pluralizes presentations", async () => {
  const loteId = "12345678-abcd-4321-abcd-123456789012";
  vi.mocked(api.get).mockResolvedValue({ data: { ...header, lineas: [
    ["unidad", 1], ["unidad", 2], ["caja", 1], ["caja", 3],
  ].map(([unidadPresentacion, cantidadPresentacion], i) => ({ id: String(i), productoNombre: `Producto ${i}`, loteId, fechaVencimiento: "2027-12-31", cantidad: 1, unidadPresentacion, cantidadPresentacion, costoUnitario: "0.1" })) } });
  show(<Routes><Route path="/despachos/:id" element={<DespachoDetalle />} /></Routes>, "/despachos/note");
  expect(await screen.findByText("1 unidad")).toBeInTheDocument();
  for (const text of ["2 unidades", "1 caja", "3 cajas"]) expect(screen.getByText(text)).toBeInTheDocument();
  expect(screen.queryByText(loteId)).not.toBeInTheDocument();
  expect(screen.getAllByText("Lote 12345678 · vence 31 dic 2027")).toHaveLength(4);
  for (const text of ["StockListo", "Nota de despacho #42", "Entregado por", "Recibido por"]) expect(screen.getByText(text)).toBeInTheDocument();
});

it("pages notes using the server total", async () => {
  vi.mocked(api.get).mockImplementation(async path => ({ data: [{ ...header, id: path.includes("page=2") ? "next" : "first", numero: path.includes("page=2") ? 43 : 42 }], meta: { total: 21 } }));
  show(<Despachos />);
  expect(await screen.findByText("21 registros")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  expect(await screen.findByRole("link", { name: "Ver nota #43" })).toHaveAttribute("href", "/despachos/next");
  expect(screen.getByRole("link", { name: "Ver nota #43" })).toHaveClass("pointer-coarse:min-h-11");
  expect(api.get).toHaveBeenCalledWith("/despachos?page=2&limit=20");
  expect(screen.getByText("pág. 2 / 2")).toBeInTheDocument();
});

it.each([true, false])("links the note list and detail to their request only when linked (%s)", async linked => {
  const note = { ...header, solicitudId: linked ? "request" : null, solicitudReferencia: linked ? "SOL-42" : null };
  vi.mocked(api.get).mockResolvedValue({ data: [note], meta: { total: 1 } });
  show(<Despachos />);
  await screen.findByRole("link", { name: "Ver nota #42" });
  if (linked) expect(screen.getByRole("link", { name: "Ver solicitud SOL-42" })).toHaveAttribute("href", "/solicitudes?id=request");
  else expect(screen.queryByRole("link", { name: /Ver solicitud/ })).not.toBeInTheDocument();
  cleanup();
  vi.mocked(api.get).mockResolvedValue({ data: { ...note, lineas: [] } });
  show(<Routes><Route path="/despachos/:id" element={<DespachoDetalle />} /></Routes>, "/despachos/note");
  await screen.findByRole("heading", { name: "Nota de despacho #42" });
  if (linked) expect(screen.getByRole("link", { name: "Ver solicitud SOL-42" })).toHaveAttribute("href", "/solicitudes?id=request");
  else expect(screen.queryByRole("link", { name: /Ver solicitud/ })).not.toBeInTheDocument();
});
