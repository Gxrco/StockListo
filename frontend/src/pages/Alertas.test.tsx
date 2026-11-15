import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/components/ui/Toast";
import { useAuthStore } from "@/stores/authStore";
import Alertas from "./Alertas";
import MisSolicitudes from "./MisSolicitudes";

vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), api: { get: vi.fn(), post: vi.fn() } }));
vi.mock("@/components/ui/Toast", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
const request = { id: "request", tipo: "DESPACHO_PENDIENTE", estado: "PENDIENTE", autoaprobada: false, requiereAccion: true, archivada: false, leida: false, severidad: "INFO", detalle: "Pedido", productoNombre: "Maíz", createdAt: "2026-11-14T00:00:00Z", totalCosto: "2.50", totalUnidades: 2 };
const detail = { lineas: [{ lineId: "line", productoNombre: "Maíz", cantidad: 2, cantidadPresentacion: 2, presentacion: "unidad", costoUnitario: "1.25", totalCosto: "2.50", bajoMinimo: true }], solicitante: { id: "admin", nombre: "Ana" }, createdAt: request.createdAt, esperaSegundos: 3600, totalCosto: "2.50", previewDisponible: true, preview: { ejecutable: true, totalCosto: "3.00", lines: [{ lineId: "line", productoNombre: "Maíz", cambio: true, faltante: 0, lotesOriginales: [], lotesActuales: [] }] } };
function page(mine = false) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{mine ? <MisSolicitudes /> : <Alertas />}</QueryClientProvider>);
}
beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: null, tokens: null });
  vi.mocked(api.get).mockImplementation(async url => url.includes("/detail") ? { data: detail } : { data: url.includes("archived=true") ? [] : [request], meta: { unreadCount: 1, nextCursor: null } });
  vi.mocked(api.post).mockResolvedValue({ data: {} });
});
afterEach(() => {
  cleanup();
  useAuthStore.setState({ user: null, tokens: null });
});
it("expands detail and requires a rejection reason", async () => {
  page();
  fireEvent.click(await screen.findByText("Ver detalle"));
  expect(await screen.findByText("Quedará bajo el mínimo")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Rechazar"));
  const confirm = screen.getByText("Confirmar rechazo");
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Motivo obligatorio"), { target: { value: "  Revisar destino  " } });
  fireEvent.click(confirm);
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/alerts/request/reject", { motivo: "Revisar destino" }));
});
it("shows allocation changes before approval and displays problem details", async () => {
  vi.mocked(api.post).mockRejectedValue(new ApiError({ type: "out_of_stock", title: "Stock", status: 409, detail: "Faltan dos unidades" }));
  page();
  fireEvent.click(await screen.findByText("Aprobar"));
  expect(api.post).not.toHaveBeenCalled();
  expect(await screen.findByText(/se reasignarán los lotes/)).toBeInTheDocument();
  const confirm = screen.getByText("Confirmar aprobación");
  await waitFor(() => expect(confirm).toBeEnabled());
  fireEvent.click(confirm);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Faltan dos unidades"));
});
it("confirms author cancellation and renders cancelled and expired chips", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [request, { ...request, id: "cancelled", estado: "CANCELADA" }, { ...request, id: "expired", estado: "VENCIDA" }], meta: { nextCursor: null } });
  page(true);
  expect(await screen.findByText("Cancelada")).toBeInTheDocument();
  expect(screen.getByText("Vencida")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Cancelar"));
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Confirmar cancelación"));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/alerts/request/cancel"));
});

it.each([true, false])("warns before self-approval only when requester id matches (own=%s)", async own => {
  useAuthStore.setState({ user: { id: own ? "admin" : "another-admin", nombre: "Ana", email: "ana@test.dev", rol: "ADMIN" } });
  page();
  fireEvent.click(await screen.findByText("Aprobar"));
  const confirm = screen.getByText("Confirmar aprobación");
  await waitFor(() => expect(confirm).toBeEnabled());
  const warning = "Estás aprobando tu propia solicitud; quedará marcada como autoaprobada.";
  if (own) expect(screen.getByText(warning)).toBeInTheDocument();
  else expect(screen.queryByText(warning)).not.toBeInTheDocument();
  fireEvent.click(confirm);
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/alerts/request/approve"));
});

it("shows the self-approved chip on archived requests", async () => {
  vi.mocked(api.get).mockImplementation(async url => ({
    data: url.includes("archived=true") ? [{ ...request, estado: "APROBADA", autoaprobada: true, archivada: true, requiereAccion: false, leida: true }] : [],
    meta: { unreadCount: 0 },
  }));
  page();
  const archivedTab = screen.getByRole("tab", { name: /Archivadas/ });
  await waitFor(() => expect(archivedTab).toHaveTextContent("1"));
  fireEvent.mouseDown(archivedTab, { button: 0, ctrlKey: false });
  expect(await screen.findByText("Autoaprobada")).toHaveClass("bg-amber-100", "text-amber-900");
});

it("shows the self-approved chip in the requester's inbox", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [{ ...request, estado: "APROBADA", autoaprobada: true }], meta: { nextCursor: null } });
  page(true);
  expect(await screen.findByText("Autoaprobada")).toHaveClass("bg-amber-100", "text-amber-900");
  expect(screen.queryByText("Cancelar")).not.toBeInTheDocument();
});

it("treats self-approval notices as unread system alerts", async () => {
  vi.mocked(api.get).mockImplementation(async url => ({
    data: url.includes("archived=true") ? [] : [{ ...request, id: "notice", tipo: "AUTOAPROBACION", autoaprobada: true, severidad: "WARNING", requiereAccion: false, productoNombre: null, detalle: "SOL-30 autoaprobada por Ana" }],
    meta: { unreadCount: 1 },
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
