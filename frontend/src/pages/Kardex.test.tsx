import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import Kardex from "./Kardex";
import userEvent from "@testing-library/user-event";
import { useAuthStore } from "@/stores/authStore";

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); useAuthStore.setState({ user: null, tokens: null }); });
it("appends cursor pages and preserves server balances", async () => {
    const get = vi.spyOn(api, "get").mockImplementation(async path => {
        if (path.startsWith("/products")) return { data: [] };
        const second = path.includes("cursor=next");
        return { data: [{ id: second ? "2" : "1", fecha_movimiento: "2026-11-01T00:00:00Z", tipo: "INGRESO", cantidad: 1, saldo_calculado: second ? 102 : 101, descripcion: second ? "Segunda página" : "Primera página" }], meta: { nextCursor: second ? null : "next" } };
    });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={["/kardex/p1"]}><Routes><Route path="/kardex/:productId" element={<Kardex/>}/></Routes></MemoryRouter></QueryClientProvider>);
    fireEvent.click(await screen.findByText("Cargar más"));
    expect(await screen.findByText("Segunda página")).toBeInTheDocument();
    expect(screen.getByText("Primera página")).toBeInTheDocument();
    expect(screen.getByText("102")).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith("/kardex/products/p1?limit=50&cursor=next");
    expect(screen.queryByText("Cargar más")).not.toBeInTheDocument();
});

