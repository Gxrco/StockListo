import { useState } from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CartDrawer } from "./CartDrawer";
import { ProductDispatchDialog } from "./ProductDispatchDialog";
import { useCartStore } from "@/stores/cartStore";
import { useAuthStore } from "@/stores/authStore";
import { toast } from "@/components/ui/Toast";
import { api, ApiError } from "@/lib/api";
vi.mock("@/lib/api", async (original) => ({ ...await original<typeof import("@/lib/api")>(), api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock("@/components/ui/Toast", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }));
const item = { lineId: "line", productoId: "p", productoNombre: "Producto", cantidad: 75, cantidadSolicitada: 3, unit: "caja", expiresAt: 9999999999, lotes: [{ loteId: "lot", numeroFactura: "FAC-001", fechaVencimiento: "2027-01-13", fechaIngreso: "2026-11-12T18:00:00Z", cantidad: 75, unidadesPorCaja: 25, cantidadPresentacion: 3, costoUnitario: "0.1000" }] };
function Location() { const location = useLocation(); return <output data-testid="location">{location.pathname}{location.search}</output>; }
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{children}<Location /></MemoryRouter></QueryClientProvider>;
beforeEach(() => { vi.resetAllMocks(); useCartStore.getState().clearCart(); vi.mocked(api.get).mockImplementation(async (path) => path.includes("lots?") ? { data: [{ id: "lot", unidadesPorCaja: 25, cantidadActual: 100, fechaVencimiento: null, costoUnitario: "0.1" }] } : { data: { items: [item] } }); });
it("shows requested boxes separately from resolved units and lot packaging", async () => {
  useCartStore.setState({ cartId: "cart", items: [item] });
  render(<CartDrawer open onClose={() => {}} />, { wrapper });
  expect(screen.getByText("3 cajas · 75 unidades")).toBeInTheDocument();
  expect(screen.queryByText(/Fact\. FAC-001/)).not.toBeInTheDocument();
  const details = screen.getByRole("button", { name: "Ver lotes (1)" });
  expect(details).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(details);
  expect(details).toHaveAttribute("aria-expanded", "true");
  const lots = screen.getByRole("table", { name: "Lotes de Producto" });
  expect(within(lots).getAllByRole("columnheader").map(cell => cell.textContent)).toEqual(["Lote", "Vencimiento", "Cantidad", "Costo"]);
  expect(within(lots).getAllByRole("cell").map(cell => cell.textContent)).toEqual(["Fact. FAC-001", "13 ene 2027", "75 unidades3 cajas de 25", expect.stringMatching(/7\.50.*0\.10 c\/u/)]);
  expect(screen.queryByText("75 cajas")).not.toBeInTheDocument();
  fireEvent.click(details);
  expect(screen.queryByText(/Fact\. FAC-001/)).not.toBeInTheDocument();
});
it.each([1, 3])("uses singular or plural requested units for quantity %s", async cantidad => {
  const line = { ...item, unit: "unidad", cantidadSolicitada: cantidad, cantidad };
  useCartStore.setState({ cartId: "cart", items: [line] });
  vi.mocked(api.get).mockResolvedValue({ data: { items: [line] } });
  render(<CartDrawer open onClose={vi.fn()} />, { wrapper });
  expect(await screen.findByText(cantidad === 1 ? "1 unidad" : "3 unidades")).toBeInTheDocument();
});

it("deletes reservations before creating a replacement on Vaciar", async () => {
  useCartStore.setState({ cartId: "cart", items: [item] });
  vi.mocked(api.delete).mockResolvedValue(undefined);
  vi.mocked(api.post).mockResolvedValue({ data: { cartId: "new" } });
  render(<CartDrawer open onClose={() => {}} />, { wrapper });
  fireEvent.click(screen.getByText("Vaciar carrito"));
  const confirm = await screen.findByRole("dialog", { name: "¿Vaciar el carrito?" });
  expect(api.delete).not.toHaveBeenCalled();
  fireEvent.click(within(confirm).getByRole("button", { name: "Vaciar carrito" }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/dispatch-carts"));
  expect(api.delete).toHaveBeenCalledWith("/dispatch-carts/cart");
  expect(vi.mocked(api.delete).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.post).mock.invocationCallOrder[0]);
});
it("resets presentation and quantity when switching products", async () => {
  const product = { id: "p", nombre: "Uno", codigo: "1", stockActual: 100, unidadBase: "unidad", costoPromedioPonderado: "0.1" };
  const view = render(<ProductDispatchDialog product={product} cartId="cart" onClose={() => {}} />, { wrapper });
  await screen.findByRole("button", { name: /^Ver lotes/ });
  fireEvent.click(screen.getByText("Caja (según lote)"));
  fireEvent.change(screen.getByRole("textbox", { name: "Cantidad" }), { target: { value: "3" } });
  view.rerender(<ProductDispatchDialog product={{ ...product, id: "p2", nombre: "Dos" }} cartId="cart" onClose={() => {}} />);
  expect(screen.getByRole("textbox", { name: "Cantidad" })).toHaveValue("1");
  expect(screen.getByText("1 unidad")).toBeInTheDocument();
});

it("shows separate conversions for differently packed lots", () => {
  const mixed = { ...item, cantidad: 65, lotes: [
    { loteId: "a", cantidad: 25, unidadesPorCaja: 25, cantidadPresentacion: 1, costoUnitario: "0.1" },
    { loteId: "b", cantidad: 40, unidadesPorCaja: 20, cantidadPresentacion: 2, costoUnitario: "0.2" },
  ] };
  useCartStore.setState({ cartId: "cart", items: [mixed] });
  render(<CartDrawer open onClose={() => {}} />, { wrapper });
  expect(screen.getByText("3 cajas · 65 unidades")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Ver lotes (2)" }));
  const rows = screen.getAllByRole("row").slice(1);
  expect(rows[0]).toHaveTextContent(/Lote a.*25 unidades1 caja de 25/);
  expect(rows[1]).toHaveTextContent(/Lote b.*40 unidades2 cajas de 20/);
});


afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it("formats one cart countdown and replaces an expired cart even when delete returns 404", async () => {
  useCartStore.setState({ cartId: "cart", items: [item] });
  const start = Date.now();
  vi.mocked(api.get).mockImplementation(async (path) => ({ data: {
    items: path.endsWith("/cart") ? [item] : [],
    expiresAt: start / 1000 + (path.endsWith("/cart") ? 872 : 1800),
  } }));
  vi.mocked(api.delete).mockRejectedValue(new ApiError({ type: "not_found", title: "No encontrado", status: 404, detail: "Carrito" }));
  vi.mocked(api.post).mockResolvedValue({ data: { cartId: "new" } });
  render(<CartDrawer open onClose={() => {}} />, { wrapper });
  expect(await screen.findByText("Reservado por 14:32")).toBeInTheDocument();
  expect(screen.getAllByText(/Reservado por/)).toHaveLength(1);
  vi.spyOn(Date, "now").mockReturnValue(start + 873000);
  await waitFor(() => expect(useCartStore.getState().cartId).toBe("new"), { timeout: 2500 });
  expect(api.delete).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.delete).toHaveBeenCalledWith("/dispatch-carts/cart");
  expect(api.post).toHaveBeenCalledWith("/dispatch-carts");
  expect(toast.info).toHaveBeenCalledWith("El carrito expiró; vuelve a agregar los productos.");
  expect(useCartStore.getState().items).toEqual([]);
});

it("refreshes the cart countdown after removing an item", async () => {
  useCartStore.setState({ cartId: "cart", items: [item] });
  vi.mocked(api.get).mockResolvedValueOnce({ data: { items: [item], expiresAt: Date.now() / 1000 + 60 } });
  vi.mocked(api.get).mockResolvedValue({ data: { items: [], expiresAt: Date.now() / 1000 + 900 } });
  vi.mocked(api.delete).mockResolvedValue(undefined);
  render(<CartDrawer open onClose={() => {}} />, { wrapper });
  await screen.findByText("Reservado por 01:00");
  fireEvent.click(screen.getByRole("button", { name: "Quitar Producto" }));
  expect(await screen.findByText("Reservado por 15:00")).toBeInTheDocument();
});

it("sends a manual two-lot selection in base units and warns about skipped FEFO", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [
    { id: "early", unidadesPorCaja: 25, cantidadActual: 100, fechaVencimiento: "2098-01-01", costoUnitario: "0.1" },
    { id: "late", unidadesPorCaja: 20, cantidadActual: 80, fechaVencimiento: "2099-01-01", costoUnitario: "0.2" },
  ] });
  const manual = { ...item, cantidad: 9, unit: "unidad", cantidadSolicitada: 9, lotes: [
    { loteId: "early", cantidad: 3, costoUnitario: "0.1" },
    { loteId: "late", cantidad: 6, costoUnitario: "0.2" },
  ] };
  vi.mocked(api.post).mockResolvedValue({ data: manual });
  render(<ProductDispatchDialog product={{ id: "p", nombre: "Producto", codigo: "1", stockActual: 180, unidadBase: "unidad", costoPromedioPonderado: "0.1" }} cartId="cart" onClose={() => {}} />, { wrapper });
  await screen.findByRole("button", { name: /^Ver lotes/ });
  expect(screen.getByRole("radiogroup", { name: "FEFO" })).toBeInTheDocument();
  expect(screen.getByRole("radio", { name: "Automático" })).toHaveAttribute("aria-checked", "true");
  fireEvent.click(screen.getByRole("button", { name: "¿Qué es FEFO?" }));
  expect(await screen.findByText(/Primero en vencer, primero en salir/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Manual" }));
  expect(screen.getByRole("radio", { name: "Manual" })).toHaveAttribute("aria-checked", "true");
  fireEvent.change(screen.getByLabelText("Unidades del lote early"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("Unidades del lote late"), { target: { value: "6" } });
  expect(screen.getByText(/Total seleccionado: 9 unidades/)).toBeInTheDocument();
  expect(screen.getByText(/omite unidades de un lote que vence antes/)).toBeInTheDocument();
  expect(screen.getByText(/1.50/)).toBeInTheDocument();
  fireEvent.click(screen.getByText("Agregar al carrito"));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/dispatch-carts/cart/items", {
    productId: "p", cantidad: 9, unit: "unidad", lotes: [{ loteId: "early", cantidad: 3 }, { loteId: "late", cantidad: 6 }],
  }));
  expect(useCartStore.getState().items[0].lotes).toEqual(manual.lotes);
});

