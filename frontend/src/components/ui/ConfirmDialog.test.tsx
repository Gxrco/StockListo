import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { ConfirmDialog } from "./ConfirmDialog";

it("labels the confirmation, starts on cancel, and handles keyboard dismissal", async () => {
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  render(<ConfirmDialog open onClose={onClose} onConfirm={onConfirm} title="Desactivar categoría" description="Dejará de estar disponible." confirmLabel="Desactivar" destructive />);
  expect(screen.getByRole("dialog", { name: "Desactivar categoría" })).toHaveAccessibleDescription("Dejará de estar disponible.");
  await waitFor(() => expect(screen.getByRole("button", { name: "Cancelar" })).toHaveFocus());
  await userEvent.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledOnce();
  expect(onConfirm).not.toHaveBeenCalled();
});

it("blocks dismissal and duplicate confirmation while loading", async () => {
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  render(<ConfirmDialog open loading onClose={onClose} onConfirm={onConfirm} title="Desactivar proveedor" description="Espera a que termine." />);
  expect(screen.getByRole("button", { name: "Confirmar" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Cancelar" })).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  expect(onClose).not.toHaveBeenCalled();
});


it("uses a custom cancel label and keeps initial focus on cancel", async () => {
  const onClose = vi.fn();
  render(<ConfirmDialog open onClose={onClose} onConfirm={vi.fn()} title="Revisar constancia" description="Despacho confirmado." cancelLabel="Ver más tarde" />);
  const cancel = screen.getByRole("button", { name: "Ver más tarde" });
  await waitFor(() => expect(cancel).toHaveFocus());
  await userEvent.click(cancel);
  expect(onClose).toHaveBeenCalledOnce();
});

it("hides cancel and focuses the only confirmation button when opened", async () => {
  const onConfirm = vi.fn();
  const props = { onClose: vi.fn(), onConfirm, title: "Constancia", description: "Puedes consultarla en Solicitudes", confirmLabel: "Entendido", hideCancel: true };
  const view = render(<ConfirmDialog {...props} open={false} />);
  view.rerender(<ConfirmDialog {...props} open />);
  expect(screen.getAllByRole("button")).toHaveLength(1);
  const confirm = screen.getByRole("button", { name: "Entendido" });
  await waitFor(() => expect(confirm).toHaveFocus());
  await userEvent.keyboard("{Enter}");
  expect(onConfirm).toHaveBeenCalledOnce();
});
