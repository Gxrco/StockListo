import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import Dashboard from "./Dashboard";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function mount(role: string) {
  useAuthStore.setState({ user: { id: "caller", nombre: "Test", email: "test@example.com", rol: role } });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Dashboard /></MemoryRouter></QueryClientProvider>);
}
const data = { productosStockBajo: [], lotesPorVencer: [], diasAnticipacionVencimiento: 7, movimientosHoy: 0, solicitudesSemana: {}, ultimasSolicitudes: [] };
it("shows operator actions and empty sections using only the scoped endpoint", async () => {
  const get = vi.spyOn(api, "get").mockResolvedValue({ data });
  mount("OPERATOR");
  expect(await screen.findByText("Sin solicitudes esta semana")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Nuevo ingreso" }).getAttribute("href")).toBe("/ingreso");
  expect(screen.getByText("Sin productos en stock mínimo")).toBeTruthy();
  expect(get.mock.calls.map(call => call[0])).toEqual(["/reports/my-dashboard"]);
});
it("shows only stock and expiry for viewers", async () => {
  vi.spyOn(api, "get").mockResolvedValue({ data });
  mount("VIEWER");
  expect(await screen.findByText("Sin lotes por vencer")).toBeTruthy();
  expect(screen.queryByText("Nuevo ingreso")).toBeNull();
  expect(screen.queryByText("Mis últimas cinco solicitudes")).toBeNull();
  expect(screen.queryByText("Movimientos de hoy")).toBeNull();
});
it("renders loading state", () => {
  vi.spyOn(api, "get").mockImplementation(() => new Promise(() => {}));
  mount("VIEWER");
  expect(screen.getByRole("status", { name: "Cargando resumen" })).toBeTruthy();
});
it("renders retry controls on failure", async () => {
  vi.spyOn(api, "get").mockRejectedValue(new Error("failed"));
  mount("VIEWER");
  expect((await screen.findAllByRole("button", { name: "Reintentar" })).length).toBeGreaterThan(0);
});

it("shows the latest ten, filters and sorts transactions, and excludes warning alerts", async () => {
  vi.spyOn(api, "get").mockImplementation(async path => {
    if (path === "/reports/dashboard") return { data: { totalProductos: 11, totalValorInventario: "9007199254740993.12", despachosMes: 0, alertasNoLeidas: 2, productosStockBajo: 2, chartData: [] } };
    if (path.startsWith("/alerts")) return { data: [{ id: "a", severidad: "CRITICAL", productoNombre: "Crítico", detalle: "Urgente" }, { id: "b", severidad: "WARNING", productoNombre: "Advertencia", detalle: "Revisar" }], meta: { unreadCount: 2 } };
    return { data: Array.from({ length: 11 }, (_, i) => ({ id: String(i), fecha: `2026-11-${String(i + 1).padStart(2, "0")}T12:00:00Z`, tipo: "INGRESO", productoNombre: `Producto ${i}`, cantidad: i, saldo: i })) };
  });
  mount("ADMIN");
  expect(await screen.findByText("Producto 10")).toBeInTheDocument();
  expect(screen.queryByText("Producto 0")).not.toBeInTheDocument();
  expect(screen.getAllByRole("row")).toHaveLength(11);
  expect(api.get).toHaveBeenCalledWith("/alerts?tipo=STOCK_MINIMO&status=unread&severidad=CRITICAL&limit=5");
  expect(screen.getByPlaceholderText("Filtrar las últimas transacciones…")).toBeInTheDocument();
  expect(screen.getByText("Crítico")).toBeInTheDocument();
  expect(screen.queryByText("Advertencia")).not.toBeInTheDocument();
  expect(screen.getAllByText("Q 9,007,199,254,740,993.12")).toHaveLength(2);
  expect(screen.queryByText("Mensual")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Cantidad/ }));
  expect(within(screen.getAllByRole("row")[1]).getByText("Producto 1")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Cantidad/ }));
  expect(within(screen.getAllByRole("row")[1]).getByText("Producto 10")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "Filtrar tabla" }), { target: { value: "Producto 7" } });
  expect(screen.getAllByRole("row")).toHaveLength(2);
  expect(screen.getByText("Producto 7")).toBeInTheDocument();
});

it("shows a truthful empty critical widget after requesting only critical stock alerts", async () => {
  const get = vi.spyOn(api, "get").mockImplementation(async path => path.startsWith("/alerts")
    ? { data: [], meta: { unreadCount: 7 } }
    : { data: path === "/reports/dashboard" ? { chartData: [] } : [] });
  mount("ADMIN");
  expect(await screen.findByText("Sin alertas críticas activas")).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith("/alerts?tipo=STOCK_MINIMO&status=unread&severidad=CRITICAL&limit=5");
});

it("reserves labelled hero stats and KPI cards while the admin summary loads", () => {
  vi.spyOn(api, "get").mockImplementation(() => new Promise(() => {}));
  mount("ADMIN");
  expect(screen.getByRole("status", { name: "Cargando resumen" })).toBeInTheDocument();
  expect(screen.getByText("Productos")).toBeInTheDocument();
  for (const label of ["Total productos", "Despachos del mes", "Alertas no leídas"]) expect(screen.getByText(label)).toBeInTheDocument();
});
