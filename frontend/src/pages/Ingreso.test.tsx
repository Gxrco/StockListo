import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import { toast } from "@/components/ui/Toast";
import Ingreso from "./Ingreso";
vi.mock("@/components/ingress/IngressWizardDialog", () => ({ IngressWizardDialog: () => null }));
vi.mock("@/components/ui/Toast", () => ({ toast: { error: vi.fn() } }));
afterEach(() => { vi.restoreAllMocks(); useAuthStore.setState({ user: null }); });
it("keeps loaded history on continuation failure and retries with the cursor", async () => {
  useAuthStore.setState({ user: { id: "admin", nombre: "Ana", email: "ana@test.dev", rol: "ADMIN" } });
  let fail = true;
  const get = vi.spyOn(api, "get").mockImplementation(async path => {
    const second = path.includes("cursor=next");
    if (second && fail) throw new ApiError({ type: "http_error", title: "Error", status: 503, detail: "Intenta más tarde" });
    return { data: [{ id: second ? "2" : "1", productoNombre: second ? "Segundo ingreso" : "Primer ingreso", fecha: "2026-11-01", tipo: "INGRESO", cantidad: 2, saldo: second ? 4 : 2, costoUnitario: "0.10" }], meta: { total: 2, nextCursor: second ? null : "next" } };
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Ingreso /></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText("1 de 2")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Cargar más"));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Intenta más tarde"));
  expect(screen.getByText("Primer ingreso")).toBeInTheDocument();
  fail = false;
  fireEvent.click(screen.getByText("Cargar más"));
  expect(await screen.findByText("Segundo ingreso")).toBeInTheDocument();
  expect(screen.getByText("Primer ingreso")).toBeInTheDocument();
  expect(screen.getByText("2 de 2")).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith("/reports/movements?type=INGRESO&limit=50&cursor=next");
  expect(screen.queryByText("Cargar más")).not.toBeInTheDocument();
});

it("uses DateCell in history on desktop and phone", async () => {
  useAuthStore.setState({user:{id:"admin", nombre:"Ana", email:"ana@test.dev", rol:"ADMIN"}});
  vi.spyOn(api, "get").mockResolvedValue({data:[{id:"1", fecha:"2026-12-08T02:30:00Z", tipo:"INGRESO", cantidad:1, saldo:1}], meta:{total:1}});
  const {container} = render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Ingreso /></MemoryRouter></QueryClientProvider>);
  const time = await waitFor(() => { const node = container.querySelector("time"); expect(node).not.toBeNull(); return node!; });
  expect(time).toHaveAttribute("datetime", "2026-12-08T02:30:00Z");
  expect(time.textContent).toContain("07");
  fireEvent.focus(time);
  expect(await screen.findByRole("tooltip")).toHaveTextContent(time.title);
});

it.each([[true, "Tus ingresos requieren autorización"], [false, "Tus ingresos se registran directamente"]])("tells operators what the policy does (queued=%s)", async (ingresoOperador, title) => {
  useAuthStore.setState({ user: { id: "op", nombre: "Olga", email: "o@test.dev", rol: "OPERATOR", autorizaciones: { ingresoOperador, despacho: true, umbralUnidades: 100, umbralMonto: "100" } } });
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Ingreso /></MemoryRouter></QueryClientProvider>);
  expect(screen.getByText(title)).toBeInTheDocument();
});
