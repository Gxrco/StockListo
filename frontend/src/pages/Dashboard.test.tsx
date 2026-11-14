import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { MemoryRouter } from "react-router-dom";
import Dashboard from "./Dashboard";

vi.mock("@/lib/api", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/api")>(), api: { get: vi.fn() } }));

it("shows the latest ten, filters and sorts transactions, and excludes warning alerts", async () => {
  vi.mocked(api.get).mockImplementation(async path => {
    if (path === "/reports/dashboard") return { data: { totalProductos: 11, totalValorInventario: "9007199254740993.12", despachosMes: 0, alertasNoLeidas: 2, productosStockBajo: 2, chartData: [] } };
    if (path.startsWith("/alerts")) return { data: [{ id: "a", severidad: "CRITICAL", productoNombre: "Crítico", detalle: "Urgente" }, { id: "b", severidad: "WARNING", productoNombre: "Advertencia", detalle: "Revisar" }], meta: { unreadCount: 2 } };
    return { data: Array.from({ length: 11 }, (_, i) => ({ id: String(i), fecha: `2026-11-${String(i + 1).padStart(2, "0")}T12:00:00Z`, tipo: "INGRESO", productoNombre: `Producto ${i}`, cantidad: i, saldo: i })) };
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Dashboard /></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText("Producto 10")).toBeInTheDocument();
  expect(screen.queryByText("Producto 0")).not.toBeInTheDocument();
  expect(screen.getAllByRole("row")).toHaveLength(11);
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
