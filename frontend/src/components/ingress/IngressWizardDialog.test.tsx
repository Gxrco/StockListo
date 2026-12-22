import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import { IngressWizardDialog } from "./IngressWizardDialog";
import type { SolicitudDetail } from "@/components/solicitudes/types";
import { api, ApiError } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";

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
const form = () => screen.getByRole("region", {name:/^(Agregar|Editar) producto$/});
const table = () => screen.getByRole("region", {name:"Productos de la factura"});
const openLine = () => fireEvent.click(screen.getByRole("button", {name:"Agregar producto"}));
const save = () => fireEvent.click(screen.getByRole("button", {name:/^(Agregar a la factura|Guardar cambios)$/}));
async function pickProduct() {
  if (!screen.queryByRole("combobox", {name:"Producto"})) openLine();
  fireEvent.click(screen.getByRole("combobox", {name:"Producto"}));
  fireEvent.click(await screen.findByRole("option", {name:/Arroz/}));
  // Choosing a product moves focus on the next tick.
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
}
async function openCreate() {
  if (!screen.queryByRole("combobox", {name:"Producto"})) openLine();
  const picker = screen.getByRole("combobox", {name:"Producto"});
  fireEvent.click(picker);
  fireEvent.change(picker, {target:{value:"Nuevo"}});
  expect(await screen.findByText("¿No encuentras el producto?")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"Crear nuevo producto"}));
}
function fill(cost: string, cantidad = "2", unidades = "3") {
  fireEvent.change(screen.getByLabelText(/Cantidad/), {target:{value:cantidad}});
  fireEvent.change(screen.getByLabelText(/Unidades por/), {target:{value:unidades}});
  fireEvent.change(screen.getByLabelText("Costo total del lote (Q)"), {target:{value:cost}});
}
async function addLine(cost: string) {
  await pickProduct();
  fill(cost);
  save();
}
const inlineProduct = async () => {
  fireEvent.change(screen.getByLabelText("Código"), {target:{value:"N"}});
  fireEvent.change(screen.getByLabelText("Nombre del producto"), {target:{value:"Nuevo"}});
  fireEvent.change(await screen.findByLabelText("Categoría"), {target:{value:"cat-1"}});
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path === "/categories") return {data:[{id:"cat-1", nombre:"Alimentos"}]};
    if (path === "/suppliers") return {data:[{id:"supplier-1", nombre:"Proveedor"}]};
    return path.includes("search=Nuevo") ? {data:[], meta:{total:0}} : {data:[product], meta:{total:1}};
  });
  vi.mocked(api.post).mockResolvedValue({data:{}});
});

afterEach(() => { vi.unstubAllGlobals(); useAuthStore.setState({user:null}); });

