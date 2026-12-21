import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { HTMLAttributes, ReactNode } from "react";
import type { ModalProps } from "@/components/ui/Modal";
import type { SolicitudHeader } from "./types";
import { RequestActions } from "./RequestActions";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";

vi.mock("@/components/ui/Modal", () => {
  const Block = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Modal: ({ children, open }: ModalProps) => <section data-test-modal data-open={open}>{children}</section>,
    ModalHeader: Block, ModalBody: Block, ModalFooter: Block,
    ModalTitle: ({ children }: HTMLAttributes<HTMLHeadingElement>) => <h2>{children}</h2>,
    ModalDescription: Block,
  };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); useAuthStore.setState({ user: null, tokens: null }); });
it("retains the approval preview while closing and disables its query", async () => {
  useAuthStore.setState({ user: { id: "admin", nombre: "Ana", email: "a@example.com", rol: "ADMIN" } });
  const get = vi.spyOn(api, "get").mockResolvedValue({ data: { lineas: [], solicitante: { id: "operator", nombre: "Olga" }, createdAt: "2026-12-08T12:00:00Z", esperaSegundos: 0, totalCosto: "2.50", previewDisponible: true, preview: null } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const request = { id: "r", referencia: "SOL-1", estado: "PENDIENTE", alertaId: "a", solicitanteId: "operator" } as SolicitudHeader;
  render(<QueryClientProvider client={client}><RequestActions request={request} panel /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Aprobar" }));
  const preview = await screen.findByText(/Solicitó: Olga/);
  const modal = preview.closest("[data-test-modal]") as HTMLElement;
  const count = get.mock.calls.length;
  fireEvent.click(within(modal).getByRole("button", { name: "Volver" }));
  expect(modal).toHaveAttribute("data-open", "false");
  expect(preview).toBeInTheDocument();
  await client.invalidateQueries({ queryKey: ["request-detail"] });
  await waitFor(() => expect(get).toHaveBeenCalledTimes(count));
});
