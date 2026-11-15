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
