import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import Inventario from "./Inventario";
vi.mock("@/components/ingress/IngressWizardDialog", () => ({ IngressWizardDialog: () => null }));
vi.mock("@/components/inventory/LotPanel", () => ({ LotPanel: ({ product }: { product: {nombre:string} }) => <div>Lotes de {product.nombre}</div> }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); useAuthStore.setState({ user: null }); });
const product = { id: "first", nombre: "Primer producto", codigo: "P-1", activo: true, stockActual: 7, stockMinimo: 1, unidadBase: "unidad", idCategoria: "11111111-1111-4111-8111-111111111111" };
function show(rol: "ADMIN" | "OPERATOR" | "VIEWER" = "ADMIN") {
  useAuthStore.setState({ user: { id: "user", nombre: "Ana", email: "ana@test.dev", rol } });
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Routes><Route path="/" element={<Inventario />} /><Route path="/kardex/:id" element={<div>Detalle Kardex</div>} /></Routes></MemoryRouter></QueryClientProvider>);
}
function mockProducts(row = product, total = 1) {
  return vi.spyOn(api, "get").mockImplementation(async path => path === "/categories" ? { data: [{id:product.idCategoria, nombre:"Alimentos"}] } : {
    data: [{...row, ...(path.includes("page=2") ? {id:"second", nombre:"Segundo producto"} : {})}], meta: {total},
  });
}
it("keeps phone stock and the action trigger visible, pages and resets for filters", async () => {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const get = mockProducts(product, 51);
  show();
  const action = await screen.findByRole("button", {name:"Acciones de Primer producto"});
  expect(action.closest("details")).toBeNull();
  expect(action).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11");
  expect(screen.getByText("7").closest("details")).toBeNull();
  expect(screen.getByText("Normal").closest("details")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"Siguiente"}));
  expect(await screen.findByText("Segundo producto")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name:"Bajo stock"}));
  await waitFor(() => expect(get).toHaveBeenCalledWith("/products?q=&page=1&perPage=50&status=low"));
  fireEvent.click(screen.getByRole("button", {name:"Nuevo producto"}));
  expect(screen.getByRole("dialog").querySelectorAll("form")).toHaveLength(1);
  expect(screen.getByRole("button", {name:"Crear producto"}).closest("form")).toContainElement(screen.getByLabelText("Stock mínimo (alerta)"));
});
it.each(["ADMIN", "OPERATOR", "VIEWER"] as const)("shows only allowed menu items for %s and opens lot details", async rol => {
  mockProducts({...product, stockActual:0});
  show(rol);
  await userEvent.click(await screen.findByRole("button", {name:"Acciones de Primer producto"}));
  const labels = screen.getAllByRole("menuitem").map(item => item.textContent);
  expect(labels).toEqual(["Ver lotes", "Kardex", ...(rol !== "VIEWER" ? ["Editar"] : []), ...(rol === "ADMIN" ? ["Desactivar"] : [])]);
  expect(screen.queryByRole("button", {name:"Editar"})).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("menuitem", {name:"Ver lotes"}));
  expect(await screen.findByText("Lotes de Primer producto")).toBeInTheDocument();
});
it.each(["ADMIN", "OPERATOR", "VIEWER"] as const)("restricts reactivation for %s", async rol => {
  const get = mockProducts({...product, activo:false, stockActual:0});
  const patch = vi.spyOn(api, "patch").mockResolvedValue({data:{}});
  show(rol);
  await screen.findByText("Primer producto");
  fireEvent.click(screen.getByRole("button", {name:"Inactivos"}));
  await waitFor(() => expect(get).toHaveBeenCalledWith("/products?q=&page=1&perPage=50&status=inactive"));
  await userEvent.click(await screen.findByRole("button", {name:"Acciones de Primer producto"}));
  expect(screen.queryByRole("menuitem", {name:"Desactivar"})).not.toBeInTheDocument();
  if (rol === "ADMIN") {
    await userEvent.click(screen.getByRole("menuitem", {name:"Reactivar"}));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/products/first", {activo:true}));
  } else expect(screen.queryByRole("menuitem", {name:"Reactivar"})).not.toBeInTheDocument();
});
it("navigates to Kardex and disables deactivation for stocked products", async () => {
  mockProducts(); show();
  await userEvent.click(await screen.findByRole("button", {name:"Acciones de Primer producto"}));
  expect(screen.queryByRole("menuitem", {name:"Desactivar"})).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("menuitem", {name:"Kardex"}));
  expect(screen.getByText("Detalle Kardex")).toBeInTheDocument();
});
it.each([[0,"Sin stock"], [1,"Bajo stock"], [7,"Normal"]] as const)("keeps %s stock chips on one line", async (stockActual, label) => {
  mockProducts({...product, stockActual}); show();
  expect(await screen.findByText(label, {selector:"span"})).toHaveClass("whitespace-nowrap");
});
it.each([false,true])("requires product fields and lets stock minimum clear and retype (edit: %s)", async edit => {
  mockProducts(); show();
  await screen.findByText("Primer producto");
  if (edit) {
    await userEvent.click(screen.getByRole("button", {name:"Acciones de Primer producto"}));
    await userEvent.click(screen.getByRole("menuitem", {name:"Editar"}));
  } else fireEvent.click(screen.getByRole("button", {name:"Nuevo producto"}));
  await screen.findByRole("dialog");
  for (const label of [edit ? "Nombre" : "Nombre del producto", "Categoría", "Unidad base", ...(edit ? [] : ["Código"])]) expect(screen.getByLabelText(label)).toBeRequired();
  const field = screen.getByLabelText(edit ? "Stock mínimo" : "Stock mínimo (alerta)");
  expect(field).toBeRequired();
  expect(field).toHaveAttribute("inputmode", "numeric");
  fireEvent.change(field, {target:{value:""}});
  expect(field).toHaveValue("");
  expect(field).toBeInvalid();
  fireEvent.change(field, {target:{value:"12"}});
  expect(field).toHaveValue("12");
  expect(field).toBeValid();
});

