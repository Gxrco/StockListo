import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import { fileTimestamp, lotLabel, setDisplayTimeZone } from "@/lib/formatters";
import KardexImprimir from "./KardexImprimir";

const product = { codigo: "P-1", nombre: "Producto de prueba", unidadBase: "unidad", categoria: { nombre: "Medicinas" }, costoPromedioPonderado: "2.1234" };
const lot = { id: "lote-1", numeroFactura: "FAC-12", fechaIngreso: "2026-10-01T01:00:00Z", fechaVencimiento: "2027-01-13" };
const movement = { id: "1", fecha_movimiento: "2026-11-01T01:00:00Z", tipo: "INGRESO", cantidad: 8, saldo_calculado: 18, costo_unitario: "2.1234", referencia: "Factura 12", usuario_nombre: "Operadora", autorizador_nombre: "Administradora", id_lote: "lote-1" };
function show(cols = "") {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[`/kardex/p1/imprimir?from=2026-10-31&to=2026-11-02${cols}`]}><Routes><Route path="/kardex/:productoId/imprimir" element={<KardexImprimir />} /><Route path="/kardex/:productId" element={<p>Volvió al Kardex</p>} /></Routes></MemoryRouter></QueryClientProvider>);
}
afterEach(() => { vi.useRealTimers(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); useAuthStore.setState({ user: null }); });
it("loads every cursor page before printing and summarizes the full range in platform time", async () => {
  setDisplayTimeZone("America/Guatemala");
  useAuthStore.setState({ user: { id: "v", nombre: "Lectora", email: "v@example.com", rol: "VIEWER" } });
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  let finish: (value: unknown) => void = () => {};
  const secondPage = new Promise(resolve => { finish = resolve; });
  const get = vi.spyOn(api, "get").mockImplementation(async path => {
    if (path.includes("/lots?include=all")) return { data: [lot] };
    if (path.startsWith("/products/")) return { data: product };
    if (path.includes("cursor=next")) return secondPage;
    return { data: [movement], meta: { saldoInicial: 10, nextCursor: "next" } };
  });
  show();
  await waitFor(() => expect(get).toHaveBeenCalledWith("/kardex/products/p1?from=2026-10-31&to=2026-11-02&limit=200&cursor=next"));
  expect(screen.getByRole("button", { name: "Imprimir / Guardar PDF" })).toBeDisabled();
  finish({ data: [{ ...movement, id: "2", cantidad: -3, tipo: "DESPACHO", saldo_calculado: 15, referencia: "DES-2" }], meta: { saldoInicial: 10, nextCursor: null } });
  const totals = await screen.findByLabelText("Resumen del Kardex");
  for (const [label, value] of [["Saldo inicial", "10"], ["Entradas", "8"], ["Salidas", "3"], ["Saldo final", "15"], ["Costo promedio actual", "Q 2.12"]]) {
    expect(within(within(totals).getByText(label).parentElement!).getByText(value)).toBeInTheDocument();
  }
  expect(screen.getByRole("heading", { name: "Producto de prueba" })).toBeInTheDocument();
  expect(screen.getByText("P-1")).toBeInTheDocument();
  expect(screen.getByText("Medicinas")).toBeInTheDocument();
  expect(screen.getByText(/por Lectora/)).toBeInTheDocument();
  expect(screen.getByText("Factura 12")).toBeInTheDocument();
  expect(screen.getByText("DES-2")).toBeInTheDocument();
  const times = document.querySelectorAll("time");
  expect(times[0]).toHaveTextContent("31/10/2026 19:00");
  expect(get.mock.calls.filter(([path]) => path === "/products/p1/lots?include=all")).toHaveLength(1);
  expect(screen.getAllByText(lotLabel({ ...lot, loteId: lot.id }))).toHaveLength(2);
  expect(screen.queryByText("lote-1")).not.toBeInTheDocument();
  const bodyRows = screen.getByRole("table").querySelectorAll("tbody tr");
  expect(bodyRows[0].querySelector(".col-cantidad")).toHaveTextContent("+8");
  expect(bodyRows[1].querySelector(".col-cantidad")).toHaveTextContent("−3");
  expect(bodyRows[0].querySelector(".col-saldo")).toHaveTextContent("18");
  expect(bodyRows[0].querySelector(".col-tipo")).toHaveTextContent("Ingreso");
  fireEvent.click(screen.getByRole("button", { name: "Imprimir / Guardar PDF" }));
  expect(print).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("link", { name: "Volver" }));
  expect(screen.getByText("Volvió al Kardex")).toBeInTheDocument();
});
it("keeps the opening balance as the closing balance when the range is empty", async () => {
  vi.spyOn(api, "get").mockImplementation(async path => path.includes("/lots?include=all") ? { data: [lot] } : path.startsWith("/products/") ? { data: product } : { data: [], meta: { saldoInicial: 42, nextCursor: null } });
  show();
  const totals = await screen.findByLabelText("Resumen del Kardex");
  expect(within(totals).getAllByText("42")).toHaveLength(2);
  expect(within(totals).getAllByText("0")).toHaveLength(2);
  expect(screen.getByText("Sin movimientos en el rango seleccionado")).toBeInTheDocument();
});
it("does not print partial rows after a later page fails and allows retry", async () => {
  let fail = true;
  vi.spyOn(api, "get").mockImplementation(async path => {
    if (path.includes("/lots?include=all")) return { data: [lot] };
    if (path.startsWith("/products/")) return { data: product };
    if (path.includes("cursor=next")) {
      if (fail) throw new Error("offline");
      return { data: [], meta: { nextCursor: null } };
    }
    return { data: [movement], meta: { saldoInicial: 10, nextCursor: "next" } };
  });
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar el Kardex completo.");
  expect(screen.queryByText("Factura 12")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Imprimir / Guardar PDF" })).toBeDisabled();
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Factura 12")).toBeInTheDocument();
});

it.each([true, false])("prints all rows in a table with repeatable headers with phone layout %s", async phone => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: phone, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.spyOn(api, "get").mockImplementation(async path => path.includes("/lots?include=all") ? { data: [lot] } : path.startsWith("/products/") ? { data: product } : {
    data: Array.from({ length: 50 }, (_, i) => ({ ...movement, id: String(i), referencia: i === 49 ? "<img src=x onerror=alert(1)>" : `REF-${i}` })), meta: { saldoInicial: 10, nextCursor: null },
  });
  show();
  await screen.findByLabelText("Resumen del Kardex");
  const table = screen.getByRole("table", { name: "Movimientos del Kardex" });
  expect(table).not.toBeNull();
  expect(table.querySelectorAll("tbody tr")).toHaveLength(50);
  expect(within(table).getAllByRole("columnheader").map(header => header.textContent)).toEqual([
    "Fecha", "Tipo", "Referencia", "Lote", "Usuario", "Autorizó", "Cantidad", "Saldo", "Costo unit.",
  ]);
  expect(table.querySelectorAll('thead th[scope="col"]')).toHaveLength(9);
  expect(table).toHaveClass("print:table");
  expect(document.querySelector("#kardex-report style")).toHaveTextContent("table { display: table;");
  expect(table).toHaveTextContent("<img src=x onerror=alert(1)>");
  expect(table.querySelector("img")).toBeNull();
  expect(document.querySelector("#kardex-report style")).toHaveTextContent("thead { display: table-header-group; }");
  const styles = document.querySelector("#kardex-report style");
  for (const rule of ["size: A4 landscape", "break-inside: avoid", "font-variant-numeric: tabular-nums", "white-space: nowrap", "counter(page)", "counter(pages)"]) {
    expect(styles).toHaveTextContent(rule);
  }
    expect(screen.getByRole("contentinfo")).toHaveTextContent("Generado con StockListo el");
  expect(screen.getByText("Kardex de producto")).toBeInTheDocument();
  // One card on screen, no card on paper.
  expect(table.closest(".app-card")).toHaveClass("report-sheet");
  expect(styles).toHaveTextContent(".report-sheet { margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none;");
  fireEvent(window, new Event("beforeprint"));
  expect(screen.getByRole("table", { name: "Movimientos del Kardex" })).toBe(table);
  fireEvent(window, new Event("afterprint"));
  expect(screen.getByRole("table", { name: "Movimientos del Kardex" })).toBe(table);
  expect(table.querySelectorAll("tbody tr")).toHaveLength(50);
});