describe("ingress invoice", () => {
  it.each(["total", "unitario"])("preserves %s cost strings and rejects an empty or zero cost", async mode => {
    setup();
    await pickProduct();
    fireEvent.change(screen.getByLabelText(/Cantidad/), {target:{value:"3"}});
    if (mode === "unitario") fireEvent.click(screen.getByRole("button", {name:"Usar costo por unidad"}));
    const cost = screen.getByLabelText(mode === "total" ? "Costo total del lote (Q)" : "Costo por unidad (Q)");
    expect(cost).toBeRequired();
    expect(cost).toBeInvalid();
    expect(cost).toHaveAttribute("inputmode", "decimal");
    fireEvent.change(cost, {target:{value:"0"}});
    save();
    expect(screen.getByText("Ingresa un costo válido mayor a 0")).toBeInTheDocument();
    fireEvent.change(cost, {target:{value:"2.1250"}});
    save();
    fireEvent.click(screen.getByRole("button", {name:"Confirmar ingreso"}));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    const body = vi.mocked(api.post).mock.calls[0][1] as {lineas: Record<string, unknown>[]};
    expect(body.lineas[0][mode === "total" ? "costoTotal" : "costoUnitario"]).toBe("2.1250");
    expect(body.lineas[0]).not.toHaveProperty(mode === "total" ? "costoUnitario" : "costoTotal");
  });

  it("adds, edits and removes lines, and sends one invoice with decimal strings", async () => {
    const close = setup();
    fireEvent.change(screen.getByLabelText("N° Factura"), {target:{value:"INV-1"}});
    await screen.findByRole("option", {name:"Proveedor"});
    fireEvent.change(screen.getByLabelText("Proveedor"), {target:{value:"supplier-1"}});
    await addLine("0.10");
    await addLine("0.20");
    expect(screen.queryByRole("combobox", {name:"Producto"})).not.toBeInTheDocument();
    const data = screen.getByRole("region", {name:"Datos de la factura"});
    expect(within(data).getByLabelText("N° Factura")).toHaveValue("INV-1");
    expect(screen.getByRole("heading", {name:"Productos de la factura (2)"})).toBeInTheDocument();
    expect(screen.getByText(/Total factura:/)).toHaveTextContent("0.30");
    fireEvent.click(within(table()).getAllByRole("button", {name:"Editar"})[0]);
    expect(within(form()).getByRole("heading", {name:"Editar producto"})).toBeInTheDocument();
    expect(screen.getByRole("combobox", {name:"Producto"})).toBeInTheDocument();
    expect(screen.getByLabelText("Costo total del lote (Q)")).toHaveDisplayValue("0.10");
    expect(screen.queryByRole("button", {name:"Confirmar ingreso"})).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Costo total del lote (Q)"), {target:{value:"0.40"}});
    save();
    fireEvent.click(within(table()).getAllByRole("button", {name:"Quitar"})[1]);
    fireEvent.click(screen.getByRole("button", {name:"Confirmar ingreso"}));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledWith("/stock-ingress/batch", {
      header:{numeroFactura:"INV-1", proveedorId:"supplier-1", fecha:null},
      lineas:[{productoId:product.id, cantidadCajas:2, unidadesPorCaja:3,
        costoTotal:"0.40", fechaVencimiento:null, descripcion:null}],
    });
  });

  it("opens on the invoice and adds each product on its own screen", async () => {
    setup();
    expect(screen.getByLabelText("N° Factura")).toBeInTheDocument();
    expect(screen.getByText("Esta factura aún no tiene productos")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", {name:"Producto"})).not.toBeInTheDocument();
    expect(screen.getByRole("button", {name:"Confirmar ingreso"})).toBeDisabled();
    openLine();
    expect(screen.queryByLabelText("N° Factura")).not.toBeInTheDocument();
    for (const label of [/Cantidad/, "Fecha de vencimiento", "Costo total del lote (Q)"]) expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name:"Agregar a la factura"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name:"Volver a la factura"}));
    await pickProduct();
    fireEvent.click(screen.getByRole("button", {name:"Agregar nota"}));
    fireEvent.change(screen.getByLabelText("Descripción"), {target:{value:"Frágil"}});
    fill("1");
    save();
    expect(within(table()).getByText("Arroz")).toBeInTheDocument();
    expect(screen.getByRole("button", {name:"Confirmar ingreso"})).toBeEnabled();
    await waitFor(() => expect(screen.getByRole("heading", {name:"Productos de la factura (1)"})).toHaveFocus());
    fireEvent.click(within(table()).getByRole("button", {name:"Editar"}));
    expect(screen.getByLabelText("Descripción")).toHaveValue("Frágil");
    expect(screen.queryByRole("button", {name:"Guardar y agregar otro"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name:"Cancelar"}));
    fireEvent.click(within(table()).getByRole("button", {name:"Quitar"}));
    expect(screen.getByText("Esta factura aún no tiene productos")).toBeInTheDocument();
  });

  it("saves and stays to add another, and cancelling drops only the current one", async () => {
    setup();
    await pickProduct();
    const another = () => fireEvent.click(screen.getByRole("button", {name:"Guardar y agregar otro"}));
    fill("0");
    another();
    expect(screen.getByText("Ingresa un costo válido mayor a 0")).toBeInTheDocument();
    fill("1");
    another();
    expect(screen.getByRole("combobox", {name:"Producto"})).toHaveValue("");
    expect(screen.getByText(/^1 producto/)).toBeInTheDocument();
    await pickProduct();
    fireEvent.click(screen.getByRole("button", {name:"Cancelar"}));
    expect(screen.getByRole("heading", {name:"Productos de la factura (1)"})).toBeInTheDocument();
    await pickProduct();
    expect(screen.getByLabelText(/Cantidad/)).toHaveValue("");
    // A rejected "add another" must not leak into the next plain save.
    fill("0");
    another();
    fill("2");
    save();
    expect(screen.getByRole("heading", {name:"Productos de la factura (2)"})).toBeInTheDocument();
  });

  it("creates a product inline, keeps the line in progress and submits it", async () => {
    setup();
    await addLine("1.10");
    await pickProduct();
    fireEvent.change(screen.getByLabelText(/Cantidad/), {target:{value:"7"}});
    await openCreate();
    await inlineProduct();
    expect(screen.getByLabelText("Unidad base").tagName).toBe("SELECT");
    vi.mocked(api.post).mockResolvedValueOnce({data:{...product, id:"new-product", nombre:"Nuevo"}});
    fireEvent.click(screen.getByRole("button", {name:"Crear y seleccionar"}));
    expect(await screen.findByLabelText(/Cantidad/)).toHaveValue("7");
    fireEvent.change(screen.getByLabelText("Costo total del lote (Q)"), {target:{value:"3.30"}});
    save();
    fireEvent.click(screen.getByRole("button", {name:"Confirmar ingreso"}));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/stock-ingress/batch", expect.anything()));
    const body = vi.mocked(api.post).mock.calls.at(-1)?.[1] as {lineas: {productoId: string}[]};
    expect(body.lineas.map(l => l.productoId)).toEqual(["product-1", "new-product"]);
  });

  it("surfaces RFC 7807 details when a product cannot be created", async () => {
    vi.mocked(api.post).mockRejectedValueOnce(new ApiError({
      type:"rate_limited", status:429, title:"Límite", detail:"Intenta más tarde",
    })).mockResolvedValueOnce({data:product});
    setup();
    await openCreate();
    await inlineProduct();
    fireEvent.click(screen.getByRole("button", {name:"Crear y seleccionar"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Intenta más tarde");
    fireEvent.click(screen.getByRole("button", {name:"Crear y seleccionar"}));
    expect(await screen.findByRole("combobox", {name:"Producto"})).toHaveValue("Arroz · A");
    expect(api.post).toHaveBeenLastCalledWith("/products", {
      codigo:"N", nombre:"Nuevo", idCategoria:"cat-1", unidadBase:"unidad", stockMinimo:0,
    });
  });
});

describe("closing the invoice", () => {
  it("closes at once when nothing was written", () => {
    const close = setup();
    fireEvent.keyDown(screen.getByRole("dialog"), {key:"Escape"});
    expect(close).toHaveBeenCalledOnce();
  });

  it.each(["Escape", "Cerrar", "Cancelar"])("asks before discarding lines (%s)", async way => {
    const close = setup();
    await addLine("1");
    if (way === "Escape") fireEvent.keyDown(screen.getByRole("dialog"), {key:"Escape"});
    else fireEvent.click(screen.getByRole("button", {name:way}));
    const ask = await screen.findByRole("dialog", {name:"¿Descartar la factura?"});
    expect(ask).toHaveAccessibleDescription(/1 producto/);
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", {name:"Seguir editando"}));
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByText(/^1 producto/)).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("dialog", {name:"Nuevo ingreso de productos"}), {key:"Escape"});
    fireEvent.click(await screen.findByRole("button", {name:"Descartar"}));
    expect(close).toHaveBeenCalledOnce();
  });
});

