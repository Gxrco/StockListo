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
  const input = await screen.findByRole("spinbutton");
  expect(screen.queryByRole("switch", { name: "Solicitudes de ingreso" })).not.toBeInTheDocument();
  expect(screen.queryByRole("switch", { name: "Solicitudes de despacho" })).not.toBeInTheDocument();
  expect(screen.queryByText("no aplicado todavía")).not.toBeInTheDocument();
  expect(screen.queryByText(/Controlaría notificaciones de solicitudes/)).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: "60" } });
  fireEvent.blur(input);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Valor rechazado"));
  await waitFor(() => expect(screen.getByRole("spinbutton")).toHaveValue(30));
  expect(api.patch).toHaveBeenCalledWith("/config", { diasAnticipacionVencimiento: 60 });
  const patchBody = vi.mocked(api.patch).mock.calls[0][1];
  expect(patchBody).not.toHaveProperty("alertasIngresoPendiente");
  expect(patchBody).not.toHaveProperty("alertasDespachoPendiente");
});