it("scrolls cart cards, destination and observations together while keeping totals and checkout pinned", async () => {
  useCartStore.setState({cartId:"cart", items:[item]});
  render(<CartDrawer open onClose={vi.fn()} />, {wrapper});
  const body = screen.getByTestId("cart-body");
  const footer = screen.getByTestId("cart-footer");
  expect(body).toHaveClass("min-h-0", "flex-1", "overflow-y-auto");
  expect(body).toContainElement(screen.getByText(item.productoNombre));
  expect(body).toContainElement(screen.getByLabelText("Destino"));
  expect(body).toContainElement(screen.getByLabelText("Observaciones"));
  expect(footer).toHaveClass("shrink-0", "pb-[max(1rem,env(safe-area-inset-bottom))]");
  expect(footer).toContainElement(screen.getByText("Total unidades"));
  expect(footer).toContainElement(screen.getByText("Costo total"));
  expect(footer).toContainElement(screen.getByRole("button", {name:"Confirmar despacho"}));
  expect(footer.closest(".overflow-y-auto")).toBeNull();
  expect(screen.getByRole("button", {name:"Quitar Producto"})).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11");
});

it("uses coarse-pointer stepper targets and phone-size numeric inputs", async () => {
  const product = {id:"p", nombre:"Uno", codigo:"1", stockActual:100, unidadBase:"unidad", costoPromedioPonderado:"0.1"};
  render(<ProductDispatchDialog product={product} cartId="cart" onClose={vi.fn()} />, {wrapper});
  await screen.findByRole("button", { name: /^Ver lotes/ });
  expect(screen.getByRole("textbox", { name: "Cantidad" })).toHaveAttribute("inputmode", "numeric");
  expect(screen.getByRole("textbox", { name: "Cantidad" })).toHaveClass("text-base", "md:text-sm", "pointer-coarse:min-h-11");
  for (const name of ["−", "+"]) expect(screen.getByRole("button", {name})).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11");
});


