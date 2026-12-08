import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalDescription } from "./Modal";
import { Select } from "./Select";

it("wraps all sections in a form, submits from its pinned footer and closes without submitting", async () => {
  const onSubmit = vi.fn(event => event.preventDefault());
  const onClose = vi.fn();
  render(<Modal open onClose={onClose} onSubmit={onSubmit}>
    <ModalHeader><ModalTitle>Editar producto</ModalTitle><ModalDescription>Cambia el nombre.</ModalDescription></ModalHeader>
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

it("keeps a native select enabled and tappable inside the focus-trapped modal", async () => {
  const changed = vi.fn();
  render(<Modal open onClose={() => {}}><ModalHeader><ModalTitle>Producto</ModalTitle><ModalDescription>Elige una categoría.</ModalDescription></ModalHeader>
    <ModalBody><Select label="Categoría" required placeholder="Elegir" options={[{ value: "1", label: "Alimentos" }]} onChange={changed} /></ModalBody>
  </Modal>);
  const select = screen.getByRole("combobox", { name: "Categoría" });
  expect(select).toBeEnabled();
  expect(select).toBeRequired();
  const user = userEvent.setup();
  await user.pointer([{ keys: "[TouchA>]", target: select }, { keys: "[/TouchA]" }]);
  await user.selectOptions(select, "1");
  expect(select).toHaveValue("1");
  expect(select).toHaveFocus();
  expect(changed).toHaveBeenCalledOnce();
  expect(screen.getByRole("dialog")).toContainElement(select);
});

it("leaves existing children unwrapped and keeps modal focus trapped", async () => {
  const onClose = vi.fn();
  render(<Modal open onClose={onClose}><ModalHeader><ModalTitle>Existente</ModalTitle><ModalDescription>Descripción</ModalDescription></ModalHeader><ModalBody><button>Acción</button></ModalBody></Modal>);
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

it("styles accessible titles and descriptions and accepts custom classes and children", () => {
  render(<Modal open onClose={() => {}}>
    <ModalHeader>
      <ModalTitle className="text-teal-900">Aprobar solicitud</ModalTitle>
      <ModalDescription className="mb-4">Revisa los cambios.<span className="font-medium text-amber-900">Tu propia solicitud</span></ModalDescription>
    </ModalHeader>
  </Modal>);
  const title = screen.getByRole("heading", { name: "Aprobar solicitud" });
  const description = screen.getByText("Revisa los cambios.");
  expect(title).toHaveClass("text-lg", "font-semibold", "text-teal-900");
  expect(description).toHaveClass("mt-3", "text-sm", "text-gray-500", "mb-4");
  expect(description).toContainElement(screen.getByText("Tu propia solicitud"));
  expect(screen.getByRole("dialog")).toHaveAccessibleName("Aprobar solicitud");
  expect(screen.getByRole("dialog")).toHaveAccessibleDescription("Revisa los cambios.Tu propia solicitud");
});
