import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import Despacho from "./Despacho";
vi.mock("@/components/dispatch/ProductDispatchDialog", () => ({ ProductDispatchDialog: () => null }));
vi.mock("@/components/dispatch/CartDrawer", () => ({ CartDrawer: () => null }));
afterEach(() => vi.restoreAllMocks());
it("shows loaded and total products, continues and resets on search", async () => {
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
  await waitFor(() => expect(get).toHaveBeenCalledWith("/products?status=active&search=ma%C3%ADz&page=1&perPage=50"));
  await waitFor(() => expect(screen.queryByText("Segundo producto")).not.toBeInTheDocument());
});