it("allows empty and invalid quantities without adding until corrected", async () => {
  render(<ProductDispatchDialog product={{ id: "p", nombre: "Producto", codigo: "1", stockActual: 100, unidadBase: "unidad", costoPromedioPonderado: "0.1" }} cartId="cart" onClose={vi.fn()} />, { wrapper });
  await screen.findByRole("button", { name: /^Ver lotes/ });
  const quantity = screen.getByRole("textbox", { name: "Cantidad" });
  const submit = screen.getByRole("button", { name: "Agregar al carrito" });
  for (const value of ["", "0", "-1", "1.5", "101"]) {
    fireEvent.change(quantity, { target: { value } });
    expect(quantity).toHaveValue(value);
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
  }
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.change(quantity, { target: { value: "2" } });
  expect(submit).toBeEnabled();
  fireEvent.click(screen.getByRole("radio", { name: "Manual" }));
  const pick = screen.getByLabelText("Unidades del lote lot");
  fireEvent.change(pick, { target: { value: "" } });
  expect(pick).toHaveValue("");
  expect(submit).toBeDisabled();
  fireEvent.change(pick, { target: { value: "5" } });
  expect(submit).toBeEnabled();
  fireEvent.change(pick, { target: { value: "101" } });
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole("radio", { name: "Automático" }));
  expect(quantity).not.toBeInTheDocument();
  expect(screen.getByLabelText("Cantidad")).toHaveValue("2");
  expect(submit).toBeEnabled();
});

