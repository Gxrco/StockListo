import * as Dialog from "@radix-ui/react-dialog";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "./Modal";

it("wraps all sections in a form, submits from its pinned footer and closes without submitting", async () => {
  const onSubmit = vi.fn(event => event.preventDefault());
  const onClose = vi.fn();
  render(<Modal open onClose={onClose} onSubmit={onSubmit}>
    <ModalHeader><Dialog.Title>Editar producto</Dialog.Title><Dialog.Description>Cambia el nombre.</Dialog.Description></ModalHeader>
    <ModalBody><label>Nombre<input required defaultValue="Manzana" /></label></ModalBody>
    <ModalFooter><button type="submit">Guardar</button></ModalFooter>
  </Modal>);
  const form = screen.getByRole("button", { name: "Guardar" }).closest("form");
  expect(form).toContainElement(screen.getByLabelText("Nombre"));
  expect(form).toHaveClass("flex", "min-h-0", "flex-col", "overflow-hidden");
  expect(screen.getByLabelText("Nombre").parentElement?.parentElement?.parentElement).toHaveClass("overflow-y-auto", "flex-1");
  expect(screen.getByRole("button", { name: "Guardar" }).parentElement?.parentElement).toHaveClass("shrink-0", "pb-[max(1rem,env(safe-area-inset-bottom))]");
  await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
  expect(onSubmit).toHaveBeenCalledOnce();
  fireEvent.submit(form!);
  expect(onSubmit).toHaveBeenCalledTimes(2);
  await userEvent.click(screen.getByRole("button", { name: "Cerrar" }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(onSubmit).toHaveBeenCalledTimes(2);
});

it("leaves existing children unwrapped and keeps modal focus trapped", async () => {
  const onClose = vi.fn();
  render(<Modal open onClose={onClose}><ModalHeader><Dialog.Title>Existente</Dialog.Title><Dialog.Description>Descripción</Dialog.Description></ModalHeader><ModalBody><button>Acción</button></ModalBody></Modal>);
  const close = screen.getByRole("button", { name: "Cerrar" });
  expect(screen.getByRole("button", { name: "Acción" }).closest("form")).toBeNull();
  expect(close).toHaveFocus();
  await userEvent.tab({ shift: true });
  expect(screen.getByRole("button", { name: "Acción" })).toHaveFocus();
  await userEvent.tab();
  expect(close).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledOnce();
});
