import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IngressWizardDialog } from "./IngressWizardDialog";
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
async function addLine(cost: string) {
  fireEvent.click(await screen.findByRole("button", {name:/Arroz/}));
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
    return {data:[product]};
  });
  vi.mocked(api.post).mockResolvedValue({data:{}});
});

describe("batch ingress wizard", () => {
  it.each(["total", "unitario"])("preserves %s cost strings and validates empty costs", async mode => {
    setup();
    fireEvent.click(await screen.findByRole("button", {name:/Arroz/}));
    fireEvent.change(screen.getByLabelText(/Cantidad/), {target:{value:"3"}});
    fireEvent.click(screen.getByRole("button", {name:"Continuar"}));
    fireEvent.click(await screen.findByRole("button", {name:"Revisar"}));
    expect(await screen.findByText("Ingresa un costo válido mayor a 0")).toBeVisible();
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
    fireEvent.click(await screen.findByRole("button", {name:/Arroz/}));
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
      ({data: path === "/categories" ? [{id:"cat-1", nombre:"Alimentos"}] : []}));
    fireEvent.change(screen.getByPlaceholderText("Nombre o código del producto..."), {target:{value:"Nuevo"}});
    fireEvent.click(await screen.findByRole("button", {name:"Crear producto"}));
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
      ({data: path === "/categories" ? [{id:"cat-1", nombre:"Alimentos"}] : []}));
    vi.mocked(api.post).mockRejectedValueOnce(new ApiError({
      type:"rate_limited", status:429, title:"Límite", detail:"Intenta más tarde",
    })).mockResolvedValueOnce({data:product});
    setup();
    fireEvent.click(await screen.findByRole("button", {name:"Crear producto"}));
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
