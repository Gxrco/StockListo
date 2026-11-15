import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ToastProvider, toast } from "./Toast";

afterEach(() => vi.useRealTimers());
it("caps the stack at three most recent notifications in the live region", () => {
  render(<ToastProvider><span>Contenido</span></ToastProvider>);
  act(() => { toast.info("Uno"); toast.success("Dos"); toast.error("Tres"); toast.info("Cuatro"); });
  expect(screen.queryByText("Uno")).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Cerrar notificación" })).toHaveLength(3);
  expect(screen.getByText("Dos").parentElement?.parentElement).toHaveAttribute("aria-live", "polite");
  expect(screen.getByText("Dos").parentElement?.parentElement).toHaveClass("bottom-[calc(1rem+env(safe-area-inset-bottom))]");
});

it("preserves entering, visible, leaving and removal, including manual close", () => {
  vi.useFakeTimers();
  render(<ToastProvider><span>Contenido</span></ToastProvider>);
  act(() => toast.success("Guardado"));
  const item = screen.getByText("Guardado").parentElement;
  expect(item).toHaveAttribute("data-state", "entering");
  expect(item).toHaveClass("motion-reduce:animate-none");
  act(() => vi.advanceTimersByTime(200));
  expect(item).toHaveAttribute("data-state", "visible");
  act(() => vi.advanceTimersByTime(4000));
  expect(item).toHaveAttribute("data-state", "leaving");
  act(() => vi.advanceTimersByTime(200));
  expect(screen.queryByText("Guardado")).not.toBeInTheDocument();
  act(() => toast.error("Error"));
  const close = screen.getByRole("button", { name: "Cerrar notificación" });
  expect(close).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11");
  fireEvent.click(close);
  expect(screen.getByText("Error").parentElement).toHaveAttribute("data-state", "leaving");
  act(() => vi.advanceTimersByTime(200));
  expect(screen.queryByText("Error")).not.toBeInTheDocument();
});
