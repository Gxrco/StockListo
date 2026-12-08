import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Input } from "./Input";
import { Select } from "./Select";
import { Button } from "./Button";
import { Textarea } from "./Textarea";

it("associates labels and keeps desktop density with responsive text and coarse-pointer targets", () => {
  render(<><Input label="Nombre" /><Select label="Categoría" options={[{ value: "1", label: "Una" }]} /><Button size="sm" loading>Guardar</Button></>);
  for (const control of [screen.getByRole("textbox", { name: "Nombre" }), screen.getByRole("combobox", { name: "Categoría" })]) {
    expect(control).toHaveClass("text-base", "md:text-sm", "pointer-coarse:min-h-11");
  }
  const button = screen.getByRole("button", { name: "Guardar" });
  expect(button).toHaveClass("h-8", "pointer-coarse:min-h-11", "pointer-coarse:min-w-11");
  expect(button.firstElementChild).toHaveClass("motion-reduce:animate-none");
});

it("marks required labels visually without adding the asterisk to accessible names", () => {
  const { container } = render(<><Input label="Nombre" required /><Select label="Categoría" required placeholder="Elegir" options={[]} /><Textarea label="Motivo" required /><Input label="Opcional" /></>);
  for (const label of ["Nombre", "Categoría", "Motivo"]) {
    const control = screen.getByLabelText(label);
    expect(control).toBeRequired();
    expect(control).toHaveAccessibleName(label);
    const star = container.querySelector(`label[for="${control.id}"] span`);
    expect(star).toHaveAttribute("aria-hidden", "true");
    expect(star).toHaveClass("text-[hsl(var(--error))]");
    expect(star).toHaveTextContent("*");
  }
  expect(screen.getByLabelText("Opcional")).not.toBeRequired();
  expect(container.querySelectorAll('label span[aria-hidden="true"]')).toHaveLength(3);
  expect(container).not.toHaveTextContent("(obligatorio)");
});