it("uses ingress and expiry labels for historical lots, short IDs for missing lots and a dash without a lot", async () => {
  const historical = { id: "old-lot-uuid", fechaIngreso: "2026-10-01T01:00:00Z", fechaVencimiento: null };
  vi.spyOn(api, "get").mockImplementation(async path => {
    if (path.includes("/lots?include=all")) return { data: [historical] };
    if (path.startsWith("/products/")) return { data: product };
    return { data: [historical.id, "12345678-abcd-4321-abcd-123456789012", null].map((id_lote, i) => ({ ...movement, id: String(i), id_lote, cantidad: 0 })), meta: { saldoInicial: 18, nextCursor: null } };
  });
  show();
  expect(await screen.findByText(lotLabel({ ...historical, loteId: historical.id }))).toBeInTheDocument();
  const rows = screen.getByRole("table").querySelectorAll("tbody tr");
  expect(rows[1].querySelector(".col-lote")).toHaveTextContent("12345678");
  expect(rows[2].querySelector(".col-lote")).toHaveTextContent("—");
  for (const row of rows) {
    expect(row.querySelector(".col-cantidad")).toHaveTextContent("+0");
  }
});

it("keeps printing disabled if the historical lots cannot be loaded", async () => {
  vi.spyOn(api, "get").mockImplementation(async path => {
    if (path.includes("/lots?include=all")) throw new Error("offline");
    return { data: product };
  });
  show();
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Imprimir / Guardar PDF" })).toBeDisabled();
});


