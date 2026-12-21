import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import { IngressWizardDialog } from "./IngressWizardDialog";
import type { SolicitudDetail } from "@/components/solicitudes/types";
import { api, ApiError } from "@/lib/api";

vi.mock("@/lib/api", async (original) => {
  const mod = await original<typeof import("@/lib/api")>();
  return { ...mod, api: { get: vi.fn(), post: vi.fn() } };
});
vi.mock("@/components/ui/Toast", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }));

const product = {id:"product-1", nombre:"Arroz", codigo:"A", unidadBase:"unidad"};
function setup() {
  const close = vi.fn();
  render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
    <IngressWizardDialog open onClose={close} />
  </QueryClientProvider>);
  return close;
}
async function pickProduct() {
  fireEvent.focus(screen.getByRole("combobox", {name:"Producto"}));
  fireEvent.click(await screen.findByRole("option", {name:/Arroz/}));
  fireEvent.click(screen.getByRole("button", {name:"Continuar"}));
}
async function openCreate() {
  const picker = screen.getByRole("combobox", {name:"Producto"});
  fireEvent.focus(picker);
  fireEvent.change(picker, {target:{value:"Nuevo"}});
  expect(await screen.findByText("¿No encuentras el producto?")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"Crear nuevo producto"}));
}
async function addLine(cost: string) {
  await pickProduct();
  fireEvent.change(screen.getByLabelText(/Cantidad/), {target:{value:"2"}});
  fireEvent.change(screen.getByLabelText(/Unidades por/), {target:{value:"3"}});
  fireEvent.click(screen.getByRole("button", {name:"Continuar"}));
  fireEvent.change(await screen.findByLabelText("Costo total del lote (Q)"), {target:{value:cost}});
  fireEvent.click(screen.getByRole("button", {name:"Revisar"}));
  await screen.findByText(/Revisar factura/);
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path === "/categories") return {data:[{id:"cat-1", nombre:"Alimentos"}]};
    if (path === "/suppliers") return {data:[{id:"supplier-1", nombre:"Proveedor"}]};
    return path.includes("search=Nuevo") ? {data:[], meta:{total:0}} : {data:[product], meta:{total:1}};
  });
  vi.mocked(api.post).mockResolvedValue({data:{}});
});

