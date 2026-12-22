import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import { toast } from "@/components/ui/Toast";
import { diffLineas, VersionTimeline, type SolicitudLinea, type SolicitudDetail } from "@/components/solicitudes";
import { downloadSolicitudesCsv } from "@/components/solicitudes/downloadCsv";
import Solicitudes from "./Solicitudes";

vi.mock("@/lib/api", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/api")>(), api: { get: vi.fn() } }));
vi.mock("@/components/ui/Toast", () => ({ toast: { error: vi.fn() } }));

const line: SolicitudLinea = {
  id: "line-v1", orden: 0, grupo: 0, productoId: "product", productoNombre: "Producto original",
  loteId: "lot", loteNombre: "Lote 1", cantidad: 2, unidadPresentacion: "caja",
  cantidadPresentacion: 1, unidadesPorCaja: 2, costoUnitario: "0.10", costoTotal: null,
  fechaVencimiento: null, descripcion: "Detalle", motivo: null, despachoLineaId: null,
};
const detail: SolicitudDetail = {
  id: "request", numero: 33, referencia: "SOL-33", tipo: "INGRESO", estado: "APROBADA",
  solicitanteId: "operator", solicitanteNombre: "Ana", resolutorId: "admin", resolutorNombre: "Luis",
  fechaResolucion: "2026-11-14T11:00:00Z", motivoResolucion: "Revisada", proveedorId: "supplier",
  numeroFactura: "F-33", fechaDocumento: "2026-11-13", despachoId: null, alertaId: "alert",
  versionActual: 2, totalUnidades: 3, totalCosto: "9007199254740993.1234", destino: null,
  observaciones: "Factura revisada", createdAt: "2026-11-14T10:00:00Z", updatedAt: "2026-11-14T11:00:00Z",
  autoaprobada: true,
  versiones: [
    { id: "version-2", numero: 2, usuarioId: "operator", createdAt: "2026-11-14T10:30:00Z", comentario: "Cantidad corregida", lineas: [{ ...line, id: "line-v2", cantidad: 3, productoNombre: "Producto corregido" }] },
    { id: "version-1", numero: 1, usuarioId: "operator", createdAt: "2026-11-14T10:00:00Z", comentario: null, lineas: [line] },
  ],
};

function mockRequests(path: string): Promise<unknown> {
  if (path === "/suppliers") return Promise.resolve({ data: [{ id: "supplier", nombre: "Proveedor local" }] });
  if (path.startsWith("/products")) return Promise.resolve({ data: [{ id: "product", nombre: "Producto", codigo: "P-1" }], meta: { total: 1 } });
  if (path.startsWith("/users?")) return Promise.resolve({ data: [{ id: "operator", nombre: "Ana" }, { id: "admin", nombre: "Luis" }], meta: { total: 2 } });
  if (path === "/solicitudes/request") return Promise.resolve({ data: detail });
  // Nothing is pending, so an admin's list falls back to every request.
  if (path === "/solicitudes?estado=PENDIENTE&page=1&limit=20") return Promise.resolve({ data: [], meta: { total: 0 } });
  return Promise.resolve({ data: [detail], meta: { total: 41 } });
}

function setup(role: "ADMIN" | "OPERATOR" = "ADMIN", path = "/solicitudes") {
  useAuthStore.setState({ user: { id: role === "ADMIN" ? "admin" : "operator", nombre: role === "ADMIN" ? "Luis" : "Ana", email: "user@test.dev", rol: role } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Solicitudes /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.get).mockImplementation(mockRequests);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("applies every filter, pages on the server and resets pagination when filters change", async () => {
  setup();
  expect(await screen.findByRole("button", { name: "Revisar SOL-33" })).toBeInTheDocument();
  expect(screen.getByText("Q 9,007,199,254,740,993.12")).toBeInTheDocument();
  expect(await screen.findByText("Proveedor local", { selector: "p" })).toBeInTheDocument();
  expect(screen.getByText("Autoaprobada")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/solicitudes?page=2&limit=20"));
  fireEvent.click(screen.getByRole("radio", { name: "Avanzado" }));
  for (const [label, value] of [["Tipo", "INGRESO"], ["Estado", "APROBADA"], ["Proveedor", "supplier"]]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.focus(screen.getByRole("combobox", { name: "Solicitante" }));
  fireEvent.click(await screen.findByRole("option", { name: "Ana" }));
  fireEvent.focus(screen.getByRole("combobox", { name: "Producto" }));
  fireEvent.click(await screen.findByRole("option", { name: "Producto (P-1)" }));
  fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-11-01" } });
  fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "2026-11-14" } });
  fireEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/solicitudes?tipo=INGRESO&estado=APROBADA&solicitante=operator&proveedor=supplier&producto=product&desde=2026-11-01&hasta=2026-11-14&page=1&limit=20"));
  fireEvent.click(screen.getByRole("button", { name: "Limpiar filtros" }));
  expect(screen.getByLabelText("Tipo")).toHaveValue("");
  expect(screen.getByLabelText("Desde")).toHaveValue("");
  await waitFor(() => expect(screen.getByText("pág. 1 / 3")).toBeInTheDocument());
});

it("limits operator controls to own requests without fetching users or offering export", async () => {
  setup("OPERATOR");
  await screen.findByRole("button", { name: "Revisar SOL-33" });
  expect(screen.getByText("Reporte de tus solicitudes de autorización.")).toBeInTheDocument();
  expect(screen.queryByLabelText("Solicitante")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Exportar CSV" })).not.toBeInTheDocument();
  expect(api.get).not.toHaveBeenCalledWith("/users");
});

it("selects version lines, shows authors and comments, and closes with Escape restoring focus", async () => {
  const user = userEvent.setup();
  setup();
  await user.click(await screen.findByRole("button", { name: "Revisar SOL-33" }));
  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByText("Producto corregido")).toBeInTheDocument();
  expect(within(dialog).getByText("Cantidad corregida")).toBeInTheDocument();
  expect(within(dialog).getByText(/modificad[oa]s? \(1\)/)).toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "Versión 2" })).toHaveAttribute("aria-pressed", "true");
  await user.click(within(dialog).getByRole("button", { name: "Versión 1" }));
  expect(within(dialog).getByText("Producto original")).toBeInTheDocument();
  expect(within(dialog).getByText("Q 0.20")).toBeInTheDocument();
  expect(within(dialog).queryByText("Producto corregido")).not.toBeInTheDocument();
  expect(within(dialog).getAllByText("Ana").length).toBeGreaterThan(0);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: "Revisar SOL-33" })).toHaveFocus());
});

