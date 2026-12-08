import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { SegmentedControl } from "./SegmentedControl";

const options = [{ value: "tabla", label: "Tabla", icon: <span>icono</span> }, { value: "tarjetas", label: "Tarjetas" }];

it("uses one tab stop, radio semantics and wrapping arrow keys, Home and End", async () => {
  function Control() {
    const [value, onChange] = useState("tabla");
    return <><SegmentedControl aria-label="Vista" options={options} value={value} onChange={onChange} /><button>Otro</button></>;
  }
  render(<Control />);
  expect(screen.getByRole("radiogroup", { name: "Vista" })).toHaveClass("flex-wrap", "max-w-full");
  const table = screen.getByRole("radio", { name: "Tabla" }), cards = screen.getByRole("radio", { name: "Tarjetas" });
  expect(table).toBeChecked();
  expect(cards).toHaveAttribute("tabindex", "-1");
  expect(table).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11");
  await userEvent.tab();
  expect(table).toHaveFocus();
  for (const key of ["{ArrowRight}", "{ArrowLeft}", "{ArrowUp}", "{ArrowDown}", "{End}", "{Home}"]) {
    await userEvent.keyboard(key);
    const expected = ["{ArrowRight}", "{ArrowUp}", "{End}"].includes(key) ? cards : table;
    expect(expected).toHaveFocus(); expect(expected).toBeChecked();
  }
  await userEvent.tab();
  expect(screen.getByRole("button", { name: "Otro" })).toHaveFocus();
  await userEvent.click(cards);
  expect(cards).toBeChecked();
});

it("allows keyboard entry with no selected option and does not submit forms", async () => {
  const onChange = vi.fn(), onSubmit = vi.fn(event => event.preventDefault());
  render(<form onSubmit={onSubmit}><SegmentedControl aria-label="Vista" options={options} value="" onChange={onChange} /></form>);
  await userEvent.tab();
  expect(screen.getByRole("radio", { name: "Tabla" })).toHaveFocus();
  await userEvent.keyboard(" ");
  expect(onChange).toHaveBeenCalledWith("tabla");
  expect(onSubmit).not.toHaveBeenCalled();
});