it("forces mandatory columns, ignores unknown keys and restores the previous PDF title", async () => {
  setDisplayTimeZone("America/Guatemala");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-13T05:30:45Z"));
  document.title = "Título anterior";
  vi.spyOn(api, "get").mockImplementation(async path => path.includes("/lots?") ? { data: [lot] } : path.startsWith("/products/") ? { data: { ...product, codigo: "Café / Ñ-1" } } : { data: [movement], meta: { saldoInicial: 10, nextCursor: null } });
  const { unmount } = show("&cols=tipo,desconocida");
  await screen.findByRole("table");
  expect(screen.getAllByRole("columnheader").map(header => header.textContent)).toEqual(["Fecha", "Tipo", "Cantidad", "Saldo"]);
  expect(document.querySelector("#kardex-report style")).toHaveTextContent("size: A4 portrait");
  expect(document.title).toBe(`stocklisto_kardex_Cafe-N-1_${fileTimestamp()}`);
  unmount();
  expect(document.title).toBe("Título anterior");
});

it("updates print columns, URL and browser preference from the toolbar", async () => {
  vi.spyOn(api, "get").mockImplementation(async path => path.includes("/lots?") ? { data: [lot] } : path.startsWith("/products/") ? { data: product } : { data: [movement], meta: { saldoInicial: 10, nextCursor: null } });
  show();
  await screen.findByRole("table");
  const user = (await import("@testing-library/user-event")).default.setup();
  await user.click(screen.getByRole("button", { name: "Columnas (9/9)" }));
  await user.click(screen.getByRole("menuitemcheckbox", { name: "Tipo" }));
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("columnheader", { name: "Tipo" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Columnas (8/9)" })).toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem("stocklisto-kardex-columns")!)).not.toContain("tipo");
});
