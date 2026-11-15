import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Input } from "./Input";
import { Select } from "./Select";
import { Button } from "./Button";

it("associates labels and keeps desktop density with responsive text and coarse-pointer targets", () => {
  render(<><Input label="Nombre" /><Select label="Categoría" options={[{ value: "1", label: "Una" }]} /><Button size="sm" loading>Guardar</Button></>);
  for (const control of [screen.getByRole("textbox", { name: "Nombre" }), screen.getByRole("combobox", { name: "Categoría" })]) {
    expect(control).toHaveClass("text-base", "md:text-sm", "pointer-coarse:min-h-11");
  }
  const button = screen.getByRole("button", { name: "Guardar" });
  expect(button).toHaveClass("h-8", "pointer-coarse:min-h-11", "pointer-coarse:min-w-11");
  expect(button.firstElementChild).toHaveClass("motion-reduce:animate-none");
});
