import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/components/ui/Toast";
import { CorrectionDialog } from "./CorrectionDialog";
import { ReturnDialog } from "./ReturnDialog";
import { VersionTimeline } from "./VersionTimeline";
import { MemoryRouter } from "react-router-dom";
import { SolicitudDrawer } from "./SolicitudDrawer";
import Solicitudes from "@/pages/Solicitudes";
import { useAuthStore } from "@/stores/authStore";
import userEvent from "@testing-library/user-event";
import type { SolicitudDetail, SolicitudLinea } from "./types";

vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), api: { get: vi.fn(), post: vi.fn() } }));
vi.mock("@/components/ui/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
const line: SolicitudLinea = { id: "line", orden: 0, grupo: 0, productoId: "p", productoNombre: "Arroz", loteId: "lot", loteNombre: "Lote A", cantidad: 4, unidadPresentacion: "caja", cantidadPresentacion: 2, unidadesPorCaja: 2, costoUnitario: null, costoTotal: "9.1250", fechaVencimiento: "2099-12-01", descripcion: "Lote corregible", motivo: "DANO", despachoLineaId: "dispatch-line", cantidadSolicitada: 2 };
function detail(tipo: string): SolicitudDetail {
  return { id: "request", numero: 32, referencia: "SOL-32", tipo, estado: "DEVUELTA", solicitanteId: "operator", solicitanteNombre: "Olga", resolutorId: null, resolutorNombre: null, fechaResolucion: null, motivoResolucion: null, proveedorId: "supplier", numeroFactura: "INV-32", fechaDocumento: "2026-11-14", despachoId: "note", alertaId: "alert", versionActual: 2, totalUnidades: 4, totalCosto: "9.1250", destino: "Clínica", observaciones: "Frágil", comentarioDevolucion: "Revisa la cantidad", createdAt: "2026-11-14T00:00:00Z", updatedAt: "2026-11-14T01:00:00Z", versiones: [
    { id: "v1", numero: 1, usuarioId: "operator", comentario: null, createdAt: "2026-11-14T00:00:00Z", lineas: [{ ...line, cantidad: 20, cantidadPresentacion: 10 }] },
    { id: "event", numero: -1, usuarioId: "admin", usuarioNombre: "Ana", evento: "DEVUELTA", comentario: "Revisa la cantidad", createdAt: "2026-11-14T01:00:00Z", lineas: [] },
    { id: "v2", numero: 2, usuarioId: "operator", comentario: "Cambio", createdAt: "2026-11-14T02:00:00Z", lineas: tipo === "INGRESO" ? [line, { ...line, id: "line-2", orden: 1, productoId: "p2", productoNombre: "Frijol", costoTotal: null, costoUnitario: "2.1250" }] : [line] },
  ] };
}
function show(component: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{component}</QueryClientProvider>);
}
function mockRequest(request: SolicitudDetail) {
  vi.mocked(api.get).mockImplementation(async path => {
    if (path.startsWith("/solicitudes/")) return { data: request };
    if (path === "/suppliers") return { data: [{ id: "supplier", nombre: "Proveedor Uno" }] };
    if (path.startsWith("/products/p/lots")) return { data: [{ id: "lot", cantidadActual: 5, cantidadInicial: 10 }] };
    if (path === "/despachos/note") return { data: { lineas: [{ id: "dispatch-line", cantidadRetornable: 3 }] } };
    return { data: [] };
  });
}
beforeEach(() => { vi.clearAllMocks(); vi.mocked(api.post).mockResolvedValue({ data: {} }); });
afterEach(cleanup);

it("requires a nonblank return comment, trims it and retains the dialog after a conflict", async () => {
  const close = vi.fn();
  vi.mocked(api.post).mockRejectedValueOnce(new ApiError({ type: "conflict", title: "Conflicto", status: 409, detail: "Ya procesada" })).mockResolvedValueOnce({ data: {} });
  show(<ReturnDialog alertId="alert" onClose={close} />);
  const confirm = screen.getByRole("button", { name: "Confirmar devolución" });
  expect(confirm).toBeDisabled();
  const input = screen.getByLabelText("Comentario");
  expect(input).toBeRequired();
  expect(input).toHaveAttribute("maxLength", "500");
  fireEvent.change(input, { target: { value: "   " } });
  expect(confirm).toBeDisabled();
  fireEvent.change(input, { target: { value: "  Corrige unidades  " } });
  fireEvent.click(confirm);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Ya procesada"));
  expect(close).not.toHaveBeenCalled();
  expect(input).toHaveValue("  Corrige unidades  ");
  fireEvent.click(confirm);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(api.post).toHaveBeenLastCalledWith("/alerts/alert/return", { comentario: "Corrige unidades" });
});