it.each(["page", "status", "search"])("retains products while refreshing the %s", async change => {
  let pending = false;
  const get = vi.spyOn(api, "get").mockImplementation(async path => {
    if (path === "/categories") return {data:[]};
    if (pending) return new Promise<never>(() => {});
    return {data:[product], meta:{total:51}};
  });
  show();
  await screen.findByText("Primer producto");
  pending = true;
  if (change === "page") fireEvent.click(screen.getByRole("button", {name:"Siguiente"}));
  else if (change === "status") fireEvent.click(screen.getByRole("button", {name:"Bajo stock"}));
  else fireEvent.change(screen.getByPlaceholderText(/Buscar/), {target:{value:"Arroz"}});
  const query = change === "page" ? "page=2" : change === "status" ? "status=low" : "q=Arroz";
  await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringContaining(query)));
  expect(screen.getByText("Primer producto")).toBeVisible();
  expect(screen.getByRole("table")).toHaveAttribute("aria-busy", "true");
});

it("restores filters from the URL, sorts on the server and opens linked lots", async () => {
  const get = mockProducts(product, 51);
  useAuthStore.setState({ user: { id: "user", nombre: "Ana", email: "ana@test.dev", rol: "ADMIN" } });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={["/?q=Primer&estado=low&lotes=first"]}><Inventario /></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText("Lotes de Primer producto")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Buscar producto" })).toHaveValue("Primer");
  expect(screen.getByRole("button", { name: "Bajo stock" })).toHaveAttribute("aria-pressed", "true");
  expect(get).toHaveBeenCalledWith("/products?q=Primer&page=1&perPage=50&status=low");
  fireEvent.click(screen.getByRole("button", { name: /^Stock/ }));
  await waitFor(() => expect(get).toHaveBeenCalledWith("/products?q=Primer&page=1&perPage=50&status=low&sort=stock&order=asc"));
  fireEvent.click(screen.getByRole("button", { name: /^Stock/ }));
  await waitFor(() => expect(get).toHaveBeenCalledWith("/products?q=Primer&page=1&perPage=50&status=low&sort=stock&order=desc"));
});