it("names the outcome before sending when the operator needs authorization", async () => {
  useAuthStore.setState({user:{id:"o", nombre:"Olga", email:"o@test.dev", rol:"OPERATOR",
    autorizaciones:{ingresoOperador:true, despacho:true, umbralUnidades:1, umbralMonto:"1"}}});
  setup();
  await addLine("1");
  expect(screen.getByRole("button", {name:"Enviar a autorización"})).toBeEnabled();
  expect(screen.getByText(/Un administrador debe aprobar este ingreso/)).toBeInTheDocument();
});

function expectPinned(button: HTMLElement) {
  const footer = button.closest('[class*="safe-area-inset-bottom"]');
  expect(footer).toHaveClass("shrink-0");
  expect(footer?.closest(".overflow-y-auto")).toBeNull();
}

it("continues past the first product page and sends server-side searches", async () => {
  const products = Array.from({length:20}, (_,i) => ({...product, id:`p-${i}`, nombre:`Producto ${i}`}));
  vi.mocked(api.get).mockImplementation(async path => {
    if (!path.startsWith("/products?")) return {data:[]};
    const params = new URLSearchParams(path.split("?")[1]);
    return {data: params.get("page") === "2" ? [product] : products, meta:{total:21}};
  });
  setup();
  openLine();
  const picker = screen.getByRole("combobox", {name:"Producto"});
  fireEvent.click(picker);
  expect(await screen.findByText("20 de 21")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name:"Cargar más"}));
  fireEvent.click(await screen.findByRole("option", {name:/Arroz/}));
  expect(picker).toHaveValue("Arroz · A");
  await waitFor(() => expect(screen.getByRole("heading", {name:"Agregar producto"})).toHaveFocus());
  expect(api.get).toHaveBeenCalledWith("/products?status=active&search=&page=2&perPage=20");
  fireEvent.click(picker);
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
  expect(last).toHaveTextContent("31 dic 2099");
  expect(last).toHaveTextContent("1.25");
  expectPinned(screen.getByRole("button", {name:"Enviar corrección"}));
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
});