it("distinguishes empty, loading and list errors, retries, and validates the date range", async () => {
  let fail = true;
  vi.mocked(api.get).mockImplementation(path => path.startsWith("/solicitudes?")
    ? fail ? Promise.reject(new ApiError({ type: "forbidden", title: "Error", status: 403, detail: "Sin permiso" })) : Promise.resolve({ data: [], meta: { total: 0 } })
    : mockRequests(path));
  setup();
  expect(screen.getByRole("status", { name: "Cargando datos" })).toBeInTheDocument();
  expect(await screen.findByText("Sin permiso")).toBeInTheDocument();
  expect(screen.queryByText("Sin solicitudes")).not.toBeInTheDocument();
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Sin solicitudes")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Avanzado" }));
  const calls = vi.mocked(api.get).mock.calls.length;
  fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-11-14" } });
  fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "2026-11-01" } });
  fireEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Desde debe ser anterior");
  expect(api.get).toHaveBeenCalledTimes(calls);
});

it("retries detail failures without displaying stale version lines", async () => {
  let fail = true;
  vi.mocked(api.get).mockImplementation(path => path === "/solicitudes/request" && fail
    ? Promise.reject(new ApiError({ type: "not_found", title: "Error", status: 404, detail: "Solicitud no encontrada" })) : mockRequests(path));
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Revisar SOL-33" }));
  expect(await screen.findByText("Solicitud no encontrada")).toBeInTheDocument();
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Reintentar detalle" }));
  expect(await screen.findByText("Producto corregido")).toBeInTheDocument();
});

