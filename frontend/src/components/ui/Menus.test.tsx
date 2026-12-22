import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { ExportMenu } from "./ExportMenu";
import { ActionMenu } from "./ActionMenu";

it("exports the selected format by keyboard and returns focus to its outline trigger", async () => {
  const onExport = vi.fn(async () => {});
  render(<form><ExportMenu formats={[{ id: "csv", label: "CSV" }, { id: "xlsx", label: "Excel" }]} onExport={onExport} /></form>);
  const trigger = screen.getByRole("button", { name: "Exportar" });
  expect(trigger).toHaveClass("border", "pointer-coarse:min-h-11");
  expect(trigger).toHaveAttribute("type", "button");
  await userEvent.tab();
  await userEvent.keyboard("{ArrowDown}");
  const first = await screen.findByRole("menuitem", { name: "CSV" });
  await waitFor(() => expect(first).toHaveFocus());
  expect(screen.getByRole("menu")).toHaveClass("max-w-[calc(100vw-1rem)]");
  await userEvent.keyboard("{ArrowDown}{Enter}");
  expect(onExport).toHaveBeenCalledOnce();
  expect(onExport).toHaveBeenCalledWith("xlsx");
  await waitFor(() => expect(trigger).toHaveFocus());
});

it("supports touch-pointer menu activation and disables exporting during loading or without formats", async () => {
  const onExport = vi.fn();
  const formats = [{ id: "csv", label: "CSV" }];
  const { rerender } = render(<ExportMenu formats={formats} onExport={onExport} />);
  const user = userEvent.setup();
  await user.pointer([{ keys: "[TouchA>]", target: screen.getByRole("button", { name: "Exportar" }) }, { keys: "[/TouchA]" }]);
  await user.click(await screen.findByRole("menuitem", { name: "CSV" }));
  expect(onExport).toHaveBeenCalledOnce();
  expect(onExport).toHaveBeenCalledWith("csv");
  rerender(<ExportMenu formats={formats} onExport={onExport} loading />);
  expect(screen.getByRole("button", { name: "Exportar" })).toBeDisabled();
  rerender(<ExportMenu formats={[]} onExport={onExport} />);
  expect(screen.getByRole("button", { name: "Exportar" })).toBeDisabled();
});

it("labels icon actions, skips disabled actions and styles destructive actions", async () => {
  const edit = vi.fn(), remove = vi.fn(), disabled = vi.fn();
  render(<ActionMenu label="Acciones de Manzana" items={[
    { label: "Editar", icon: <span>icono</span>, onSelect: edit },
    { label: "Bloqueada", onSelect: disabled, disabled: true },
    { label: "Eliminar", onSelect: remove, destructive: true },
  ]} />);
  const trigger = screen.getByRole("button", { name: "Acciones de Manzana" });
  expect(trigger).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11");
  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(screen.getByRole("menuitem", { name: "Editar" })).toHaveFocus());
  expect(screen.getByRole("menuitem", { name: "Bloqueada" })).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(screen.getByRole("menuitem", { name: "Bloqueada" }));
  expect(disabled).not.toHaveBeenCalled();
  const destructive = screen.getByRole("menuitem", { name: "Eliminar" });
  expect(destructive).toHaveClass("text-[hsl(var(--error))]", "pointer-coarse:min-h-11");
  await userEvent.keyboard("{ArrowDown}{Enter}");
  expect(remove).toHaveBeenCalledOnce();
  expect(edit).not.toHaveBeenCalled();
  await userEvent.click(trigger);
  await userEvent.click(screen.getByRole("menuitem", { name: "Editar" }));
  expect(edit).toHaveBeenCalledOnce();
});

it("closes an action menu on Escape and disables an empty menu", async () => {
  const { rerender } = render(<ActionMenu label="Acciones" items={[{ label: "Editar", onSelect: vi.fn() }]} />);
  await userEvent.click(screen.getByRole("button", { name: "Acciones" }));
  expect(screen.getByRole("menu")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  rerender(<ActionMenu label="Acciones" items={[]} />);
  expect(screen.getByRole("button", { name: "Acciones" })).toBeDisabled();
});

it("runs an action only after its menu has closed, so a dialog it opens cannot freeze the page", async () => {
  const seen: boolean[] = [];
  render(<ActionMenu label="Acciones" items={[{ label: "Editar", onSelect: () => seen.push(!!document.querySelector('[role="menu"]')) }]} />);
  fireEvent.keyDown(screen.getByRole("button", { name: "Acciones" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Editar" }));
  await waitFor(() => expect(seen).toEqual([false]));
  expect(document.body.style.pointerEvents).not.toBe("none");
});
