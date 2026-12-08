import { createRef, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { NumberField } from "./NumberField";

it("can be cleared and retyped without clamping and preserves incomplete and invalid text", async () => {
  const changed = vi.fn();
  function Field() {
    const [value, setValue] = useState<number | null>(12);
    return <NumberField label="Cantidad" value={value} min={10} max={20} onValueChange={next => { changed(next); setValue(next); }} />;
  }
  render(<Field />);
  const input = screen.getByRole("textbox", { name: "Cantidad" });
  expect(input).toHaveAttribute("inputmode", "numeric");
  await userEvent.clear(input);
  expect(input).toHaveValue("");
  expect(changed).toHaveBeenLastCalledWith(null);
  await userEvent.type(input, "-");
  expect(input).toHaveValue("-");
  expect(changed).toHaveBeenLastCalledWith(null);
  expect(input).toBeInvalid();
  await userEvent.type(input, "2");
  expect(input).toHaveValue("-2");
  expect(changed).toHaveBeenLastCalledWith(-2);
  await userEvent.clear(input);
  await userEvent.type(input, "15");
  expect(input).toHaveValue("15");
  expect(changed).toHaveBeenLastCalledWith(15);
  expect(input).toBeValid();
  fireEvent.change(input, { target: { value: "12x" } });
  expect(input).toHaveValue("12x");
  expect(changed).toHaveBeenLastCalledWith(null);
  fireEvent.change(input, { target: { value: "1.5" } });
  expect(changed).toHaveBeenLastCalledWith(null);
});

it("supports decimals, native required submission, bounds, steps, external resets and forwarded input attributes", async () => {
  const ref = createRef<HTMLInputElement>();
  const onValueChange = vi.fn();
  const onSubmit = vi.fn(event => event.preventDefault());
  function Form({ value }: { value: number | null }) {
    const [number, setNumber] = useState(value);
    return <form onSubmit={onSubmit}><NumberField ref={ref} label="Medida" name="medida" value={number} integer={false} required min={0} max={5} step={0.25}
      error="Revisa la medida" onValueChange={next => { onValueChange(next); setNumber(next); }} /><button>Guardar</button></form>;
  }
  const { unmount } = render(<Form value={null} />);
  const input = screen.getByRole("textbox", { name: "Medida" });
  expect(ref.current).toBe(input);
  expect(input).toHaveAttribute("name", "medida");
  expect(input).toHaveAttribute("inputmode", "decimal");
  expect(input).toBeRequired();
  expect(screen.getByText("Revisa la medida")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
  expect(onSubmit).not.toHaveBeenCalled();
  await userEvent.type(input, "0.25");
  expect(input).toHaveValue("0.25");
  expect(onValueChange).toHaveBeenLastCalledWith(0.25);
  await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
  expect(onSubmit).toHaveBeenCalledOnce();
  for (const raw of ["-1", "6", "0.3"]) {
    fireEvent.change(input, { target: { value: raw } });
    expect(input).toHaveValue(raw);
    expect(input).toBeInvalid();
  }
  unmount();
  const { rerender } = render(<NumberField label="Cantidad" value={2} onValueChange={onValueChange} disabled />);
  expect(screen.getByRole("textbox")).toBeDisabled();
  rerender(<NumberField label="Cantidad" value={7} onValueChange={onValueChange} />);
  expect(screen.getByRole("textbox")).toHaveValue("7");
  rerender(<NumberField label="Cantidad" value={null} onValueChange={onValueChange} />);
  expect(screen.getByRole("textbox")).toHaveValue("");
});
