import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import Dashboard from "./Dashboard";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import { useAlertStore } from "@/stores/alertStore";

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
  expect(screen.getByRole("button", { name: "Ingreso" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Ver todas mis solicitudes" })).toHaveAttribute("href", "/solicitudes?vista=mias");
  expect(screen.getByText("Sin productos en stock mínimo")).toBeTruthy();
  expect(get.mock.calls.map(call => call[0])).toEqual(["/reports/my-dashboard"]);
});
it("shows only stock and expiry for viewers", async () => {
  vi.spyOn(api, "get").mockResolvedValue({ data });
  mount("VIEWER");
  expect(await screen.findByText("Sin lotes por vencer")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Ingreso" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Despacho" })).toBeNull();
  expect(screen.queryByText("Mis solicitudes")).toBeNull();
  expect(screen.queryByText(/Movimientos de hoy/)).toBeNull();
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

const request = { id: "r1", referencia: "SOL-9", tipo: "DESPACHO", estado: "PENDIENTE", solicitanteNombre: "Olga", totalUnidades: 12, createdAt: "2026-11-10T12:00:00Z" };
function mockAdmin(over: object = {}, pending: object[] = []) {
  return vi.spyOn(api, "get").mockImplementation(async path => {
    if (path === "/reports/dashboard") return { data: { totalProductos: 11, totalValorInventario: "9007199254740993.12", despachosMes: 0, alertasNoLeidas: 2, productosStockBajo: 2, chartData: [] } };
    if (path === "/reports/my-dashboard") return { data: { ...data, ...over } };
    if (path.startsWith("/solicitudes")) return { data: pending, meta: { total: pending.length ? 14 : 0 } };
    if (path.startsWith("/alerts")) return { data: [], meta: { unreadCount: 2 } };
    return { data: Array.from({ length: 11 }, (_, i) => ({ id: String(i), fecha: `2026-11-${String(i + 1).padStart(2, "0")}T12:00:00Z`, tipo: "INGRESO", productoNombre: `Producto ${i}`, cantidad: i, saldo: i })) };
  });
}
it("shows the latest ten transactions, filters and sorts them, and shows each figure once", async () => {
  mockAdmin();
  mount("ADMIN");
  expect(await screen.findByText("Producto 10")).toBeInTheDocument();
  expect(screen.queryByText("Producto 0")).not.toBeInTheDocument();
  expect(screen.getAllByRole("row")).toHaveLength(11);
  expect(screen.getAllByText("Q 9,007,199,254,740,993.12")).toHaveLength(1);
  expect(useAlertStore.getState().unreadCount).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: /Cantidad/ }));
  expect(within(screen.getAllByRole("row")[1]).getByText("Producto 1")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Cantidad/ }));
  expect(within(screen.getAllByRole("row")[1]).getByText("Producto 10")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "Filtrar tabla" }), { target: { value: "Producto 7" } });
  expect(screen.getAllByRole("row")).toHaveLength(2);
});

it("lists what needs attention, most urgent first, with a link for each item", async () => {
  mockAdmin({
    productosStockBajo: [{ id: "a", codigo: "A", nombre: "Arroz", stockActual: 4, stockMinimo: 5 }, { id: "f", codigo: "F", nombre: "Frijol", stockActual: 0, stockMinimo: 20 }],
    lotesPorVencer: [{ loteId: "l", productoId: "leche", productoNombre: "Leche", cantidadActual: 3, fechaVencimiento: "2020-01-01" }],
  }, [request]);
  mount("ADMIN");
  const area = await screen.findByRole("region", { name: "Requiere atención" });
  expect(await within(area).findByRole("heading", { name: "Solicitudes pendientes (14)" })).toBeInTheDocument();
  expect(within(area).getByRole("link", { name: /SOL-9 · Despacho/ })).toHaveAttribute("href", "/solicitudes?id=r1");
  const products = within(area).getAllByRole("link", { name: /mínimo/ });
  expect(products.map(link => link.getAttribute("href"))).toEqual(["/inventario?q=Frijol", "/inventario?q=Arroz"]);
  expect(within(area).getByRole("link", { name: /Leche/ })).toHaveAttribute("href", "/inventario?q=Leche&lotes=leche");
  expect(within(area).getByText("Vencido")).toBeInTheDocument();
  expect(within(area).getByRole("link", { name: "Ver todo: Stock bajo" })).toHaveAttribute("href", "/inventario?estado=low");
});

it("says so when nothing needs attention", async () => {
  mockAdmin();
  mount("ADMIN");
  expect(await screen.findByText("Ningún producto bajo su mínimo")).toBeInTheDocument();
  expect(screen.getByText("Sin solicitudes por resolver")).toBeInTheDocument();
  expect(screen.getByText("Nada vence en los próximos 7 días")).toBeInTheDocument();
});

it("reserves labelled KPI cards while the admin summary loads", () => {
  vi.spyOn(api, "get").mockImplementation(() => new Promise(() => {}));
  mount("ADMIN");
  expect(screen.getByRole("status", { name: "Cargando resumen" })).toBeInTheDocument();
  for (const label of ["Total productos", "Valor inventario", "Despachos del mes", "Alertas no leídas"]) expect(screen.getByText(label)).toBeInTheDocument();
});

it("names the type and state of the operator's requests in plain words", async () => {
  vi.spyOn(api, "get").mockResolvedValue({ data: { ...data, movimientosHoy: 4, solicitudesSemana: { DEVUELTA: 2 },
    ultimasSolicitudes: [{ id: "x", tipo: "AJUSTE_PENDIENTE", estado: "RECHAZADA", detalle: "Conteo", fecha: "2026-11-01T12:00:00Z" }] } });
  mount("OPERATOR");
  expect(await screen.findByText("Ajuste o devolución")).toBeInTheDocument();
  expect(screen.getByText("Rechazada")).toBeInTheDocument();
  expect(screen.getByText("Devuelta para corrección")).toBeInTheDocument();
  expect(screen.getByText(/Movimientos de hoy/)).toHaveTextContent("4");
});
