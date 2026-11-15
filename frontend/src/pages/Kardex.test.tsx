import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import Kardex from "./Kardex";

afterEach(() => vi.restoreAllMocks());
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
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Kardex /></MemoryRouter></QueryClientProvider>);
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