describe("batch ingress wizard", () => {
  it.each(["total", "unitario"])("preserves %s cost strings and validates empty costs", async mode => {
    setup();
    await pickProduct();
    fireEvent.change(screen.getByLabelText(/Cantidad/), {target:{value:"3"}});
    fireEvent.click(screen.getByRole("button", {name:"Continuar"}));
    const emptyCost = await screen.findByLabelText("Costo total del lote (Q)");
    expect(emptyCost).toBeRequired();
    expect(emptyCost).toBeInvalid();
    if (mode === "unitario") fireEvent.click(screen.getByRole("button", {name:"Costo unitario"}));
    const label = mode === "total" ? "Costo total del lote (Q)" : "Costo por unidad (Q)";
    fireEvent.change(screen.getByLabelText(label), {target:{value:"2.1250"}});
    fireEvent.click(screen.getByRole("button", {name:"Atrás"}));
    await screen.findByText("Detalles del lote");
    fireEvent.click(screen.getByRole("button", {name:"Continuar"}));
    expect(await screen.findByLabelText(label)).toHaveValue(2.125);
    fireEvent.click(screen.getByRole("button", {name:"Revisar"}));
    fireEvent.click(await screen.findByRole("button", {name:"Confirmar ingreso"}));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    const body = vi.mocked(api.post).mock.calls[0][1] as {lineas: Record<string, unknown>[]};
    expect(body.lineas[0][mode === "total" ? "costoTotal" : "costoUnitario"]).toBe("2.1250");
    expect(body.lineas[0]).not.toHaveProperty(mode === "total" ? "costoUnitario" : "costoTotal");
  });

  it("reviews, edits and removes lines, and sends one invoice with decimal strings", async () => {
    const close = setup();
    await addLine("0.10");
    fireEvent.click(screen.getByRole("button", {name:"Agregar línea"}));
    await addLine("0.20");
    expect(screen.getByText(/Total factura:/)).toHaveTextContent("0.30");
    fireEvent.click(screen.getAllByRole("button", {name:"Editar"})[0]);
    expect(screen.getByRole("combobox", {name:"Producto"})).toHaveValue("Arroz · A");
    expect(screen.queryByRole("button", {name:"Crear producto"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name:"Continuar"}));
    fireEvent.click(screen.getByRole("button", {name:"Continuar"}));
    fireEvent.change(await screen.findByLabelText("Costo total del lote (Q)"), {target:{value:"0.40"}});
    fireEvent.click(screen.getByRole("button", {name:"Revisar"}));
    await screen.findByText(/Revisar factura/);
    fireEvent.click(screen.getAllByRole("button", {name:"Quitar"})[1]);
    fireEvent.change(screen.getByLabelText("N° Factura"), {target:{value:"INV-1"}});
    fireEvent.change(screen.getByLabelText("Proveedor"), {target:{value:"supplier-1"}});
    fireEvent.click(screen.getByRole("button", {name:"Confirmar ingreso"}));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledWith("/stock-ingress/batch", {
      header:{numeroFactura:"INV-1", proveedorId:"supplier-1", fecha:null},
      lineas:[{productoId:product.id, cantidadCajas:2, unidadesPorCaja:3,
        costoTotal:"0.40", fechaVencimiento:null, descripcion:null}],
    });
  });

  it("submits three lines including an inline-created product", async () => {
    setup();
    await addLine("1.10");
    fireEvent.click(screen.getByRole("button", {name:"Agregar línea"}));
    await addLine("2.20");
    fireEvent.click(screen.getByRole("button", {name:"Agregar línea"}));
    vi.mocked(api.get).mockImplementation(async (path) =>
      ({data: path === "/categories" ? [{id:"cat-1", nombre:"Alimentos"}] : [], meta:{total:0}}));
    await openCreate();
    fireEvent.change(screen.getByLabelText("Código"), {target:{value:"N"}});
    fireEvent.change(screen.getByLabelText("Nombre"), {target:{value:"Nuevo"}});
    fireEvent.change(await screen.findByLabelText("Categoría"), {target:{value:"cat-1"}});
    vi.mocked(api.post).mockResolvedValueOnce({data:{...product, id:"new-product", nombre:"Nuevo"}});
    fireEvent.click(screen.getByRole("button", {name:"Crear y seleccionar"}));
    await screen.findByText("Detalles del lote");
    fireEvent.change(screen.getByLabelText(/Cantidad/), {target:{value:"1"}});
    fireEvent.click(screen.getByRole("button", {name:"Continuar"}));
    fireEvent.change(await screen.findByLabelText("Costo total del lote (Q)"), {target:{value:"3.30"}});
    fireEvent.click(screen.getByRole("button", {name:"Revisar"}));
    fireEvent.click(await screen.findByRole("button", {name:"Confirmar ingreso"}));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/stock-ingress/batch",
      expect.objectContaining({lineas:expect.arrayContaining([expect.objectContaining({productoId:"new-product"})])})));
    const body = vi.mocked(api.post).mock.calls.at(-1)?.[1] as {lineas: unknown[]};
    expect(body.lineas).toHaveLength(3);
  });

  it("creates and selects a product and surfaces RFC 7807 details", async () => {
    vi.mocked(api.get).mockImplementation(async (path) =>
      ({data: path === "/categories" ? [{id:"cat-1", nombre:"Alimentos"}] : [], meta:{total:0}}));
    vi.mocked(api.post).mockRejectedValueOnce(new ApiError({
      type:"rate_limited", status:429, title:"Límite", detail:"Intenta más tarde",
    })).mockResolvedValueOnce({data:product});
    setup();
    await openCreate();
    fireEvent.change(screen.getByLabelText("Código"), {target:{value:"A"}});
    fireEvent.change(screen.getByLabelText("Nombre"), {target:{value:"Arroz"}});
    fireEvent.change(await screen.findByLabelText("Categoría"), {target:{value:"cat-1"}});
    fireEvent.click(screen.getByRole("button", {name:"Crear y seleccionar"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Intenta más tarde");
    fireEvent.click(screen.getByRole("button", {name:"Crear y seleccionar"}));
    await screen.findByText("Detalles del lote");
    expect(api.post).toHaveBeenLastCalledWith("/products", {
      codigo:"A", nombre:"Arroz", idCategoria:"cat-1", unidadBase:"unidad", stockMinimo:0,
    });
  });
});

function expectPinned(button: HTMLElement) {
  const footer = button.closest('[class*="safe-area-inset-bottom"]');
  expect(footer).toHaveClass("shrink-0");
  expect(footer?.closest(".overflow-y-auto")).toBeNull();
}
afterEach(() => vi.unstubAllGlobals());

it("pins every wizard step and inline product creation outside its scrolling body", async () => {
  setup();
  expectPinned(screen.getByRole("button", {name:"Continuar"}));
  await openCreate();
  const create = screen.getByRole("button", {name:"Crear y seleccionar"});
  expectPinned(create);
  expect(create).toHaveAttribute("form", "inline-product");
  fireEvent.click(screen.getByRole("button", {name:"Cancelar"}));
  await pickProduct();
  expectPinned(screen.getByRole("button", {name:"Continuar"}));
  expect(screen.getByLabelText(/Cantidad/)).toHaveAttribute("inputmode", "numeric");
  expect(screen.getByLabelText("Fecha de vencimiento")).toHaveClass("w-full");
  fireEvent.change(screen.getByLabelText(/Cantidad/), {target:{value:"2"}});
  fireEvent.click(screen.getByRole("button", {name:"Continuar"}));
  const cost = await screen.findByLabelText("Costo total del lote (Q)");
  expect(cost).toHaveAttribute("inputmode", "decimal");
  expectPinned(screen.getByRole("button", {name:"Revisar"}));
  fireEvent.change(cost, {target:{value:"1.2500"}});
  fireEvent.click(screen.getByRole("button", {name:"Revisar"}));
  expectPinned(await screen.findByRole("button", {name:"Confirmar ingreso"}));
});

it("continues past the first product page and sends server-side searches", async () => {
  const products = Array.from({length:20}, (_,i) => ({...product, id:`p-${i}`, nombre:`Producto ${i}`}));
  vi.mocked(api.get).mockImplementation(async path => {
    if (!path.startsWith("/products?")) return {data:[]};
    const params = new URLSearchParams(path.split("?")[1]);
    return {data: params.get("page") === "2" ? [product] : products, meta:{total:21}};
  });
  setup();
  const picker = screen.getByRole("combobox", {name:"Producto"});
  fireEvent.focus(picker);
  expect(await screen.findByText("20 de 21")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name:"Cargar más"}));
  fireEvent.click(await screen.findByRole("option", {name:/Arroz/}));
  expect(picker).toHaveValue("Arroz · A");
  expect(api.get).toHaveBeenCalledWith("/products?status=active&search=&page=2&perPage=20");
  fireEvent.focus(picker);
  fireEvent.change(picker, {target:{value:"Arroz & sal"}});
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/products?status=active&search=Arroz%20%26%20sal&page=1&perPage=20"));
});

