import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";

afterEach(() => vi.unstubAllGlobals());

it("keeps the desktop sidebar at viewport height with scrollable navigation", () => {
  render(<MemoryRouter><Sidebar /></MemoryRouter>);
  const nav = screen.getByRole("navigation", { name: "Navegación principal" });
  const aside = nav.closest("aside");
  expect(aside).toHaveClass("sticky", "top-0", "h-screen", "supports-[height:100dvh]:h-dvh");
  expect(aside).not.toHaveClass("min-h-screen");
  expect(nav).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");
  expect(nav).toHaveClass("sidebar-nav");
  expect(aside).not.toHaveClass("px-3");
  expect(nav).not.toHaveClass("px-3");
  expect(nav.firstElementChild).toHaveClass("px-3");
  expect(aside?.firstElementChild).toHaveClass("shrink-0");
});

it("uses lg for persistent navigation and traps focus in the drawer, closing on navigation", async () => {
  render(<MemoryRouter><Sidebar /></MemoryRouter>);
  const navs = screen.getAllByRole("navigation", { name: "Navegación principal" });
  expect(navs[0].parentElement?.parentElement).toHaveClass("hidden", "lg:flex");
  const trigger = screen.getByRole("button", { name: "Abrir menú" });
  expect(trigger.closest("header")).toHaveClass("lg:hidden");
  await userEvent.click(trigger);
  const drawer = screen.getByRole("dialog", { name: "Menú principal" });
  expect(drawer).toHaveClass("inset-y-0", "overflow-y-auto");
  expect(drawer).toHaveClass("w-full", "max-w-none");
  expect(drawer).not.toHaveClass("max-w-[calc(100%-2rem)]");
  expect(within(drawer).getByRole("navigation").closest("aside")).toHaveClass("w-full", "lg:w-60");
  expect(within(drawer).getByRole("navigation")).toHaveClass("min-h-0", "overflow-y-auto");
  const close = within(drawer).getByRole("button", { name: "Cerrar menú" });
  expect(close).toHaveClass("z-10", "pointer-coarse:min-h-11", "pointer-coarse:min-w-11");
  expect(close).toHaveFocus();
  await userEvent.tab({ shift: true });
  expect(drawer).toContainElement(document.activeElement as HTMLElement);
  await userEvent.click(within(drawer).getByRole("link", { name: "Inventario" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

it("closes for programmatic route changes and when resizing into desktop", async () => {
  let onResize = () => {};
  let desktop = false;
  vi.stubGlobal("matchMedia", () => ({ get matches() { return desktop; }, addEventListener: (_type: string, callback: () => void) => { onResize = callback; }, removeEventListener: vi.fn() }));
  let navigate!: ReturnType<typeof useNavigate>;
  function Shell() { navigate = useNavigate(); return <Sidebar />; }
  render(<MemoryRouter><Shell /></MemoryRouter>);
  await userEvent.click(screen.getByRole("button", { name: "Abrir menú" }));
  act(() => navigate("/kardex"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Abrir menú" }));
  act(() => { desktop = true; onResize(); });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
