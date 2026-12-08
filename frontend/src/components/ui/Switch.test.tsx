import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Switch } from "./Switch";

it("toggles through its label, Space and Enter with switch semantics", async () => {
  function Example() { const [checked, setChecked] = useState(false); return <Switch label="Mis solicitudes" checked={checked} onCheckedChange={setChecked} />; }
  render(<Example />);
  const control = screen.getByRole("switch", { name: "Mis solicitudes" });
  expect(control).toHaveAttribute("aria-checked", "false");
  expect(control).toHaveClass("min-h-11", "min-w-11");
  const user = userEvent.setup();
  await user.click(screen.getByText("Mis solicitudes"));
  expect(control).toHaveAttribute("aria-checked", "true");
  await user.keyboard(" ");
  expect(control).toHaveAttribute("aria-checked", "false");
  await user.keyboard("{Enter}");
  expect(control).toHaveAttribute("aria-checked", "true");
});

it("does not toggle when disabled", async () => {
  const change = vi.fn();
  render(<Switch label="Mis solicitudes" checked disabled onCheckedChange={change} />);
  await userEvent.click(screen.getByRole("switch"));
  expect(change).not.toHaveBeenCalled();
});
