import { lazy, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, MemoryRouter, Routes, Route, useNavigate, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AppLayout } from "./AppLayout";
import { preloadPagesForRole } from "@/lib/lazyPage";
import { useAuthStore } from "@/stores/authStore";

vi.mock("@/lib/lazyPage", () => ({ preloadPagesForRole: vi.fn(), preloadRoute: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); useAuthStore.setState({ user: null, tokens: null }); });

it("keeps navigation visible during a lazy page's first load", async () => {
  let resolve!: (module: { default: () => JSX.Element }) => void;
  const Page = lazy(() => new Promise<{ default: () => JSX.Element }>(done => { resolve = done; }));
  const router = createMemoryRouter([{ element: <AppLayout />, children: [{ path: "/", element: <Page /> }] }]);
  render(<RouterProvider router={router} />);
  const navigation = screen.getByRole("navigation");
  expect(screen.getByRole("status", { name: "Cargando página" })).toBeInTheDocument();
  await act(async () => resolve({ default: () => <h1>Inventario listo</h1> }));
  expect(screen.getByText("Inventario listo")).toBeInTheDocument();
  expect(screen.getByRole("navigation")).toBe(navigation);
});

it("scrolls only on pathname changes, preserving page state for search changes and POP scroll", async () => {
  vi.stubGlobal("navigator", { userAgent: "test" });
  const scrollTo = vi.fn();
  vi.stubGlobal("scrollTo", scrollTo);
  function Page() { const [count, setCount] = useState(0); return <button onClick={() => setCount(count + 1)}>Cantidad {count}</button>; }
  let navigate!: ReturnType<typeof useNavigate>;
  function Shell() { navigate = useNavigate(); return <AppLayout />; }
  render(<MemoryRouter><Routes><Route element={<Shell />}><Route path="*" element={<Page />} /></Route></Routes></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Cantidad 0" }));
  await act(async () => { navigate("/?id=1"); });
  expect(scrollTo).not.toHaveBeenCalled();
  expect(screen.getByText("Cantidad 1")).toBeInTheDocument();
  await act(async () => { navigate("/inventario"); });
  expect(scrollTo).toHaveBeenCalledOnce();
  await act(async () => { navigate(-1); });
  expect(scrollTo).toHaveBeenCalledOnce();
});

it("preloads during idle for the current role and cancels pending work on unmount", () => {
  let idle!: IdleRequestCallback;
  const cancel = vi.fn();
  vi.stubGlobal("requestIdleCallback", vi.fn(callback => { idle = callback; return 7; }));
  vi.stubGlobal("cancelIdleCallback", cancel);
  useAuthStore.setState({ user: { id: "1", nombre: "Lector", email: "lector@test", rol: "VIEWER", activo: true }, tokens: null });
  const router = createMemoryRouter([{ path: "*", element: <AppLayout /> }]);
  const view = render(<RouterProvider router={router} />);
  expect(preloadPagesForRole).not.toHaveBeenCalled();
  act(() => idle({ didTimeout: false, timeRemaining: () => 50 }));
  expect(preloadPagesForRole).toHaveBeenCalledWith("VIEWER");
  view.unmount();
  expect(cancel).toHaveBeenCalledWith(7);
});

it("skips idle preloading when data saving is enabled", () => {
  vi.stubGlobal("navigator", { connection: { saveData: true } });
  const idle = vi.fn();
  vi.stubGlobal("requestIdleCallback", idle);
  useAuthStore.setState({ user: { id: "1", nombre: "Lector", email: "lector@test", rol: "VIEWER", activo: true }, tokens: null });
  const router = createMemoryRouter([{ path: "*", element: <AppLayout /> }]);
  render(<RouterProvider router={router} />);
  expect(idle).not.toHaveBeenCalled();
});
