import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import { useCartStore } from "@/stores/cartStore";
import Despacho from "./Despacho";
vi.mock("@/components/dispatch/ProductDispatchDialog", () => ({ ProductDispatchDialog: () => null }));
vi.mock("@/components/dispatch/CartDrawer", () => ({ CartDrawer: () => null }));
beforeEach(() => { localStorage.clear(); useAuthStore.setState({ user: null }); });
afterEach(() => vi.restoreAllMocks());
it.each(["table", "cards"])("shows loaded and total products, continues and resets on search (%s)", async view => {
  localStorage.setItem("stocklisto-dispatch-view", view);
  useAuthStore.setState({ user: null });
  const get = vi.spyOn(api, "get").mockImplementation(async path => {
    if (path === "/categories") return { data: [] };
    const params = new URLSearchParams(path.split("?")[1]);
    const second = params.get("page") === "2";
    return { data: [{ id: second ? "2" : "1", nombre: second ? "Segundo producto" : "Primer producto", stockActual: 10, stockMinimo: 0 }], meta: { pages: 2, total: 2 } };
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Despacho /></QueryClientProvider>);
  expect(await screen.findByText("1 de 2")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cargar más" }));
  expect(await screen.findByText("Segundo producto")).toBeInTheDocument();
  expect(screen.getByText("Primer producto")).toBeInTheDocument();
  expect(screen.getByText("2 de 2")).toBeInTheDocument();
  expect(screen.queryByText("Cargar más")).not.toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText("Buscar producto..."), { target: { value: "maíz" } });
  await waitFor(() => expect(get).toHaveBeenCalledWith("/products?status=available&search=ma%C3%ADz&page=1&perPage=50"));
  await waitFor(() => expect(screen.queryByText("Segundo producto")).not.toBeInTheDocument());
});


it.each(["table", "cards"])("defaults to available and disables out-of-stock products when included (%s)", async view => {
  localStorage.setItem("stocklisto-dispatch-view", view);
  const get = vi.spyOn(api, "get").mockImplementation(async path => {
    if (path === "/categories") return { data: [{ id: "cat", nombre: "Alimentos" }] };
    const params = new URLSearchParams(path.split("?")[1]);
    const available = { id: "1", codigo: "A", nombre: "Arroz", stockActual: 10, stockMinimo: 0, costoPromedioPonderado: "1.25", categoria: { nombre: "Alimentos" } };
    return { data: params.get("status") === "available" ? [available] : [available, { ...available, id: "2", codigo: "S", nombre: "Sal", stockActual: 0 }], meta: { pages: 1, total: params.get("status") === "available" ? 1 : 2 } };
  });
  render(<QueryClientProvider client={new QueryClient()}><Despacho /></QueryClientProvider>);
  expect(await screen.findByText("Arroz")).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith("/products?status=available&search=&page=1&perPage=50");
  expect(screen.getByRole("checkbox", { name: "Mostrar sin stock" })).not.toBeChecked();
  expect(screen.queryByText("Sal")).not.toBeInTheDocument();
  if (view === "table") {
    for (const name of ["Código", "Producto", "Categoría", "Stock", "Costo prom.", "Acción"]) expect(screen.getByRole("columnheader", { name: new RegExp(name) })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Agregar Arroz" })).toBeEnabled();
  }
  fireEvent.click(screen.getByRole("checkbox", { name: "Mostrar sin stock" }));
  await screen.findByText("Sal");
  expect(get).toHaveBeenCalledWith("/products?status=active&search=&page=1&perPage=50");
  expect(screen.getByRole("button", { name: view === "table" ? "Agregar Sal" : /Sal/ })).toBeDisabled();
  fireEvent.change(screen.getByRole("combobox", { name: "Filtrar por categoría" }), { target: { value: "cat" } });
  await waitFor(() => expect(get).toHaveBeenCalledWith("/products?status=active&search=&page=1&perPage=50&category=cat"));
  fireEvent.click(screen.getByRole("checkbox", { name: "Mostrar sin stock" }));
  await waitFor(() => expect(get).toHaveBeenCalledWith("/products?status=available&search=&page=1&perPage=50&category=cat"));
  await waitFor(() => expect(screen.queryByText("Sal")).not.toBeInTheDocument());
});

it("persists Tabla / Tarjetas across mounts", async () => {
  vi.spyOn(api, "get").mockImplementation(async path => path === "/categories" ? { data: [] } : { data: [], meta: { pages: 1, total: 0 } });
  const mount = () => render(<QueryClientProvider client={new QueryClient()}><Despacho /></QueryClientProvider>);
  const first = mount();
  expect(screen.getByRole("radio", { name: "Tabla" })).toHaveAttribute("aria-checked", "true");
  fireEvent.click(screen.getByRole("radio", { name: "Tarjetas" }));
  expect(localStorage.getItem("stocklisto-dispatch-view")).toBe("cards");
  first.unmount();
  const second = mount();
  expect(screen.getByRole("radio", { name: "Tarjetas" })).toHaveAttribute("aria-checked", "true");
  fireEvent.click(screen.getByRole("radio", { name: "Tabla" }));
  expect(localStorage.getItem("stocklisto-dispatch-view")).toBe("table");
  second.unmount();
  mount();
  expect(screen.getByRole("radio", { name: "Tabla" })).toHaveAttribute("aria-checked", "true");
});

it("allows switching views when localStorage is unavailable", () => {
  vi.spyOn(api, "get").mockImplementation(async path => path === "/categories" ? { data: [] } : { data: [], meta: { pages: 1, total: 0 } });
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Storage blocked"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage blocked"); });
  render(<QueryClientProvider client={new QueryClient()}><Despacho /></QueryClientProvider>);
  expect(screen.getByRole("radio", { name: "Tabla" })).toHaveAttribute("aria-checked", "true");
  fireEvent.click(screen.getByRole("radio", { name: "Tarjetas" }));
  expect(screen.getByRole("radio", { name: "Tarjetas" })).toHaveAttribute("aria-checked", "true");
});