it.each([true, false])("closes the checkout with one dialog that leads to the record (queued=%s)", async queued => {
  useCartStore.setState({ cartId: "cart", items: [item] });
  vi.mocked(api.post).mockResolvedValue({ data: { requiresAuthorization: queued, despachoId: "note", ...(queued ? { solicitudId: "request" } : {}) } });
  const close = vi.fn();
  function Checkout() {
    const [open, setOpen] = useState(true);
    return <CartDrawer open={open} onClose={() => { close(); setOpen(false); }} />;
  }
  render(<Checkout />, { wrapper });
  expect(screen.getByLabelText("Destino")).toBeRequired();
  fireEvent.change(screen.getByLabelText("Destino"), { target: { value: " Clínica " } });
  fireEvent.change(screen.getByLabelText("Observaciones"), { target: { value: " Entrega " } });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar despacho" }));
  const prompt = await screen.findByRole("dialog", { name: queued ? "Despacho enviado a autorización" : "Despacho confirmado" });
  expect(prompt).toHaveAccessibleDescription(queued ? /Un administrador debe aprobarlo/ : /Notas de despacho/);
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(screen.queryByText("El carrito está vacío")).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: "Seguir despachando" })).toHaveFocus());
  expect(api.post).toHaveBeenCalledWith("/dispatch-carts/cart/checkout", { destino: "Clínica", observaciones: "Entrega" });
  expect(close).toHaveBeenCalledOnce();
  expect(useCartStore.getState().items).toEqual([]);
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.info).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: queued ? "Ver solicitud" : "Ver nota" }));
  expect(screen.getByTestId("location")).toHaveTextContent(queued ? "/solicitudes?id=request" : "/despachos/note");
});

