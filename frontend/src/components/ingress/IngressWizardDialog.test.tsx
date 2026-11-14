import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { IngressWizardDialog } from "./IngressWizardDialog";

vi.mock("@/lib/api", async (original) => ({
  ...await original<typeof import("@/lib/api")>(),
  api: { get: vi.fn(), post: vi.fn() },
}));
vi.mock("@/components/ui/Toast", () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));

async function openCosts() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <IngressWizardDialog open onClose={vi.fn()} />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByText("Café"));
  fireEvent.change(screen.getByLabelText(/Cantidad/), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText(/Unidades por/), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText("N° Factura"), { target: { value: "FAC-42" } });
  fireEvent.click(screen.getByText("Continuar"));
  await screen.findByText("Costos del lote");
}

describe("ingress wizard", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockImplementation(async (path) => path.startsWith("/products")
      ? { data: [{ id: "p1", nombre: "Café", codigo: "C1", unidadBase: "unidad" }] } as never
      : { data: [] } as never);
    vi.mocked(api.post).mockResolvedValue({ data: {} });
    vi.clearAllMocks();
  });

  it("shows a visible error when no cost is provided", async () => {
    await openCosts();
    fireEvent.click(screen.getByText("Revisar"));
    expect(await screen.findByText("Ingresa un costo válido mayor a 0")).toBeVisible();
  });

  it.each(["total", "unitario"])("posts exactly one string cost in %s mode and preserves navigation", async (mode) => {
    await openCosts();
    fireEvent.change(screen.getByLabelText("Costo total del lote (Q)"), { target: { value: "12.5000" } });
    if (mode === "unitario") {
      fireEvent.click(screen.getByRole("button", { name: "Costo unitario" }));
      fireEvent.change(screen.getByLabelText("Costo por unidad (Q)"), { target: { value: "2.1250" } });
    }
    fireEvent.click(screen.getByText("Atrás"));
    expect(await screen.findByLabelText("N° Factura")).toHaveValue("FAC-42");
    expect(screen.getByLabelText(/Cantidad/)).toHaveValue(3);
    fireEvent.click(screen.getByText("Continuar"));
    const label = mode === "total" ? "Costo total del lote (Q)" : "Costo por unidad (Q)";
    expect(await screen.findByLabelText(label)).toHaveValue(mode === "total" ? 12.5 : 2.125);
    fireEvent.click(screen.getByText("Revisar"));
    await screen.findByText("Revisa los datos antes de confirmar");
    fireEvent.click(screen.getByText("Atrás"));
    expect(await screen.findByLabelText(label)).toHaveValue(mode === "total" ? 12.5 : 2.125);
    fireEvent.click(screen.getByText("Revisar"));
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar ingreso" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    const body = vi.mocked(api.post).mock.calls[0][1] as Record<string, unknown>;
    expect(body[mode === "total" ? "costoTotal" : "costoUnitario"]).toBe(mode === "total" ? "12.5000" : "2.1250");
    expect(body).not.toHaveProperty(mode === "total" ? "costoUnitario" : "costoTotal");
  });
});