it("places search, category and right-aligned view controls above the stock checkbox", async () => {
  vi.spyOn(api, "get").mockImplementation(async path => path === "/categories" ? { data: [] } : { data: [], meta: { pages: 1, total: 0 } });
  render(<QueryClientProvider client={new QueryClient()}><Despacho /></QueryClientProvider>);
  const search = screen.getByRole("textbox", { name: "Buscar producto" });
  const category = screen.getByRole("combobox", { name: "Filtrar por categoría" });
  const view = screen.getByRole("radiogroup", { name: "Vista de productos" });
  const checkbox = screen.getByRole("checkbox", { name: "Mostrar sin stock" });
  expect(search.compareDocumentPosition(category) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(category.compareDocumentPosition(view) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(view.compareDocumentPosition(checkbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(view.parentElement).toHaveClass("ml-auto");
  expect(view.parentElement?.parentElement).toHaveClass("flex-wrap");
  expect(checkbox.parentElement?.parentElement).toBe(view.parentElement?.parentElement?.parentElement);
  await screen.findByText("Sin productos disponibles");
});

it.each(["table", "cards"])("retains visible products while a category is loading (%s)", async view => {
  localStorage.setItem("stocklisto-dispatch-view", view);
  const get = vi.spyOn(api, "get").mockImplementation(async path => {
    if (path === "/categories") return {data:[{id:"cat", nombre:"Alimentos"}]};
    if (path.includes("category=")) return new Promise<never>(() => {});
    return {data:[{id:"p", nombre:"Arroz", codigo:"A", stockActual:10, stockMinimo:0, costoPromedioPonderado:"1.25"}], meta:{pages:1, total:1}};
  });
  render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><Despacho /></QueryClientProvider>);
  await screen.findByText("Arroz");
  fireEvent.change(screen.getByRole("combobox", {name:"Filtrar por categoría"}), {target:{value:"cat"}});
  await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringContaining("category=cat")));
  expect(screen.getByText("Arroz")).toBeVisible();
  expect(screen.getByText("Arroz").closest('[aria-busy="true"]')).not.toBeNull();
});

it.each(["table", "cards"])("marks products already in the cart, summing their lines (%s)", async view => {
  localStorage.setItem("stocklisto-dispatch-view", view);
  const line = { productoId: "p", productoNombre: "Arroz", unit: "unidad", expiresAt: 0, lotes: [] };
  useCartStore.setState({ cartId: "cart", items: [{ ...line, lineId: "1", cantidad: 2 }, { ...line, lineId: "2", cantidad: 3 }] });
  const product = { codigo: "A", stockActual: 10, stockMinimo: 0, costoPromedioPonderado: "1" };
  vi.spyOn(api, "get").mockImplementation(async path => path === "/categories" ? { data: [] } : { data: [{ ...product, id: "p", nombre: "Arroz" }, { ...product, id: "q", nombre: "Maíz" }], meta: { pages: 1, total: 2 } });
  render(<QueryClientProvider client={new QueryClient()}><Despacho /></QueryClientProvider>);
  await screen.findByText("Arroz");
  const added = screen.getByRole("button", { name: view === "table" ? "Agregar más Arroz, 5 uds. en el carrito" : /Arroz.*5 uds\. en el carrito/ });
  const other = screen.getByRole("button", { name: view === "table" ? "Agregar Maíz" : /Maíz/ });
  expect(added.querySelector('[data-added="true"]')).not.toBeNull();
  expect(other.querySelector('[data-added="false"]')).not.toBeNull();
  expect(added).toBeEnabled();
  if (view === "table") expect(added.closest("tr")?.className).not.toBe(other.closest("tr")?.className);
  useCartStore.getState().clearCart();
});

it("identifies each card by code and full name, and says when there is no cost", async () => {
  localStorage.setItem("stocklisto-dispatch-view", "cards");
  const product = { stockActual: 10, stockMinimo: 0 };
  vi.spyOn(api, "get").mockImplementation(async path => path === "/categories" ? { data: [] } : { data: [
    { ...product, id: "p", codigo: "CONSUM02", nombre: "Aceite de inmersión 50 ml", costoPromedioPonderado: "1.9600" },
    { ...product, id: "q", codigo: "BACT012", nombre: "Agar chocolate", costoPromedioPonderado: "0.0000" },
  ], meta: { pages: 1, total: 2 } });
  render(<QueryClientProvider client={new QueryClient()}><Despacho /></QueryClientProvider>);
  expect(await screen.findByRole("button", { name: /CONSUM02.*Aceite de inmersión 50 ml.*Q 1\.96/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /BACT012.*Agar chocolate.*Sin costo/ })).toBeInTheDocument();
  expect(screen.queryByText("Q 0.00")).not.toBeInTheDocument();
});