it("highlights returned requests in the workspace and opens the correct editor", async () => {
  const request = detail("DESPACHO");
  useAuthStore.setState({ user: { id: "operator", nombre: "Olga", email: "o@test.dev", rol: "OPERATOR" } });
  mockRequest(request);
  const original = vi.mocked(api.get).getMockImplementation()!;
  vi.mocked(api.get).mockImplementation(async path => path.startsWith("/solicitudes?") ? { data: [request], meta: { total: 1 } } : original(path));
  show(<MemoryRouter><Solicitudes /></MemoryRouter>);
  expect(await screen.findByText("Devuelta para corrección", { selector: "span" })).toHaveClass("bg-amber-100", "text-amber-900");
  await userEvent.setup().click(screen.getByRole("button", { name: "Acciones SOL-32" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Corregir" }));
  expect(await screen.findByLabelText("Cantidad de Arroz")).toHaveProperty("value", "2");
});

it("prefills all latest ingress lines at review, including supplier, invoice, costs and date", async () => {
  const request = detail("INGRESO");
  mockRequest(request);
  show(<CorrectionDialog id="request" onClose={vi.fn()} />);
  expect(await screen.findByText("Líneas de la factura (2)")).toBeVisible();
  expect(screen.getByText("Arroz")).toBeInTheDocument();
  expect(screen.getByText("Frijol")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Editar datos" }));
  await waitFor(() => expect(screen.getByLabelText("Proveedor")).toHaveValue("supplier"));
  await waitFor(() => expect(screen.getByLabelText("Proveedor")).toHaveFocus());
  expect(screen.getByLabelText("N° Factura")).toHaveValue("INV-32");
  expect(screen.getByLabelText("Fecha de ingreso")).toHaveValue("2026-11-14");
  fireEvent.change(screen.getByLabelText("N° Factura"), { target: { value: "INV-CORREGIDA" } });
  fireEvent.click(screen.getByRole("button", { name: "Ver resumen" }));
  fireEvent.click(screen.getByRole("button", { name: "Enviar corrección" }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/solicitudes/request/versiones", {
    comentario: null, header: { proveedorId: "supplier", numeroFactura: "INV-CORREGIDA", fecha: "2026-11-14" },
    lineas: [
      { productoId: "p", cantidadCajas: 2, unidadesPorCaja: 2, costoTotal: "9.1250", fechaVencimiento: "2099-12-01", descripcion: "Lote corregible" },
      { productoId: "p2", cantidadCajas: 2, unidadesPorCaja: 2, costoUnitario: "2.1250", fechaVencimiento: "2099-12-01", descripcion: "Lote corregible" },
    ],
  }));
});

it("groups dispatch lots, prefills presentation and submits quantities without manual lots", async () => {
  const request = detail("DESPACHO");
  request.versiones[2].lineas.push({ ...line, id: "second-lot", loteId: "lot2", orden: 1 });
  mockRequest(request);
  show(<CorrectionDialog id="request" onClose={vi.fn()} />);
  expect(await screen.findByLabelText("Cantidad de Arroz")).toHaveProperty("value", "2");
  expect(screen.getByLabelText("Presentación de Arroz")).toHaveValue("caja");
  expect(screen.getByLabelText("Destino")).toHaveValue("Clínica");
  expect(screen.getByLabelText("Observaciones")).toHaveValue("Frágil");
  expect(screen.getByText(/Se descartan las selecciones manuales/)).toBeVisible();
  fireEvent.change(screen.getByLabelText("Cantidad de Arroz"), { target: { value: "3" } });
  fireEvent.click(screen.getByRole("button", { name: "Enviar corrección" }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/solicitudes/request/versiones", { destino: "Clínica", observaciones: "Frágil", comentario: null, lineas: [{ productoId: "p", cantidad: 3, unit: "caja" }] }));
});

it.each(["AJUSTE", "DEVOLUCION"])("prefills and corrects %s through the adjustment form", async tipo => {
  const request = detail(tipo);
  request.versiones[2].lineas[0] = { ...line, cantidad: tipo === "AJUSTE" ? -4 : 2, motivo: tipo === "AJUSTE" ? "DANO" : "Sobrante" };
  mockRequest(request);
  show(<CorrectionDialog id="request" onClose={vi.fn()} />);
  const input = await screen.findByLabelText(tipo === "AJUSTE" ? "Cantidad (positiva o negativa)" : "Cantidad a devolver");
  expect(input).toHaveValue(tipo === "AJUSTE" ? "-4" : "2");
  if (tipo === "AJUSTE") {
    expect(screen.getByLabelText("Motivo")).toHaveValue("DANO");
    expect(screen.getByLabelText("Detalle")).toHaveValue("Lote corregible");
  } else {
    expect(screen.getByLabelText("Motivo")).toHaveValue("Sobrante");
    expect(input).toHaveAttribute("max", "3");
  }
  fireEvent.change(input, { target: { value: tipo === "AJUSTE" ? "-3" : "3" } });
  fireEvent.click(screen.getByRole("button", { name: "Enviar corrección" }));
  const confirm = screen.getAllByRole("dialog").at(-1)!;
  fireEvent.click(within(confirm).getByRole("button", { name: "Confirmar corrección" }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/solicitudes/request/versiones", tipo === "AJUSTE"
    ? { loteId: "lot", cantidad: -3, motivo: "DANO", detalle: "Lote corregible", comentario: null }
    : { despachoId: "note", lineaId: "dispatch-line", cantidad: 3, motivo: "Sobrante", comentario: null }));
});

it("shows return events without selecting them and diffs v2 against v1", () => {
  const request = detail("AJUSTE");
  show(<VersionTimeline versiones={request.versiones} selectedNumero={2} onSelect={vi.fn()} />);
  expect(screen.getByText("Devuelta para corrección")).toBeInTheDocument();
  expect(screen.getByText("Ana")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Versión -1/ })).not.toBeInTheDocument();
  expect(screen.getByText("Cantidad modificada (1)")).toBeInTheDocument();
  expect(screen.getByText(/: 20 → 4 uds\.$/)).toBeInTheDocument();
  expect(screen.queryByText(/agregados|eliminados|Sin comentario/)).not.toBeInTheDocument();
});


it("pins the send-back and adjustment correction footers", async () => {
  show(<ReturnDialog alertId="alert" onClose={vi.fn()} />);
  let submit = screen.getByRole("button", {name:"Confirmar devolución"});
  expect(submit.closest('[class*="safe-area-inset-bottom"]')).toHaveClass("shrink-0");
  expect(submit.closest(".overflow-y-auto")).toBeNull();
  cleanup();
  mockRequest(detail("AJUSTE"));
  show(<CorrectionDialog id="request" onClose={vi.fn()} />);
  submit = await screen.findByRole("button", {name:"Enviar corrección"});
  expect(submit.closest('[class*="safe-area-inset-bottom"]')).toHaveClass("shrink-0");
  expect(submit.closest(".overflow-y-auto")).toBeNull();
  expect(screen.getByText(/Comentario del administrador/)).toBeInTheDocument();
});

it("renders request lines and version changes as phone cards retaining presentation, totals and expiry", async () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({matches:true, addEventListener:vi.fn(), removeEventListener:vi.fn()})));
  try {
    mockRequest(detail("INGRESO"));
    show(<MemoryRouter><SolicitudDrawer id="request" onClose={vi.fn()} supplierName={id => id} authorName={id => id} /></MemoryRouter>);
    const section = await screen.findByRole("region", {name:"Líneas de la versión"});
    const cards = within(section).getByRole("list", {name:"Registros"});
    expect(within(cards).getAllByRole("listitem")).toHaveLength(2);
    expect(cards.children[0]).toHaveTextContent("Arroz");
    expect(cards.children[0]).toHaveTextContent("2 caja");
    expect(cards.children[0]).toHaveTextContent("2 u./caja");
    expect(cards.children[0]).toHaveTextContent("9.13");
    expect(cards.children[0]).toHaveTextContent("01 dic 2099");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const history = screen.getByRole("region", {name:"Historial de versiones"});
    expect(within(history).getByText("Cantidad modificada (1)")).toBeInTheDocument();
    expect(within(history).getByText(/: 20 → 4 uds\.$/)).toBeInTheDocument();
    expect(within(history).queryByText(/2099-12-01|Presentación|Costo total/)).not.toBeInTheDocument();
  } finally { vi.unstubAllGlobals(); }
});

it("shows only the fields that have data and no history for a single version", async () => {
  const request = detail("INGRESO");
  mockRequest({ ...request, versiones: request.versiones.filter(v => v.numero === request.versionActual).map(v => ({ ...v, comentario: null })), destino: null, observaciones: null } as typeof request);
  show(<MemoryRouter><SolicitudDrawer id="request" onClose={vi.fn()} supplierName={id => id} authorName={id => id} /></MemoryRouter>);
  expect(await screen.findByRole("region", {name:"Líneas de la versión"})).toBeInTheDocument();
  expect(screen.queryByRole("region", {name:"Historial de versiones"})).not.toBeInTheDocument();
  for (const label of ["Destino", "Observaciones"]) expect(screen.queryByText(label)).not.toBeInTheDocument();
  expect(screen.getByText("Solicitante")).toBeInTheDocument();
});