it("searches products remotely and loads later options only on demand", async () => {
  vi.mocked(api.get).mockImplementation(path => path.startsWith("/products")
    ? Promise.resolve({ data: [{ id: path.includes("page=2") ? "second" : "first", nombre: path.includes("page=2") ? "Último producto" : "Primer producto", codigo: "P" }], meta: { total: 2 } }) : mockRequests(path));
  setup();
  await screen.findByRole("button", { name: "Revisar SOL-33" });
  expect(vi.mocked(api.get).mock.calls.some(([path]) => path.startsWith("/products"))).toBe(false);
  fireEvent.click(screen.getByRole("radio", { name: "Avanzado" }));
  const picker = screen.getByRole("combobox", { name: "Producto" });
  fireEvent.focus(picker);
  expect(await screen.findByRole("option", { name: "Primer producto (P)" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cargar más" }));
  fireEvent.click(await screen.findByRole("option", { name: "Último producto (P)" }));
  fireEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/solicitudes?producto=second&page=1&limit=20"));
  fireEvent.focus(picker);
  fireEvent.change(picker, { target: { value: "último" } });
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/products?search=%C3%BAltimo&page=1&perPage=25"));
  fireEvent.click(screen.getByRole("button", { name: "Limpiar Producto" }));
  fireEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/solicitudes?page=1&limit=20"));
});

function mockDownload() {
  const fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, headers: new Headers({ "Content-Disposition": "attachment; filename*=UTF-8''stocklisto_solicitudes_2026-12-12_153045.csv" }), blob: () => Promise.resolve(new Blob(["CSV"])) });
  vi.stubGlobal("fetch", fetch);
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:report") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toBe("stocklisto_solicitudes_2026-12-12_153045.csv");
  });
  return { fetch, click };
}

it("exports applied filters with authentication, excluding pagination and unsaved edits", async () => {
  const { fetch, click } = mockDownload();
  useAuthStore.setState({ tokens: { accessToken: "access", refreshToken: "refresh" } });
  setup();
  await screen.findByRole("button", { name: "Revisar SOL-33" });
  fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "AJUSTE" } });
  fireEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }));
  fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "DESPACHO" } });
  await userEvent.setup().click(screen.getByRole("button", { name: "Exportar" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "CSV" }));
  await waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(fetch).toHaveBeenCalledWith("/api/v1/solicitudes/export?tipo=AJUSTE&format=csv", { headers: { Authorization: "Bearer access" } });
  await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:report"));
});

it("refreshes a CSV token once and reports export errors", async () => {
  const { fetch } = mockDownload();
  useAuthStore.setState({ tokens: { accessToken: "old", refreshToken: "refresh" } });
  fetch.mockResolvedValueOnce({ status: 401 });
  vi.mocked(api.get).mockImplementation(path => {
    if (path === "/auth/me") { useAuthStore.setState({ tokens: { accessToken: "new", refreshToken: "refresh-new" } }); return Promise.resolve({}); }
    return mockRequests(path);
  });
  await downloadSolicitudesCsv(new URLSearchParams({ page: "2", limit: "20", estado: "APROBADA" }));
  expect(api.get).toHaveBeenCalledWith("/auth/me");
  expect(fetch).toHaveBeenLastCalledWith("/api/v1/solicitudes/export?estado=APROBADA&format=csv", { headers: { Authorization: "Bearer new" } });
  fetch.mockResolvedValue({ ok: false, status: 403, json: () => Promise.resolve({ type: "forbidden", detail: "Exportación denegada" }) });
  setup();
  await userEvent.setup().click(screen.getByRole("button", { name: "Exportar" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "CSV" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Exportación denegada"));
});

it("diffs regenerated IDs, duplicate products, decimals, addition/removal and business fields without mutation", () => {
  const before = [line, { ...line, id: "duplicate", orden: 1, cantidad: 5 }, { ...line, id: "removed", loteId: "removed-lot", orden: 2 }];
  const after = [{ ...line, id: "new-uuid", orden: 4, costoUnitario: "0.1000", productoNombre: "Renombrado" }, { ...line, id: "changed", orden: 5, cantidad: 6, cantidadPresentacion: 3 }, { ...line, id: "added", loteId: "new-lot", orden: 6 }];
  const original = JSON.stringify([before, after]);
  const diff = diffLineas(before, after);
  expect(diff.map(d => d.tipo)).toEqual(["sinCambios", "modificada", "agregada", "eliminada"]);
  expect(diff[1].campos).toEqual(["cantidad", "cantidadPresentacion"]);
  expect(JSON.stringify([before, after])).toBe(original);
  expect(diffLineas([], [line])[0].tipo).toBe("agregada");
  expect(diffLineas([line], [ { ...line, costoUnitario: null } ])[0].campos).toEqual(["costoUnitario"]);
});

it("exposes ordered timeline selection and a custom diff renderer for T-32", () => {
  const select = vi.fn();
  const changes = vi.fn(() => <p>Cambios personalizados</p>);
  render(<VersionTimeline versiones={detail.versiones} selectedNumero={2} onSelect={select} authorName={() => "Autora"} renderChanges={changes} />);
  const buttons = screen.getAllByRole("button");
  expect(buttons.map(b => b.textContent)).toEqual(["Versión 1", "Versión 2"]);
  fireEvent.click(buttons[0]);
  expect(select).toHaveBeenCalledWith(1);
  expect(changes).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ tipo: "modificada", campos: ["cantidad"] })]), detail.versiones[0], detail.versiones[1]);
  expect(screen.getByText("Cambios personalizados")).toBeInTheDocument();
});