it("shows 100 invoice cards with presentation, expiry, costs and pinned confirmation", async () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches:true, addEventListener:vi.fn(), removeEventListener:vi.fn() })));
  const correction = {id:"request", versionActual:1, versiones:[{numero:1, lineas:Array.from({length:100}, (_,i) => ({
    id:String(i), productoId:`p-${i}`, productoNombre:`Producto ${i}`, cantidad:6, cantidadPresentacion:2, unidadesPorCaja:3,
    costoTotal:"1.2500", fechaVencimiento:"2099-12-31",
  }))}]} as unknown as SolicitudDetail;
  render(<QueryClientProvider client={new QueryClient()}><IngressWizardDialog open onClose={vi.fn()} correction={correction} /></QueryClientProvider>);
  const cards = screen.getByRole("list", {name:"Registros"});
  expect(within(cards).getAllByRole("listitem")).toHaveLength(100);
  const last = within(cards).getAllByRole("listitem")[99];
  expect(last).toHaveTextContent("Producto 99");
  expect(last).toHaveTextContent("2 × 3 u./caja");
  expect(last).toHaveTextContent("2099-12-31");
  expect(last).toHaveTextContent("1.25");
  expectPinned(screen.getByRole("button", {name:"Enviar corrección"}));
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
});