it("stays on the page after choosing to keep dispatching", async () => {
  useCartStore.setState({ cartId: "cart", items: [item] });
  vi.mocked(api.post).mockResolvedValue({ data: { requiresAuthorization: false, despachoId: "note" } });
  render(<CartDrawer open onClose={vi.fn()} />, { wrapper });
  fireEvent.change(screen.getByLabelText("Destino"), { target: { value: "Bodega" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar despacho" }));
  fireEvent.click(await screen.findByRole("button", { name: "Seguir despachando" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Despacho confirmado" })).not.toBeInTheDocument());
  expect(screen.getByTestId("location").textContent).toBe("/");
});

it.each([[74, true], [75, true], [76, false]])("announces authorization before checkout from the threshold on (umbral=%s)", (umbralUnidades, queued) => {
  useAuthStore.setState({ user: { id: "a", nombre: "Ana", email: "a@test.dev", rol: "ADMIN", autorizaciones: { ingresoOperador: true, despacho: true, umbralUnidades, umbralMonto: "999999" } } });
  useCartStore.setState({ cartId: "cart", items: [item] });
  render(<CartDrawer open onClose={vi.fn()} />, { wrapper });
  expect(!!screen.queryByText(/Este despacho necesita autorización/)).toBe(queued);
  expect(screen.getByRole("button", { name: queued ? "Enviar a autorización" : "Confirmar despacho" })).toBeInTheDocument();
  useAuthStore.setState({ user: null });
});

it("keeps the cart when emptying is cancelled", async () => {
  useCartStore.setState({ cartId: "cart", items: [item] });
  render(<CartDrawer open onClose={vi.fn()} />, { wrapper });
  fireEvent.click(screen.getByText("Vaciar carrito"));
  fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
  expect(api.delete).not.toHaveBeenCalled();
  expect(useCartStore.getState().items).toHaveLength(1);
});

it("hands checkout focus to an accessible confirmation after the drawer exits", async () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({matches:true, addEventListener:vi.fn(), removeEventListener:vi.fn()})));
  useCartStore.setState({cartId:"cart", items:[item]});
  vi.mocked(api.post).mockResolvedValue({data:{requiresAuthorization:false, despachoId:"note"}});
  function Checkout() {
    const [open, setOpen] = useState(true);
    return <CartDrawer open={open} onClose={() => setOpen(false)} />;
  }
  try {
    render(<Checkout />, {wrapper});
    fireEvent.change(screen.getByLabelText("Destino"), {target:{value:"Bodega"}});
    fireEvent.click(screen.getByRole("button", {name:"Confirmar despacho"}));
    const later = await screen.findByRole("button", {name:"Seguir despachando"});
    const dialog = screen.getByRole("dialog", {name:"Despacho confirmado"});
    expect(dialog.closest('[aria-hidden="true"]')).toBeNull();
    await waitFor(() => expect(later).toHaveFocus());
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  } finally { vi.unstubAllGlobals(); }
});

it("shows the lots on demand and the box option only when a lot has boxes", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [{ id: "lot", unidadesPorCaja: 1, cantidadActual: 100, fechaVencimiento: null, costoUnitario: "0.1" }] });
  render(<ProductDispatchDialog product={{ id: "single", nombre: "Uno", codigo: "1", stockActual: 100, unidadBase: "unidad", costoPromedioPonderado: "0.1" }} cartId="cart" onClose={vi.fn()} />, { wrapper });
  const toggle = await screen.findByRole("button", { name: "Ver lotes (1)" });
  expect(screen.queryByText("Caja (según lote)")).not.toBeInTheDocument();
  expect(screen.queryByText(/uds disponibles/)).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(screen.getByText(/100 uds disponibles/)).toBeInTheDocument();
});
