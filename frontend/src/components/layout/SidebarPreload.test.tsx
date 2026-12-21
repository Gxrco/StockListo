import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";
import { preloadRoute } from "@/lib/lazyPage";

vi.mock("@/lib/lazyPage", () => ({ preloadRoute: vi.fn() }));
it("preloads a navigation destination on pointer entry and keyboard focus", () => {
  render(<MemoryRouter><Sidebar /></MemoryRouter>);
  const link = screen.getByRole("link", { name: "Inventario" });
  fireEvent.pointerEnter(link);
  expect(preloadRoute).toHaveBeenLastCalledWith("/inventario");
  fireEvent.focus(link);
  expect(preloadRoute).toHaveBeenCalledTimes(2);
});
