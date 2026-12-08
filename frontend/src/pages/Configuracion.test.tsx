import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/components/ui/Toast";
import Configuracion from "./Configuracion";

vi.mock("@/lib/api", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/api")>(), api: { get: vi.fn(), patch: vi.fn() } }));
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
