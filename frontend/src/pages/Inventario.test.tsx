import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import Inventario from "./Inventario";
vi.mock("@/components/ingress/IngressWizardDialog", () => ({ IngressWizardDialog: () => null }));
vi.mock("@/components/inventory/LotPanel", () => ({ LotPanel: () => null }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); useAuthStore.setState({ user: null }); });
it("keeps phone stock and actions visible, pages and resets for filters", async () => {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  useAuthStore.setState({ user: { id: "admin", nombre: "Ana", email: "ana@test.dev", rol: "ADMIN" } });
  const get = vi.spyOn(api, "get").mockImplementation(async path => path === "/categories" ? { data: [] } : {
    data: [{ id: path.includes("page=2") ? "second" : "first", nombre: path.includes("page=2") ? "Segundo producto" : "Primer producto", codigo: "P-1", activo: true, stockActual: 7, stockMinimo: 1 }], meta: { total: 51 },
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Inventario /></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText("Primer producto")).toBeInTheDocument();
  for (const name of ["Lotes", "Kardex", "Editar"]) {
    const action = screen.getByRole("button", { name });
    expect(action.closest("details")).toBeNull();
    expect(action).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11");
  }
  expect(screen.getByText("7").closest("details")).toBeNull();
  expect(screen.getByText("Normal").closest("details")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  expect(await screen.findByText("Segundo producto")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Bajo stock" }));
  await waitFor(() => expect(get).toHaveBeenCalledWith("/products?q=&page=1&perPage=50&status=low"));
  fireEvent.click(screen.getByRole("button", { name: "Nuevo producto" }));
  const dialog = screen.getByRole("dialog");
  expect(dialog.querySelectorAll("form")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Crear producto" }).closest("form")).toContainElement(screen.getByRole("spinbutton"));
  expect(screen.getByRole("spinbutton")).toHaveAttribute("inputmode", "numeric");
});
it.each(["ADMIN", "OPERATOR"] as const)("only lets ADMIN reactivate an inactive product (%s)", async rol => {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  useAuthStore.setState({ user: { id: "user", nombre: "Ana", email: "ana@test.dev", rol } });
  const get = vi.spyOn(api, "get").mockImplementation(async path => path === "/categories" ? { data: [] } : {
    data: [{ id: "inactive", nombre: "Producto inactivo", codigo: "P-1", activo: false, stockActual: 0, stockMinimo: 1 }], meta: { total: 1 },
  });
  const patch = vi.spyOn(api, "patch").mockResolvedValue({ data: { id: "inactive", activo: true } });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Inventario /></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText("Producto inactivo")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Inactivos" }));
  await waitFor(() => expect(get).toHaveBeenCalledWith("/products?q=&page=1&perPage=50&status=inactive"));
  expect(await screen.findByText("Producto inactivo")).toBeInTheDocument();
  if (rol === "ADMIN") {
    fireEvent.click(screen.getByRole("button", { name: "Reactivar" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/products/inactive", { activo: true }));
  } else {
    expect(screen.queryByRole("button", { name: "Reactivar" })).not.toBeInTheDocument();
    expect(patch).not.toHaveBeenCalled();
  }
});
