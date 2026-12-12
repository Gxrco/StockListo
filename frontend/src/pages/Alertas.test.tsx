import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import Alertas, { requestSummary } from "./Alertas";
import { MemoryRouter, Routes, Route } from "react-router-dom";

vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), api: { get: vi.fn(), post: vi.fn() } }));
vi.mock("@/components/ui/Toast", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
const request = { id: "request", solicitudId: "solicitud", solicitudReferencia: "SOL-12", productosCount: 18, tipo: "DESPACHO_PENDIENTE", estado: "PENDIENTE", autoaprobada: false, requiereAccion: true, archivada: false, leida: false, severidad: "INFO", detalle: "Despacho pendiente: Maíz, Frijol, Arroz", productoNombre: "Maíz, Frijol, Arroz", createdAt: "2026-11-14T00:00:00Z", totalCosto: "2.50", totalUnidades: 2 };
function page() {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><MemoryRouter><Routes><Route path="/" element={<Alertas />} /><Route path="/solicitudes" element={<p>Espacio de solicitudes</p>} /></Routes></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: null, tokens: null });
  vi.mocked(api.get).mockImplementation(async url => ({ data: url.includes("archived=true") ? [] : [request], meta: { unreadCount: 1, total: 1, nextCursor: null } }));
  vi.mocked(api.post).mockResolvedValue({ data: {} });
});
afterEach(() => {
  cleanup();
  useAuthStore.setState({ user: null, tokens: null });
});
it("navigates request alerts to the single workspace without inline review actions", async () => {
  page();
  const review = await screen.findByRole("button", { name: "Revisar solicitud" });
  expect(screen.queryByText("Aprobar")).not.toBeInTheDocument();
  expect(screen.queryByText("Rechazar")).not.toBeInTheDocument();
  expect(screen.queryByText("Ver detalle")).not.toBeInTheDocument();
  fireEvent.click(review);
  expect(await screen.findByText("Espacio de solicitudes")).toBeInTheDocument();
  expect(api.post).not.toHaveBeenCalled();
});

it("shows the self-approved chip on archived requests", async () => {
  vi.mocked(api.get).mockImplementation(async url => ({
    data: url.includes("archived=true") ? [{ ...request, estado: "APROBADA", autoaprobada: true, archivada: true, requiereAccion: false, leida: true }] : [],
    meta: { unreadCount: 0, total: url.includes("archived=true") ? 1 : 0, nextCursor: null },
  }));
  page();
  const archivedTab = screen.getByRole("tab", { name: /Archivadas/ });
  await waitFor(() => expect(archivedTab).toHaveTextContent("1"));
  fireEvent.mouseDown(archivedTab, { button: 0, ctrlKey: false });
  expect(await screen.findByText("Autoaprobada")).toHaveClass("bg-amber-100", "text-amber-900");
});

it("treats self-approval notices as unread system alerts", async () => {
  vi.mocked(api.get).mockImplementation(async url => ({
    data: url.includes("archived=true") ? [] : [{ ...request, id: "notice", tipo: "AUTOAPROBACION", autoaprobada: true, severidad: "WARNING", requiereAccion: false, productoNombre: null, detalle: "SOL-30 autoaprobada por Ana" }],
    meta: { unreadCount: 1, total: url.includes("tipo=") ? 0 : 1, nextCursor: null },
  }));
  page();
  expect(await screen.findByText("SOL-30 autoaprobada por Ana")).toBeInTheDocument();
  expect(screen.getByText("Autoaprobación")).toBeInTheDocument();
  expect(screen.getByText("1 sin leer")).toBeInTheDocument();
  expect(screen.queryByText("Aprobar")).not.toBeInTheDocument();
  expect(screen.queryByText("Ver detalle")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Marcar leída"));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/alerts/notice/read"));
});

it("continues both tabs with filtered totals and keeps global header counts", async () => {
  vi.mocked(api.get).mockImplementation(async path => {
    const params = new URLSearchParams(path.split("?")[1]);
    if (params.get("limit") === "1") {
      return { data: [], meta: { total: params.has("tipo") ? 12 : 300, unreadCount: 277, nextCursor: "count-only" } };
    }
    const archived = params.get("archived") === "true";
    const second = params.has("cursor");
    const filtered = params.get("tipo") === "VENCIMIENTO";
    return { data: [{ ...request, id: `${archived}-${second}-${filtered}`, tipo: "STOCK_MINIMO", archivada: archived, detalle: `${archived ? "Archivada" : "Activa"} ${second ? "segunda" : "primera"}${filtered ? " filtrada" : ""}` }],
      meta: { total: filtered ? 9 : archived ? 120 : 300, unreadCount: 277, nextCursor: second ? null : "after/one" } };
  });
  page();
  expect(await screen.findByText(/277 sin leer/)).toBeInTheDocument();
  expect(screen.getByText("36 esperan autorización")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: /Activas/ })).toHaveTextContent("300");
  expect(screen.getByRole("tab", { name: /Archivadas/ })).toHaveTextContent("120");
  expect(screen.getByText("1 de 300")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Cargar más"));
  expect(await screen.findByText("Activa segunda")).toBeInTheDocument();
  expect(screen.getByText("Activa primera")).toBeInTheDocument();
  expect(screen.getByText("2 de 300")).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith("/alerts?limit=50&cursor=after%2Fone");
  fireEvent.mouseDown(screen.getByRole("tab", { name: /Archivadas/ }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByText("Cargar más"));
  expect(await screen.findByText("Archivada segunda")).toBeInTheDocument();
  expect(screen.getByText("2 de 120")).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith("/alerts?limit=50&archived=true&cursor=after%2Fone");
  fireEvent.click(screen.getByRole("button", { name: "Vencimientos" }));
  expect(await screen.findByText("Archivada primera filtrada")).toBeInTheDocument();
  expect(screen.getByText("1 de 9")).toBeInTheDocument();
  expect(screen.queryByText("Archivada segunda")).not.toBeInTheDocument();
  expect(screen.getByText("36 esperan autorización")).toBeInTheDocument();
});

it("summarises a request instead of listing every product", async () => {
  page();
  expect(await screen.findByText("SOL-12")).toBeInTheDocument();
  expect(screen.getByText("18 productos · 2 uds.")).toBeInTheDocument();
  expect(screen.queryByText(/Frijol/)).not.toBeInTheDocument();
});

it("names the product when the request has only one", () => {
  expect(requestSummary({ productoNombre: "Maíz", productosCount: 1, totalUnidades: 5 })).toBe("Maíz · 5 uds.");
  expect(requestSummary({ productoNombre: null, productosCount: 0, totalUnidades: null })).toBe("Abre la solicitud para ver el detalle.");
});