it("allows clearing and retyping both lot counters and decimal costs", async () => {
  setup();
  await pickProduct();
  for (const label of [/Cantidad/, /Unidades por/]) {
    const field = screen.getByLabelText(label);
    expect(field).toBeRequired();
    fireEvent.change(field, {target:{value:""}});
    expect(field).toHaveValue("");
    expect(field).toBeInvalid();
    fireEvent.change(field, {target:{value:"4"}});
    expect(field).toHaveValue("4");
  }
  fireEvent.click(screen.getByRole("button", {name:"Continuar"}));
  for (const mode of ["total", "unitario"]) {
    if (mode === "unitario") fireEvent.click(screen.getByRole("button", {name:"Costo unitario"}));
    const cost = await screen.findByLabelText(mode === "total" ? "Costo total del lote (Q)" : "Costo por unidad (Q)");
    fireEvent.change(cost, {target:{value:"1.2500"}});
    fireEvent.change(cost, {target:{value:""}});
    expect(cost).toHaveValue(null);
    expect(cost).toBeInvalid();
    fireEvent.change(cost, {target:{value:"0.1250"}});
  }
  fireEvent.click(screen.getByRole("button", {name:"Revisar"}));
  fireEvent.click(await screen.findByRole("button", {name:"Confirmar ingreso"}));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/stock-ingress/batch", expect.objectContaining({
    lineas:[expect.objectContaining({cantidadCajas:4, unidadesPorCaja:4, costoUnitario:"0.1250"})],
  })));
});


it.each([true, false])("moves focus with wizard steps (fine pointer=%s)", async fine => {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query === "(pointer: fine)" && fine })));
  setup();
  await pickProduct();
  expect(fine ? screen.getByLabelText(/Cantidad/) : screen.getByRole("heading", {name:"Detalles del lote"})).toHaveFocus();
  expect(screen.getByText("Lote").previousElementSibling).toHaveAttribute("aria-current", "step");
  fireEvent.change(screen.getByLabelText(/Cantidad/), {target:{value:"2"}});
  fireEvent.click(screen.getByRole("button", {name:"Continuar"}));
  const cost = await screen.findByLabelText("Costo total del lote (Q)");
  expect(fine ? cost : screen.getByRole("heading", {name:"Costos del lote"})).toHaveFocus();
  expect(screen.getByRole("button", {name:"Costo total"})).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", {name:"Costo unitario"}));
  expect(screen.getByRole("button", {name:"Costo unitario"})).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", {name:"Atrás"}));
  fireEvent.click(screen.getByRole("button", {name:"Atrás"}));
  expect(screen.getByRole("heading", {name:"Buscar producto"})).toHaveFocus();
  expect(screen.getByRole("combobox", {name:"Producto"})).not.toHaveFocus();
});

it("returns focus to the search heading after cancelling inline creation", async () => {
  setup();
  await openCreate();
  fireEvent.click(screen.getByRole("button", {name:"Cancelar"}));
  expect(screen.getByRole("heading", {name:"Buscar producto"})).toHaveFocus();
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
});

it("keeps each cost mode's own value instead of showing the other mode's text", async () => {
  setup();
  await pickProduct();
  fireEvent.change(screen.getByLabelText(/Cantidad/), {target:{value:"4"}});
  fireEvent.click(screen.getByRole("button", {name:"Continuar"}));
  fireEvent.change(await screen.findByLabelText("Costo total del lote (Q)"), {target:{value:"100"}});
  fireEvent.click(screen.getByRole("button", {name:"Costo unitario"}));
  expect(screen.getByLabelText("Costo por unidad (Q)")).toHaveDisplayValue("");
  fireEvent.click(screen.getByRole("button", {name:"Costo total"}));
  expect(screen.getByLabelText("Costo total del lote (Q)")).toHaveDisplayValue("100");
});