it("defaults admins to Todas, scopes Mías by own id and supports the vista deep link", async () => {
  setup("ADMIN", "/solicitudes?vista=mias");
  expect(screen.getByRole("switch", { name: "Mis solicitudes" })).toHaveAttribute("aria-checked", "true");
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/solicitudes?solicitante=admin&page=1&limit=20"));
  fireEvent.click(screen.getByRole("switch", { name: "Mis solicitudes" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/solicitudes?page=1&limit=20"));
  fireEvent.click(screen.getByRole("switch", { name: "Mis solicitudes" }));
  expect(screen.getByRole("switch", { name: "Mis solicitudes" })).toHaveAttribute("aria-checked", "true");
});

it("hides the scope toggle for operators and opens the full-screen panel from id", async () => {
  setup("OPERATOR", "/solicitudes?id=request&vista=mias");
  expect(screen.queryByRole("switch", { name: "Mis solicitudes" })).not.toBeInTheDocument();
  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByText("Producto corregido")).toBeInTheDocument();
  expect(dialog).toHaveClass("screen-modal", "inset-0");
  expect(dialog).not.toHaveClass("right-0", "md:max-w-5xl");
  fireEvent.click(within(dialog).getByRole("button", { name: "Cerrar" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

it("keeps advanced filters applied in Básico and shows invoice fields only for Ingreso or Todos", async () => {
  setup();
  await screen.findByRole("button", { name: "Revisar SOL-33" });
  expect(screen.getByRole("switch", { name: "Mis solicitudes" })).toHaveAttribute("aria-checked", "false");
  expect(screen.queryByLabelText("Factura")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Avanzado" }));
  fireEvent.change(screen.getByLabelText("Factura"), { target: { value: "F-33" } });
  fireEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/solicitudes?numeroFactura=F-33&page=1&limit=20"));
  expect(screen.queryByRole("button", { name: "Aplicar filtros" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Limpiar filtros" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Básico" }));
  expect(screen.queryByLabelText("Factura")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Avanzado" }));
  expect(screen.getByLabelText("Factura")).toHaveValue("F-33");
  fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "DESPACHO" } });
  expect(screen.queryByLabelText("Factura")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Proveedor")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "INGRESO" } });
  expect(screen.getByLabelText("Factura")).toHaveValue("F-33");
});

it("exports Excel through the shared menu with the current request scope", async () => {
  const { fetch, click } = mockDownload();
  setup("ADMIN", "/solicitudes?vista=mias");
  await userEvent.setup().click(screen.getByRole("button", { name: "Exportar" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Excel" }));
  await waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(fetch).toHaveBeenCalledWith("/api/v1/solicitudes/export?solicitante=admin&format=xlsx", expect.any(Object));
});

it("places scope under export and filter mode at the top right, without the applied-filter note", async () => {
  setup();
  await screen.findByRole("button", { name: "Revisar SOL-33" });
  const scope = screen.getByRole("switch", { name: "Mis solicitudes" });
  expect(scope.parentElement).toContainElement(screen.getByRole("button", { name: "Exportar" }));
  expect(scope.parentElement).toHaveClass("items-end", "flex-col");
  const form = screen.getByRole("form", { name: "Filtros de solicitudes" });
  const mode = within(form).getByRole("radiogroup", { name: "Modo de filtros" });
  expect(mode.parentElement).toHaveClass("justify-self-end", "xl:col-start-2");
  expect(mode.compareDocumentPosition(screen.getByLabelText("Tipo")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText(/El listado y la exportación usan/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Las fechas corresponden a la creación/)).not.toBeInTheDocument();
});

it("keeps rows while paging but clears them when the user's role changes", async () => {
  setup();
  expect(await screen.findByRole("button", { name: "Revisar SOL-33" })).toBeInTheDocument();
  vi.mocked(api.get).mockImplementation(path => path.startsWith("/solicitudes?") ? new Promise(() => {}) : mockRequests(path));
  fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/solicitudes?page=2&limit=20"));
  expect(screen.getByRole("button", { name: "Revisar SOL-33" })).toBeInTheDocument();
  const { act } = await import("@testing-library/react");
  act(() => { useAuthStore.setState({ user: { id: "admin", nombre: "Luis", email: "user@test.dev", rol: "OPERATOR" } }); });
  expect(screen.queryByRole("button", { name: "Revisar SOL-33" })).not.toBeInTheDocument();
});

it("returns focus to the review button after closing the detail", async () => {
  setup();
  const trigger = await screen.findByRole("button", { name: "Revisar SOL-33" });
  fireEvent.click(trigger);
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cerrar" }));
  await waitFor(() => expect(trigger).toHaveFocus());
});

it("starts an admin on the pending requests and lets them see everything", async () => {
  vi.mocked(api.get).mockImplementation(path => path === "/solicitudes?estado=PENDIENTE&page=1&limit=20"
    ? Promise.resolve({ data: [{ ...detail, id: "open", referencia: "SOL-40", estado: "PENDIENTE" }], meta: { total: 1 } }) : mockRequests(path));
  setup();
  expect(await screen.findByRole("button", { name: "Revisar SOL-40" })).toBeInTheDocument();
  expect(screen.getByLabelText("Estado")).toHaveValue("PENDIENTE");
  expect(api.get).not.toHaveBeenCalledWith("/solicitudes?page=1&limit=20");
  fireEvent.click(screen.getByRole("button", { name: "Quitar filtro Estado: Pendiente" }));
  expect(await screen.findByRole("button", { name: "Revisar SOL-33" })).toBeInTheDocument();
  expect(screen.getByLabelText("Estado")).toHaveValue("");
  expect(screen.queryByRole("group", { name: "Filtros activos" })).not.toBeInTheDocument();
});

it("does not preselect pending for operators", async () => {
  setup("OPERATOR");
  await screen.findByRole("button", { name: "Revisar SOL-33" });
  expect(api.get).not.toHaveBeenCalledWith("/solicitudes?estado=PENDIENTE&page=1&limit=20");
});

it("shows hidden filters as removable chips and drops invoice filters for other types", async () => {
  setup();
  await screen.findByRole("button", { name: "Revisar SOL-33" });
  fireEvent.click(screen.getByRole("radio", { name: "Avanzado" }));
  fireEvent.change(screen.getByLabelText("Factura"), { target: { value: "F-33" } });
  fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-11-01" } });
  fireEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }));
  fireEvent.click(screen.getByRole("radio", { name: "Básico" }));
  const chips = screen.getByRole("group", { name: "Filtros activos" });
  expect(within(chips).getAllByRole("button")).toHaveLength(2);
  fireEvent.click(within(chips).getByRole("button", { name: "Quitar filtro Factura: F-33" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/solicitudes?desde=2026-11-01&page=1&limit=20"));
  fireEvent.click(screen.getByRole("radio", { name: "Avanzado" }));
  fireEvent.change(screen.getByLabelText("Factura"), { target: { value: "F-99" } });
  fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "DESPACHO" } });
  fireEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/solicitudes?tipo=DESPACHO&desde=2026-11-01&page=1&limit=20"));
});
