import { Suspense, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { lazyPage } from "./lazyPage";

function Counter() {
  const [count, setCount] = useState(0);
  return <button onClick={() => setCount(count + 1)}>Cantidad {count}</button>;
}

it("renders a preloaded page synchronously without showing the fallback", async () => {
  const loader = vi.fn(async () => ({ default: Counter }));
  const Page = lazyPage(loader);
  await Page.preload();
  render(<Suspense fallback={<p>Cargando</p>}><Page /></Suspense>);
  expect(screen.getByText("Cantidad 0")).toBeInTheDocument();
  expect(screen.queryByText("Cargando")).not.toBeInTheDocument();
  expect(loader).toHaveBeenCalledOnce();
});

it("retains a mounted page's state after loading and preloading again", async () => {
  let resolve!: (module: { default: typeof Counter }) => void;
  const Page = lazyPage(() => new Promise(done => { resolve = done; }));
  const view = render(<Suspense fallback={<p>Cargando</p>}><Page /></Suspense>);
  expect(screen.getByText("Cargando")).toBeInTheDocument();
  await act(async () => resolve({ default: Counter }));
  fireEvent.click(screen.getByRole("button"));
  await Page.preload();
  view.rerender(<Suspense fallback={<p>Cargando</p>}><Page /></Suspense>);
  expect(screen.getByText("Cantidad 1")).toBeInTheDocument();
});

it("swallows failed preloads and retries the loader on the real render", async () => {
  const loader = vi.fn<() => Promise<{ default: typeof Counter }>>()
    .mockRejectedValueOnce(new Error("Chunk unavailable"))
    .mockResolvedValueOnce({ default: Counter });
  const Page = lazyPage(loader);
  await expect(Page.preload()).resolves.toBeUndefined();
  render(<Suspense fallback={<p>Cargando</p>}><Page /></Suspense>);
  expect(await screen.findByText("Cantidad 0")).toBeInTheDocument();
  expect(loader).toHaveBeenCalledTimes(2);
});

it("preloads only pages accessible to the current role and matches detail routes", async () => {
  const pages = await import("./lazyPage");
  const allPages = [pages.Dashboard, pages.Inventario, pages.Ingreso, pages.Despacho, pages.Despachos, pages.DespachoDetalle, pages.Kardex, pages.KardexImprimir, pages.Solicitudes, pages.Alertas, pages.Reportes, pages.Usuarios, pages.Configuracion];
  const spies = allPages.map(page => vi.spyOn(page, "preload").mockResolvedValue());
  try {
    pages.preloadPagesForRole("VIEWER");
    for (const [index, page] of allPages.entries()) {
      expect(spies[index]).toHaveBeenCalledTimes([pages.Dashboard, pages.Inventario, pages.Kardex, pages.KardexImprimir].includes(page) ? 1 : 0);
    }
    spies.forEach(spy => spy.mockClear());
    pages.preloadPagesForRole("OPERATOR");
    for (const [index, page] of allPages.entries()) {
      expect(spies[index]).toHaveBeenCalledTimes([pages.Alertas, pages.Reportes, pages.Usuarios, pages.Configuracion].includes(page) ? 0 : 1);
    }
    spies.forEach(spy => spy.mockClear());
    pages.preloadPagesForRole("ADMIN");
    spies.forEach(spy => expect(spy).toHaveBeenCalledOnce());
    await pages.preloadRoute("/despachos/123");
    await pages.preloadRoute("/kardex/456/imprimir");
    expect(pages.DespachoDetalle.preload).toHaveBeenCalledTimes(2);
    expect(pages.KardexImprimir.preload).toHaveBeenCalledTimes(2);
  } finally { spies.forEach(spy => spy.mockRestore()); }
});
