import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { gsap } from "@/lib/motion";
import { AnimatedNumber } from "./AnimatedNumber";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function allowMotion(matches: boolean) {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches })));
}
it("renders the final integer as plain text with reduced motion", () => {
  allowMotion(false);
  const tween = vi.spyOn(gsap, "to");
  render(<AnimatedNumber value={42} />);
  expect(screen.getByText("42")).not.toHaveAttribute("aria-hidden");
  expect(tween).not.toHaveBeenCalled();
});
it("keeps the final accessible value while digits count and updates the same node", () => {
  allowMotion(true);
  const tween = vi.spyOn(gsap, "to");
  const { container, rerender } = render(<AnimatedNumber value={42} />);
  const digits = container.querySelector('[aria-hidden="true"]')!;
  expect(screen.getByText("42")).not.toHaveAttribute("aria-hidden");
  tween.mock.results[0].value.progress(1);
  expect(digits.textContent).toBe("42");
  rerender(<AnimatedNumber value={67} />);
  expect(container.querySelector('[aria-hidden="true"]')).toBe(digits);
  expect(screen.getByText("67")).not.toHaveAttribute("aria-hidden");
  expect(digits.textContent).toBe("42");
  tween.mock.results.at(-1)!.value.progress(1);
  expect(digits.textContent).toBe("67");
});
