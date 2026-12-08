import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { AdjustmentForm } from "./AdjustmentForm";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toast";
vi.mock("@/lib/api", () => ({ api: { post: vi.fn() }, ApiError: class extends Error {} }));
vi.mock("@/components/ui/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const lot = { id: "lot", cantidadActual: 5, cantidadInicial: 10 };
function show(writeOff: boolean) {
  const close = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><AdjustmentForm lot={lot} writeOff={writeOff} onClose={close} /></QueryClientProvider>);
  return close;
}
it("confirms write-off using all current units and expiry reason", async () => {
  const close = show(true);
  vi.mocked(api.post).mockResolvedValue({ data: {} });
  expect(screen.getByLabelText("Cantidad (positiva o negativa)")).toHaveValue("-5");
  expect(screen.getByLabelText("Motivo")).toHaveValue("VENCIMIENTO");
  fireEvent.click(screen.getByRole("button", { name: "Registrar ajuste" }));
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole("dialog", { name: "Confirmar ajuste" })).getByRole("button", { name: "Confirmar ajuste" }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/ajustes", { loteId: "lot", cantidad: -5, motivo: "VENCIMIENTO", detalle: null }));
  await waitFor(() => expect(close).toHaveBeenCalled());
});
it("shows operator request feedback", async () => {
  show(false);
  vi.mocked(api.post).mockResolvedValue({ data: { requiresAuthorization: true } });
  fireEvent.change(screen.getByLabelText("Cantidad (positiva o negativa)"), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "CONTEO" } });
  fireEvent.change(screen.getByLabelText("Detalle"), { target: { value: "Conteo nuevo" } });
  fireEvent.click(screen.getByRole("button", { name: "Registrar ajuste" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Confirmar ajuste" })).getByRole("button", { name: "Confirmar ajuste" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Solicitud enviada"));
  expect(api.post).toHaveBeenCalledWith("/ajustes", { loteId: "lot", cantidad: 2, motivo: "CONTEO", detalle: "Conteo nuevo" });
});

it("keeps adjustment actions outside the scroll area and uses integer keyboard input", () => {
  show(false);
  const submit = screen.getByRole("button", {name:"Registrar ajuste"});
  expect(submit.closest('[class*="safe-area-inset-bottom"]')).toHaveClass("shrink-0");
  expect(submit.closest(".overflow-y-auto")).toBeNull();
  expect(submit.closest("form")).toContainElement(screen.getByLabelText("Cantidad (positiva o negativa)"));
  expect(screen.getByLabelText("Cantidad (positiva o negativa)")).toHaveAttribute("inputmode", "numeric");
});

it.each([false, true])("keeps a cleared adjustment or return empty before retyping (return: %s)", async returning => {
  render(<QueryClientProvider client={new QueryClient()}><AdjustmentForm lot={lot} writeOff={false} onClose={vi.fn()}
    correction={returning ? {solicitudId:"request", tipo:"DEVOLUCION", cantidad:2, motivo:"", detalle:"", despachoId:"note", lineaId:"line", cantidadRetornable:3} : undefined} /></QueryClientProvider>);
  const field = screen.getByLabelText(returning ? "Cantidad a devolver" : "Cantidad (positiva o negativa)");
  expect(field).toBeRequired();
  fireEvent.change(field, {target:{value:""}});
  expect(field).toHaveValue("");
  expect(field).toBeInvalid();
  expect(screen.getByRole("button", {name:returning ? "Enviar corrección" : "Registrar ajuste"})).toBeDisabled();
  fireEvent.change(field, {target:{value:"2"}});
  expect(field).toHaveValue("2");
  fireEvent.change(field, {target:{value: returning ? "4" : "6"}});
  expect(field).toBeInvalid();
  expect(api.post).not.toHaveBeenCalled();
});
