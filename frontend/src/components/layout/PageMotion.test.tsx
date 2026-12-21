import { lazy } from "react";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { AppLayout } from "./AppLayout";
import { gsap } from "@/lib/motion";

vi.mock("@/lib/motion", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/motion")>();
  return { ...actual, motionAllowed: () => true, gsap: { ...actual.gsap, fromTo: vi.fn() } };
});
vi.mock("@/lib/lazyPage", () => ({ preloadPagesForRole: vi.fn(), preloadRoute: vi.fn() }));

it("animates only the revealed page and leaves query navigation alone", async () => {
  let resolve!: (module: { default: () => JSX.Element }) => void;
  const Page = lazy(() => new Promise<{ default: () => JSX.Element }>(done => { resolve = done; }));
  let navigate!: ReturnType<typeof useNavigate>;
  function Shell() { navigate = useNavigate(); return <AppLayout />; }
  render(<MemoryRouter><Routes><Route element={<Shell />}><Route path="*" element={<Page />} /></Route></Routes></MemoryRouter>);
  expect(screen.getByRole("status", { name: "Cargando página" })).toBeInTheDocument();
  expect(gsap.fromTo).not.toHaveBeenCalled();
  await act(async () => resolve({ default: () => <h1>Productos</h1> }));
  expect(gsap.fromTo).toHaveBeenCalledOnce();
  expect(gsap.fromTo).toHaveBeenLastCalledWith(screen.getByText("Productos").parentElement,
    { autoAlpha: 0, y: 8 }, expect.objectContaining({ autoAlpha: 1, y: 0, duration: 0.25, clearProps: "all" }));
  act(() => navigate("/?id=1"));
  expect(gsap.fromTo).toHaveBeenCalledOnce();
  act(() => navigate("/inventario"));
  expect(gsap.fromTo).toHaveBeenCalledTimes(2);
});