it("searches and continues product options without preloading a catalogue", async () => {
    const get = vi.spyOn(api, "get").mockImplementation(async path => {
        if (path.startsWith("/products?")) {
            const second = path.includes("page=2");
            return { data: [{ id: second ? "p2" : "p1", nombre: second ? "Remoto" : "Primero", codigo: second ? "R" : "P" }], meta: { total: 2 } };
        }
        return { data: [], meta: { nextCursor: null } };
    });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={["/kardex"]}><Routes><Route path="/kardex/:productId?" element={<Kardex />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(get).not.toHaveBeenCalled();
    const picker = screen.getByRole("combobox", { name: "Producto" });
    fireEvent.focus(picker);
    expect(await screen.findByRole("option", { name: "Primero (P)" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("Cargar más"));
    fireEvent.click(await screen.findByRole("option", { name: "Remoto (R)" }));
    expect(await screen.findByText("Sin movimientos en el rango seleccionado")).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith("/kardex/products/p2?limit=50");
    fireEvent.focus(picker);
    fireEvent.change(picker, { target: { value: "remoto" } });
    await waitFor(() => expect(get).toHaveBeenCalledWith("/products?search=remoto&page=1&perPage=25"));
    fireEvent.click(screen.getByRole("button", { name: "Limpiar Producto" }));
    expect(screen.getByText("Selecciona un producto para ver su kardex")).toBeInTheDocument();
});

it("offers print and file exports to a viewer and passes the selected date range", async () => {
    useAuthStore.setState({ user: { id: "v", nombre: "Lector", email: "v@example.com", rol: "VIEWER" }, tokens: { accessToken: "token", refreshToken: "refresh" } });
    vi.spyOn(api, "get").mockImplementation(async path => path.startsWith("/products/") ? { data: { id: "p1", nombre: "Producto", codigo: "P" } } : { data: [], meta: { nextCursor: null } });
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("export", { status: 200 }));
    const createUrl = vi.fn(() => "blob:kardex"), revokeUrl = vi.fn();
    vi.stubGlobal("URL", class extends URL { static createObjectURL = createUrl; static revokeObjectURL = revokeUrl; });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={["/kardex/p1?from=2026-11-01&to=2026-11-30"]}><Routes><Route path="/kardex/:productId" element={<Kardex />} /><Route path="/kardex/:productId/imprimir" element={<p>Reporte para imprimir</p>} /></Routes></MemoryRouter></QueryClientProvider>);
    const user = userEvent.setup();
    for (const [label, format] of [["CSV", "csv"], ["Excel", "xlsx"]]) {
        await user.click(screen.getByRole("button", { name: "Exportar" }));
        await user.click(await screen.findByRole("menuitem", { name: label }));
        await waitFor(() => expect(fetch).toHaveBeenCalledWith(`/api/v1/kardex/products/p1/export?from=2026-11-01&to=2026-11-30&format=${format}&columns=fecha%2Ctipo%2Creferencia%2Clote%2Cusuario%2Cautorizo%2Ccantidad%2Csaldo%2Ccosto`, { headers: { Authorization: "Bearer token" } }));
    }
    await waitFor(() => expect(click).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole("button", { name: "Exportar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Imprimir / PDF" }));
    expect(await screen.findByText("Reporte para imprimir")).toBeInTheDocument();
});


it("persists chosen export columns and includes them in the print URL and applies them to the ledger table", async () => {
    localStorage.setItem("stocklisto-kardex-columns", JSON.stringify(["tipo"]));
    vi.spyOn(api, "get").mockImplementation(async path => path.startsWith("/products/") ? { data: { id: "p1", codigo: "P", nombre: "Producto" } } : { data: [], meta: { nextCursor: null } });
    const Location = () => { const { search } = useLocation(); return <p>{search}</p>; };
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/kardex/p1?from=2026-12-01"]}><Routes><Route path="/kardex/:productId" element={<Kardex />} /><Route path="/kardex/:productId/imprimir" element={<Location />} /></Routes></MemoryRouter></QueryClientProvider>);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Columnas (4/9)" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Tipo" }));
    expect(JSON.parse(localStorage.getItem("stocklisto-kardex-columns")!)).toEqual(["fecha", "cantidad", "saldo"]);
    await user.keyboard("{Escape}");
    expect(screen.getAllByRole("columnheader").map(cell => cell.textContent)).toEqual(["Fecha", "Cantidad", "Saldo", "Descripción"]);
    await user.click(screen.getByRole("button", { name: "Exportar" }));
    await user.click(screen.getByRole("menuitem", { name: "Imprimir / PDF" }));
    expect(await screen.findByText("?from=2026-12-01&cols=fecha%2Ccantidad%2Csaldo")).toBeInTheDocument();
});

it("keeps movements for date filters but never for a different product", async () => {
    vi.spyOn(api, "get").mockImplementation(async path => {
        if (path.startsWith("/products?")) return { data: [{ id: "p2", nombre: "Segundo", codigo: "P2" }], meta: { total: 1 } };
        if (path.startsWith("/products/")) return { data: { id: "p1", nombre: "Primero", codigo: "P1" } };
        if (path.includes("from=") || path.startsWith("/kardex/products/p2")) return new Promise(() => {});
        return { data: [{ id: "1", fecha_movimiento: "2026-11-01T00:00:00Z", tipo: "INGRESO", cantidad: 1, saldo_calculado: 101, descripcion: "Movimiento del primero" }], meta: { nextCursor: null } };
    });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={["/kardex/p1"]}><Routes><Route path="/kardex/:productId" element={<Kardex />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText("Movimiento del primero")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-11-02" } });
    expect(screen.getByText("Movimiento del primero")).toBeInTheDocument();
    fireEvent.focus(screen.getByRole("combobox", { name: "Producto" }));
    fireEvent.click(await screen.findByRole("option", { name: "Segundo (P2)" }));
    expect(screen.queryByText("Movimiento del primero")).not.toBeInTheDocument();
});

it("keeps the product and date range in the URL", async () => {
    vi.spyOn(api, "get").mockImplementation(async path => path.startsWith("/products?") ? { data: [{ id: "p2", nombre: "Segundo", codigo: "P2" }], meta: { total: 1 } } : { data: [], meta: { nextCursor: null } });
    const Where = () => { const { pathname, search } = useLocation(); return <output>{pathname}{search}</output>; };
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/kardex?from=2026-11-02"]}><Where /><Routes><Route path="/kardex/:productId?" element={<Kardex />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(screen.getByText("Selecciona un producto para ver su kardex")).toBeInTheDocument();
    expect(screen.queryByLabelText("Desde")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    fireEvent.focus(screen.getByRole("combobox", { name: "Producto" }));
    fireEvent.click(await screen.findByRole("option", { name: "Segundo (P2)" }));
    expect(screen.getByText("/kardex/p2?from=2026-11-02")).toBeInTheDocument();
    expect(screen.getByLabelText("Desde")).toHaveValue("2026-11-02");
    fireEvent.click(screen.getByRole("button", { name: "Limpiar" }));
    expect(screen.getByText("/kardex/p2")).toBeInTheDocument();
});