it("allows clearing and retyping both counters and costs, keeping each cost mode's own value", async () => {
  setup();
  await pickProduct();
  for (const label of [/Cantidad/, /Unidades por/]) {
    const field = screen.getByLabelText(label);
    expect(field).toBeRequired();
    expect(field).toHaveAttribute("inputmode", "numeric");
    fireEvent.change(field, {target:{value:"5"}});
    fireEvent.change(field, {target:{value:""}});
    expect(field).toHaveValue("");
    expect(field).toBeInvalid();
    fireEvent.change(field, {target:{value:"4"}});
    expect(field).toHaveValue("4");
  }
  fireEvent.change(screen.getByLabelText("Costo total del lote (Q)"), {target:{value:"100"}});
  expect(screen.getByText(/16 unidades/)).toHaveTextContent("6.25");
  fireEvent.click(screen.getByRole("button", {name:"Usar costo por unidad"}));
  expect(screen.getByLabelText("Costo por unidad (Q)")).toHaveDisplayValue("");
  fireEvent.click(screen.getByRole("button", {name:"Usar costo total"}));
  expect(screen.getByLabelText("Costo total del lote (Q)")).toHaveDisplayValue("100");
});

it.each([true, false])("moves focus into the product form when it opens (fine pointer=%s)", async fine => {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query === "(pointer: fine)" && fine, addEventListener:vi.fn(), removeEventListener:vi.fn() })));
  setup();
  openLine();
  expect(fine ? screen.getByRole("combobox", {name:"Producto"}) : screen.getByRole("heading", {name:"Agregar producto"})).toHaveFocus();
});

it("closes an open product list with Escape without touching the invoice", async () => {
  const close = setup();
  await addLine("1");
  openLine();
  const picker = screen.getByRole("combobox", {name:"Producto"});
  picker.focus();
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  fireEvent.change(picker, {target:{value:"Arr"}});
  await screen.findByRole("option", {name:/Arroz/});
  expect(picker).toHaveValue("Arr");
  fireEvent.keyDown(picker, {key:"Escape"});
  await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
  expect(screen.queryByRole("dialog", {name:"¿Descartar la factura?"})).not.toBeInTheDocument();
  expect(close).not.toHaveBeenCalled();
});

it("starts quick, and Ayuda explains each step without losing what was typed", async () => {
  setup();
  await pickProduct();
  fill("90", "3", "2");
  expect(screen.queryByText("¿Cuánto llegó?")).not.toBeInTheDocument();
  const quantity = screen.getByLabelText(/Cantidad/);
  fireEvent.click(screen.getByRole("button", {name:"Ayuda"}));
  for (const title of ["¿Qué llegó?", "¿Cuánto llegó?", "¿Cuánto costó?", "Datos del lote"]) expect(screen.getByText(title)).toBeInTheDocument();
  expect(screen.getByLabelText(/Cantidad/)).toBe(quantity);
  expect(screen.getByLabelText("Costo total del lote (Q)")).toHaveDisplayValue("90");
  fireEvent.click(screen.getByRole("button", {name:"Guardar y agregar otro"}));
  expect(screen.getByText("¿Qué llegó?")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name:"Ocultar ayuda"}));
  expect(screen.queryByText("¿Qué llegó?")).not.toBeInTheDocument();
});
