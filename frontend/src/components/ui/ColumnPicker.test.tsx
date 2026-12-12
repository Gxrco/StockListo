import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ColumnPicker, normalizeKardexColumns, readKardexColumns, saveKardexColumns } from "./ColumnPicker";

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });
function Picker() {
  const [columns, setColumns] = useState(readKardexColumns);
  return <ColumnPicker value={columns} onChange={value => { setColumns(value); saveKardexColumns(value); }} />;
}
it("keeps mandatory columns checked and disabled, persists choices and resets by keyboard", async () => {
  localStorage.setItem("stocklisto-kardex-columns", '["tipo", "unknown"]');
  const { unmount } = render(<Picker />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Columnas (4/9)" }));
  for (const name of ["Fecha", "Cantidad", "Saldo"]) {
    expect(screen.getByRole("menuitemcheckbox", { name })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("menuitemcheckbox", { name })).toHaveAttribute("aria-disabled", "true");
  }
  await user.click(screen.getByRole("menuitemcheckbox", { name: "Tipo" }));
  expect(readKardexColumns()).toEqual(["fecha", "cantidad", "saldo"]);
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "Columnas (3/9)" })).toHaveFocus();
  unmount();
  render(<Picker />);
  expect(screen.getByRole("button", { name: "Columnas (3/9)" })).toBeInTheDocument();
  await user.tab();
  await user.keyboard("{ArrowDown}{End}{Enter}");
  expect(readKardexColumns()).toEqual(normalizeKardexColumns());
});
it("defaults safely when storage is malformed or inaccessible", () => {
  for (const value of ["bad json", "{}", '[1]']) {
    localStorage.setItem("stocklisto-kardex-columns", value);
    expect(readKardexColumns()).toHaveLength(9);
  }
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
  expect(readKardexColumns()).toHaveLength(9);
  expect(() => saveKardexColumns([])).not.toThrow();
});
