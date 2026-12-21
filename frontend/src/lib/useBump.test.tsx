import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useBump } from "./useBump";

function Badge({ count }: { count: number }) {
  const ref = useBump(count);
  return count > 0 ? <span ref={ref}>{count}</span> : null;
}
afterEach(() => vi.unstubAllGlobals());

it("pops the newly visible badge and later increases, then clears the transform", async () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
  const view = render(<Badge count={0} />);
  view.rerender(<Badge count={1} />);
  await waitFor(() => expect(screen.getByText("1").style.transform).toContain("scale"));
  await waitFor(() => expect(screen.getByText("1").style.transform).toBe(""));
  view.rerender(<Badge count={2} />);
  await waitFor(() => expect(screen.getByText("2").style.transform).toContain("scale"));
  await waitFor(() => expect(screen.getByText("2").style.transform).toBe(""));
  view.rerender(<Badge count={1} />);
  expect(screen.getByText("1").style.transform).toBe("");
});

it("leaves mounted and reduced-motion badges at their final size", () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
  const view = render(<Badge count={1} />);
  expect(screen.getByText("1").style.transform).toBe("");
  view.rerender(<Badge count={2} />);
  expect(screen.getByText("2").style.transform).toBe("");
});
