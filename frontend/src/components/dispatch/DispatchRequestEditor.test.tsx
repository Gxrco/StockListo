import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { DispatchRequestEditor } from "./DispatchRequestEditor";
import { api } from "@/lib/api";
import type { SolicitudDetail } from "@/components/solicitudes/types";

vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), api: { get: vi.fn(), post: vi.fn() } }));
vi.mock("@/components/ui/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

it("pins correction submission, pages and searches products, and adds a later-page product", async () => {
  const request = { id:"request", destino:"Clínica", versionActual:1, versiones:[{numero:1, lineas:[{
    productoId:"p", productoNombre:"Arroz", grupo:0, cantidad:6, cantidadSolicitada:2, unidadPresentacion:"caja",
  }]}]} as unknown as SolicitudDetail;
  vi.mocked(api.get).mockImplementation(async path => {
    const params = new URLSearchParams(path.split("?")[1]);
    const data = params.get("page") === "2" ? [{id:"later", nombre:"Último producto"}]
      : Array.from({length:20}, (_,i) => ({id:`p-${i}`, nombre:`Producto ${i}`}));
    return {data, meta:{total:21}};
  });
  vi.mocked(api.post).mockResolvedValue({data:{}});
  render(<QueryClientProvider client={new QueryClient()}><DispatchRequestEditor request={request} onClose={vi.fn()} /></QueryClientProvider>);
  const submit = screen.getByRole("button", {name:"Enviar corrección"});
  const footer = submit.closest('[class*="safe-area-inset-bottom"]');
  expect(footer).toHaveClass("shrink-0");
  expect(footer?.closest(".overflow-y-auto")).toBeNull();
  expect(submit.closest("form")).toContainElement(screen.getByLabelText("Destino"));
  expect(screen.getByLabelText("Cantidad de Arroz")).toHaveAttribute("inputmode", "numeric");
  fireEvent.focus(screen.getByRole("combobox", {name:"Producto para agregar"}));
  fireEvent.click(await screen.findByRole("button", {name:"Cargar más"}));
  fireEvent.click(await screen.findByRole("option", {name:"Último producto"}));
  expect(api.get).toHaveBeenCalledWith("/products?status=active&search=&page=2&perPage=20");
  fireEvent.click(screen.getByRole("button", {name:"Agregar línea"}));
  expect(screen.getByLabelText("Cantidad de Último producto")).toHaveValue("1");
  fireEvent.change(screen.getByLabelText("Cantidad de Último producto"), {target:{value:"7"}});
  fireEvent.focus(screen.getByRole("combobox", {name:"Producto para agregar"}));
  fireEvent.change(screen.getByRole("combobox", {name:"Producto para agregar"}), {target:{value:"aceite & sal"}});
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/products?status=active&search=aceite%20%26%20sal&page=1&perPage=20"));
  fireEvent.blur(screen.getByRole("combobox", {name:"Producto para agregar"}));
  fireEvent.click(submit);
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/solicitudes/request/versiones", {
    destino:"Clínica", observaciones:null, comentario:null,
    lineas:[{productoId:"p", cantidad:2, unit:"caja"}, {productoId:"later", cantidad:7, unit:"unidad"}],
  }));
});


it("keeps a cleared correction quantity empty and disables submission until valid", () => {
  vi.mocked(api.post).mockClear();
  const request = { id: "request", destino: "Clínica", versionActual: 1, versiones: [{ numero: 1, lineas: [
    { productoId: "p", productoNombre: "Arroz", grupo: 0, cantidad: 6 },
  ] }] } as unknown as SolicitudDetail;
  render(<QueryClientProvider client={new QueryClient()}><DispatchRequestEditor request={request} onClose={vi.fn()} /></QueryClientProvider>);
  const quantity = screen.getByLabelText("Cantidad de Arroz");
  const submit = screen.getByRole("button", { name: "Enviar corrección" });
  for (const value of ["", "0", "-1", "1.5"]) {
    fireEvent.change(quantity, { target: { value } });
    expect(quantity).toHaveValue(value);
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest("form")!);
  }
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.change(quantity, { target: { value: "3" } });
  expect(submit).toBeEnabled();
});
