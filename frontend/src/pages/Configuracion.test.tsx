import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/components/ui/Toast";
import Configuracion from "./Configuracion";

vi.mock("@/lib/api", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/api")>(), api: { get: vi.fn(), patch: vi.fn(), post: vi.fn() } }));
vi.mock("@/components/ui/Toast", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

it("hides unwired notifications, omits them from patches, and restores the numeric input after a rejected patch", async () => {
  const config = { alertasStockActivas: true, alertasVencimientoActivas: true, alertasIngresoPendiente: true, alertasDespachoPendiente: true, diasAnticipacionVencimiento: 30, requerirAuthIngresoOperador: true, requerirAuthDespacho: true, despachoAuthUmbralUnidades: 100, despachoAuthUmbralMonto: "1000.00" };
  vi.mocked(api.get).mockResolvedValue({ data: config });
  vi.mocked(api.patch).mockRejectedValue(new ApiError({ type: "validation_error", title: "Error", status: 422, detail: "Valor rechazado" }));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Configuracion /></QueryClientProvider>);
  const input = await screen.findByRole("textbox", {name:"Días de anticipación — vencimientos"});
  expect(screen.queryByRole("switch", { name: "Solicitudes de ingreso" })).not.toBeInTheDocument();
  expect(screen.queryByRole("switch", { name: "Solicitudes de despacho" })).not.toBeInTheDocument();
  expect(screen.queryByText("no aplicado todavía")).not.toBeInTheDocument();
  expect(screen.queryByText(/Controlaría notificaciones de solicitudes/)).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: "60" } });
  fireEvent.blur(input);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Valor rechazado"));
  await waitFor(() => expect(screen.getByRole("textbox", {name:"Días de anticipación — vencimientos"})).toHaveValue("30"));
  expect(api.patch).toHaveBeenCalledWith("/config", { diasAnticipacionVencimiento: 60 });
  const patchBody = vi.mocked(api.patch).mock.calls[0][1];
  expect(patchBody).not.toHaveProperty("alertasIngresoPendiente");
  expect(patchBody).not.toHaveProperty("alertasDespachoPendiente");
});

it("keeps cleared counters and money empty, patches only valid values with decimal-string amounts", async () => {
  vi.clearAllMocks();
  const config = {zonaHoraria:"America/Guatemala", alertasStockActivas:true, alertasVencimientoActivas:true, diasAnticipacionVencimiento:30, requerirAuthIngresoOperador:true, requerirAuthDespacho:true, despachoAuthUmbralUnidades:100, despachoAuthUmbralMonto:"1000.00"};
  vi.mocked(api.get).mockResolvedValue({data:config});
  vi.mocked(api.patch).mockImplementation(async (_path, patch) => ({data:{...config, ...patch as object}}));
  render(<QueryClientProvider client={new QueryClient()}><Configuracion /></QueryClientProvider>);
  const days = await screen.findByRole("textbox", {name:"Días de anticipación — vencimientos"});
  expect(days).toBeRequired();
  fireEvent.change(days, {target:{value:""}});
  fireEvent.blur(days);
  expect(days).toHaveValue("");
  expect(api.patch).not.toHaveBeenCalled();
  fireEvent.change(days, {target:{value:"400"}});
  fireEvent.blur(days);
  expect(days).toBeInvalid();
  expect(api.patch).not.toHaveBeenCalled();
  fireEvent.change(days, {target:{value:"45"}});
  fireEvent.blur(days);
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/config", {diasAnticipacionVencimiento:45}));
  fireEvent.mouseDown(screen.getByRole("tab", {name:"Autorizaciones"}), {button:0, ctrlKey:false});
  const units = screen.getByRole("textbox", {name:"Umbral de unidades para autorización"});
  const amount = screen.getByLabelText("Umbral de monto para autorización");
  expect(units).toBeRequired(); expect(amount).toBeRequired();
  expect(amount).toHaveAttribute("inputmode", "decimal");
  const calls = vi.mocked(api.patch).mock.calls.length;
  for (const field of [units, amount]) {
    fireEvent.change(field, {target:{value:""}});
    fireEvent.blur(field);
    expect(field).toBeInvalid();
  }
  expect(units).toHaveValue(""); expect(amount).toHaveValue(null);
  expect(api.patch).toHaveBeenCalledTimes(calls);
  fireEvent.change(units, {target:{value:"250"}});
  fireEvent.blur(units);
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/config", {despachoAuthUmbralUnidades:250}));
  fireEvent.change(amount, {target:{value:"900719925474.1250"}});
  fireEvent.blur(amount);
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/config", {despachoAuthUmbralMonto:"900719925474.1250"}));
});

it("suggests a prefix for a new category, announces its codes and rejects a taken one", async () => {
  vi.clearAllMocks();
  vi.mocked(api.get).mockImplementation(async path => path === "/categories"
    ? { data: [{ id: "hem", nombre: "Hematología", descripcion: null, prefijoCodigo: "HEM" }] } : { data: {} });
  vi.mocked(api.post).mockResolvedValue({ data: {} });
  vi.mocked(api.patch).mockResolvedValue({ data: {} });
  render(<QueryClientProvider client={new QueryClient()}><Configuracion /></QueryClientProvider>);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Categorías" }), { button: 0, ctrlKey: false });
  expect(await screen.findByText("HEM")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Nueva categoría" }));
  fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Hormonas" } });
  const prefix = screen.getByLabelText("Prefijo de código");
  expect(prefix).toHaveValue("HOR");
  expect(screen.getByText("HOR001, HOR002, HOR003…")).toBeInTheDocument();
  fireEvent.change(prefix, { target: { value: "hem" } });
  expect(screen.getByText(/Ya lo usa Hematología/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Guardar" })).toBeDisabled();
  fireEvent.change(prefix, { target: { value: "horm" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/categories", { nombre: "Hormonas", descripcion: undefined, prefijoCodigo: "HORM" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Categoría creada. Su primer código será HORM001"));

  fireEvent.click(screen.getByRole("button", { name: "Editar categoría Hematología" }));
  expect(screen.getByText(/los códigos actuales no cambian/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/categories/hem", { nombre: "Hematología", descripcion: undefined, prefijoCodigo: undefined }));
});

it("turns code suggestions off in Productos, apart from the category list", async () => {
  vi.clearAllMocks();
  const config = { sugerirCodigo: true };
  vi.mocked(api.get).mockImplementation(async path => ({ data: path === "/config" ? config : [] }));
  vi.mocked(api.patch).mockResolvedValue({ data: { ...config, sugerirCodigo: false } });
  render(<QueryClientProvider client={new QueryClient()}><Configuracion /></QueryClientProvider>);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Productos" }), { button: 0, ctrlKey: false });
  const toggle = await screen.findByRole("switch", { name: "Sugerir código al registrar productos" });
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/config", { sugerirCodigo: false }));
  await waitFor(() => expect(toggle).not.toBeChecked());
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Categorías" }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("button", { name: "Nueva categoría" }));
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Hormonas" } });
  expect(screen.getByText(/La sugerencia está desactivada/)).toBeInTheDocument();
});
