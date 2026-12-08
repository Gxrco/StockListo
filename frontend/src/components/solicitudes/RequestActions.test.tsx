import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/components/ui/Toast";
import { useAuthStore } from "@/stores/authStore";
import { SolicitudDrawer } from "./SolicitudDrawer";
import { RequestActions } from "./RequestActions";
import type { SolicitudDetail } from "./types";

vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), api: { get: vi.fn(), post: vi.fn() } }));
vi.mock("@/components/ui/Toast", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const request: SolicitudDetail = { id: "request", referencia: "SOL-42", numero: 42, tipo: "DESPACHO", estado: "PENDIENTE", alertaId: "alert", solicitanteId: "operator", solicitanteNombre: "Olga", resolutorId: null, resolutorNombre: null, fechaResolucion: null, motivoResolucion: null, proveedorId: null, numeroFactura: null, fechaDocumento: null, despachoId: "note", versionActual: 1, totalUnidades: 2, totalCosto: "2.50", destino: "Hospital", observaciones: null, createdAt: "2026-12-08T12:00:00Z", updatedAt: "2026-12-08T12:00:00Z", versiones: [] };
const preview = { lineas: [{ lineId: "line", productoNombre: "Maíz", cantidad: 2, cantidadPresentacion: 2, presentacion: "unidad", costoUnitario: "1.25", totalCosto: "2.50", bajoMinimo: true }], solicitante: { id: "operator", nombre: "Olga" }, createdAt: request.createdAt, esperaSegundos: 3600, totalCosto: "2.50", previewDisponible: true, preview: { ejecutable: true, totalCosto: "3.00", lines: [{ lineId: "line", productoNombre: "Maíz", cambio: true, faltante: 0, lotesOriginales: [{ loteId: "old", numeroFactura: "F-42", cantidad: 2, costoUnitario: "1.25" }], lotesActuales: [{ loteId: "new", cantidad: 2, costoUnitario: "1.50" }] }] } };
function show(element = <SolicitudDrawer id="request" onClose={vi.fn()} supplierName={id => id} authorName={id => id} />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(<QueryClientProvider client={client}><MemoryRouter>{element}</MemoryRouter></QueryClientProvider>);
  return invalidate;
}
beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: { id: "admin", nombre: "Ana", email: "a@test.dev", rol: "ADMIN" } });
  vi.mocked(api.get).mockImplementation(async path => ({ data: path.includes("/detail") ? preview : request }));
  vi.mocked(api.post).mockResolvedValue({ data: {} });
});
afterEach(() => { cleanup(); useAuthStore.setState({ user: null, tokens: null }); });

it.each(["approve", "reject", "return"])("resolves %s from the panel and refreshes its estado", async action => {
  let estado = "PENDIENTE";
  vi.mocked(api.get).mockImplementation(async path => ({ data: path.includes("/detail") ? preview : { ...request, estado } }));
  vi.mocked(api.post).mockImplementation(async () => { estado = action === "approve" ? "APROBADA" : action === "reject" ? "RECHAZADA" : "DEVUELTA"; return { data: {} }; });
  const invalidate = show();
  expect(await screen.findByRole("button", { name: "Ver nota de despacho" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: action === "approve" ? "Aprobar" : action === "reject" ? "Rechazar" : "Devolver para corrección" }));
  expect(api.post).not.toHaveBeenCalled();
  const dialog = screen.getAllByRole("dialog").at(-1)!;
  if (action === "approve") {
    expect(await within(dialog).findByText(/se reasignarán los lotes/)).toBeInTheDocument();
    expect(within(dialog).getByText("Quedará bajo el mínimo")).toBeInTheDocument();
    expect(within(dialog).getByText(/Espera: 1 horas/)).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Confirmar aprobación" })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar aprobación" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/alerts/alert/approve"));
  } else {
    const confirm = within(dialog).getByRole("button", { name: action === "reject" ? "Confirmar rechazo" : "Confirmar devolución" });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "  Corrige el destino  " } });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/alerts/alert/${action}`, action === "reject" ? { motivo: "Corrige el destino" } : { comentario: "Corrige el destino" }));
  }
  await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
  expect(await screen.findByText(action === "approve" ? "Aprobada" : action === "reject" ? "Rechazada" : "Devuelta para corrección")).toBeInTheDocument();
  for (const key of ["alerts", "solicitudes", "solicitud"]) expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
  expect(toast.success).toHaveBeenCalled();
});

it("blocks approval when preview is unavailable or stock is insufficient and reports a failed action", async () => {
  vi.mocked(api.get).mockImplementation(async path => ({ data: path.includes("/detail") ? { ...preview, preview: { ...preview.preview, ejecutable: false } } : request }));
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Aprobar" }));
  expect(await screen.findByText(/Stock insuficiente/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Confirmar aprobación" })).toBeDisabled();
});

it("requires requester confirmation to cancel from the row menu and keeps failures visible", async () => {
  useAuthStore.setState({ user: { id: "operator", nombre: "Olga", email: "o@test.dev", rol: "OPERATOR" } });
  vi.mocked(api.post).mockRejectedValueOnce(new ApiError({ type: "conflict", status: 409, title: "Conflicto", detail: "Ya procesada" })).mockResolvedValueOnce({ data: {} });
  show(<RequestActions request={request} />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Acciones SOL-42" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Cancelar solicitud" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Cancelar" })).toHaveFocus());
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirmar cancelación" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Ya procesada"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Confirmar cancelación" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(api.post).toHaveBeenLastCalledWith("/alerts/alert/cancel");
});

it.each(["APROBADA", "RECHAZADA", "DEVUELTA"])("hides admin resolution for %s", async estado => {
  show(<RequestActions request={{ ...request, estado }} panel />);
  expect(screen.queryByRole("button", { name: "Aprobar" })).not.toBeInTheDocument();
});

it.each([true, false])("warns about self-approval only for the requester (%s)", async own => {
  const current = { ...request, solicitanteId: own ? "admin" : "operator" };
  show(<RequestActions request={current} panel />);
  fireEvent.click(screen.getByRole("button", { name: "Aprobar" }));
  const warning = "Estás aprobando tu propia solicitud; quedará marcada como autoaprobada.";
  if (own) expect(screen.getByText(warning)).toBeInTheDocument();
  else expect(screen.queryByText(warning)).not.toBeInTheDocument();
});

it("offers requester correction and cancellation in the panel and never offers admin actions to operators", () => {
  useAuthStore.setState({ user: { id: "operator", nombre: "Olga", email: "o@test.dev", rol: "OPERATOR" } });
  show(<RequestActions request={request} panel />);
  expect(screen.getByRole("button", { name: "Cancelar solicitud" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Aprobar" })).not.toBeInTheDocument();
  cleanup();
  show(<RequestActions request={{ ...request, estado: "DEVUELTA" }} panel />);
  expect(screen.getByRole("button", { name: "Corregir" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Cancelar solicitud" })).not.toBeInTheDocument();
});
