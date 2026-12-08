import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { SidePanel } from "./SidePanel";
import { Button } from "./Button";

it("provides a named dialog, scrolling form, pinned footer and trapped focus; Escape restores focus", async () => {
  const submit = vi.fn(event => event.preventDefault());
  function Example() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>Abrir</button>{open && <SidePanel open onClose={() => setOpen(false)} title="Devolver" description="Revisa las unidades." onSubmit={submit} footer={<Button type="submit">Confirmar</Button>}><label>Cantidad<input defaultValue="1" /></label></SidePanel>}</>;
  }
  render(<Example />);
  const user = userEvent.setup();
  const trigger = screen.getByRole("button", { name: "Abrir" });
  await user.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Devolver" });
  expect(dialog).toHaveAccessibleDescription("Revisa las unidades.");
  expect(dialog).toHaveClass("right-0", "w-full", "sm:max-w-md", "motion-reduce:animate-none");
  const confirm = within(dialog).getByRole("button", { name: "Confirmar" });
  expect(confirm.closest("form")).toContainElement(screen.getByLabelText("Cantidad"));
  expect(screen.getByLabelText("Cantidad").parentElement?.parentElement).toHaveClass("overflow-y-auto");
  expect(confirm.closest('[class*="safe-area-inset-bottom"]')).toHaveClass("shrink-0");
  expect(screen.getByRole("button", { name: "Cerrar" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(confirm).toHaveFocus();
  await user.click(confirm);
  expect(submit).toHaveBeenCalledOnce();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: "Cerrar" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
