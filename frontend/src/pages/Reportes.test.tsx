import userEvent from "@testing-library/user-event";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import Reportes from "./Reportes";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("downloads CSV and XLSX with bearer auth and the server filename, retrying a 401", async () => {
    useAuthStore.setState({ tokens: { accessToken: "old", refreshToken: "refresh" } });
    vi.spyOn(api, "get").mockImplementation(async path => {
        if (path === "/auth/me") useAuthStore.setState({ tokens: { accessToken: "new", refreshToken: "refresh" } });
        return { data: [] };
    });
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("", { status: 401 })).mockImplementation(async () => new Response("all rows", { headers: { "Content-Disposition": 'attachment; filename="servidor.csv"' } }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("URL", class extends URL {
        static createObjectURL = vi.fn(() => "blob:report");
        static revokeObjectURL = vi.fn();
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe("servidor.csv"); });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Reportes/></MemoryRouter></QueryClientProvider>);
    await userEvent.click(screen.getByRole("button", {name:"Exportar"}));
    await userEvent.click(screen.getByRole("menuitem", {name:"CSV"}));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/v1/reports/stock/export?format=csv", { headers: { Authorization: "Bearer new" } });
    await userEvent.click(screen.getByRole("button", {name:"Exportar"}));
    await userEvent.click(screen.getByRole("menuitem", {name:"Excel"}));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenLastCalledWith("/api/v1/reports/stock/export?format=xlsx", { headers: { Authorization: "Bearer new" } });
});

it.each([
    ["stock", "Stock"], ["movements", "Movimientos"], ["expiry", "Vencimientos"], ["valuation", "Valorización"],
])("continues %s using the server cursor and full-set counts", async (report, tab) => {
    vi.spyOn(api, "get").mockImplementation(async path => {
        if (path.startsWith("/categories")) return { data: [] };
        const second = path.includes("cursor=after%2Fone");
        const name = second ? "Segunda fila" : "Primera fila";
        const row = { id: name, loteId: name, nombre: name, productoNombre: name, codigo: name + "-code", productoId: "product", fecha: "2026-11-01", tipo: "INGRESO", cantidad: 2, saldo: 10, stockActual: 10, cantidadActual: 10, fechaVencimiento: "2026-12-01", valorTotal: "0.20" };
        return { data: path.startsWith("/reports/valuation") ? { detalle: [row], productos: 2, totalValuacion: "9007199254740993.1234" } : [row], meta: { total: 2, nextCursor: second ? null : "after/one" } };
    });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Reportes /></MemoryRouter></QueryClientProvider>);
    fireEvent.mouseDown(screen.getByRole("tab", { name: tab }), { button: 0, ctrlKey: false });
    expect(await screen.findByText("1 de 2")).toBeInTheDocument();
    if (report === "valuation") {
        expect(screen.getByText("Q 9,007,199,254,740,993.12")).toBeInTheDocument();
        expect(screen.getByText(/Lista parcial: 1 de 2/)).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "Cargar más" }));
    expect(await screen.findByText("Segunda fila")).toBeInTheDocument();
    expect(screen.getByText("Primera fila")).toBeInTheDocument();
    expect(screen.getByText("2 de 2")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cargar más" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Lista parcial/)).not.toBeInTheDocument();
    expect(vi.mocked(api.get).mock.calls.some(([path]) => path.startsWith(`/reports/${report}?`) && path.includes("cursor=after%2Fone"))).toBe(true);
});

it("starts a new stock cursor chain when the category changes", async () => {
    const get = vi.spyOn(api, "get").mockImplementation(async path => path === "/categories"
        ? { data: [{ id: "cat", nombre: "Otra categoría" }] }
        : { data: path.startsWith("/reports/valuation") ? { detalle: [], productos: 0, totalValuacion: "0" } : [], meta: { nextCursor: "next", total: 100 } });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Reportes /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(await screen.findByText("Cargar más"));
    await waitFor(() => expect(get).toHaveBeenCalledWith("/reports/stock?limit=50&cursor=next"));
    fireEvent.change(screen.getByLabelText("Categoría"), { target: { value: "cat" } });
    await waitFor(() => expect(get).toHaveBeenCalledWith("/reports/stock?category_id=cat&limit=50"));
});

it("retains the full inventory total when valuation continuation fails", async () => {
    vi.spyOn(api, "get").mockImplementation(async path => {
        if (!path.startsWith("/reports/valuation")) return { data: [], meta: { total: 0, nextCursor: null } };
        if (path.includes("cursor=")) throw new Error("Offline");
        return { data: { detalle: [{ id: "one", nombre: "Producto cargado", stockActual: 1, valorTotal: "0.10" }], productos: 100, totalValuacion: "123456.7890" }, meta: { total: 100, nextCursor: "next" } };
    });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Reportes /></MemoryRouter></QueryClientProvider>);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Valorización" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByText("Cargar más"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Cargar más" })).toBeEnabled());
    expect(screen.getByText("Q 123,456.79")).toBeInTheDocument();
    expect(screen.getByText("Producto cargado")).toBeInTheDocument();
    expect(screen.getByText(/Lista parcial: 1 de 100/)).toBeInTheDocument();
});

it.each(["Stock", "Movimientos", "Vencimientos", "Valorización"])("offers one CSV/Excel menu on %s", async tab => {
    vi.spyOn(api, "get").mockImplementation(async path => ({data:path.startsWith("/reports/valuation") ? {detalle:[], productos:0, totalValuacion:"0"} : [], meta:{total:0, nextCursor:null}}));
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Reportes /></MemoryRouter></QueryClientProvider>);
    fireEvent.mouseDown(screen.getByRole("tab", {name:tab}), {button:0, ctrlKey:false});
    expect(screen.getAllByRole("button", {name:"Exportar"})).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", {name:"Exportar"}));
    expect(screen.getByRole("menuitem", {name:"CSV"})).toBeVisible();
    expect(screen.getByRole("menuitem", {name:"Excel"})).toBeVisible();
});

it("places a full-width valuation KPI before the table", async () => {
    vi.spyOn(api, "get").mockImplementation(async path => path.startsWith("/reports/valuation")
        ? {data:{detalle:[{id:"p", nombre:"Producto", stockActual:2, valorTotal:"3.00"}], productos:1, totalValuacion:"3.00"}, meta:{total:1}}
        : {data:[]});
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Reportes /></MemoryRouter></QueryClientProvider>);
    fireEvent.mouseDown(screen.getByRole("tab", {name:"Valorización"}), {button:0, ctrlKey:false});
    const kpi = (await screen.findByText("Valor total inventario")).parentElement!;
    expect(kpi).toHaveClass("w-full");
    expect(kpi.parentElement).toHaveClass("space-y-4");
    expect(kpi.nextElementSibling).toContainElement(screen.getByRole("table"));
});

it("renders movement timestamps as DateCell with platform date and full detail", async () => {
    vi.spyOn(api, "get").mockImplementation(async path => path.startsWith("/reports/movements")
        ? {data:[{id:"m", fecha:"2026-12-08T02:30:00Z", tipo:"INGRESO", productoId:"p", cantidad:1, saldo:1}], meta:{total:1}}
        : {data:[]});
    const {container} = render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Reportes /></MemoryRouter></QueryClientProvider>);
    fireEvent.mouseDown(screen.getByRole("tab", {name:"Movimientos"}), {button:0, ctrlKey:false});
    const time = await waitFor(() => { const node = container.querySelector("time"); expect(node).not.toBeNull(); return node!; });
    expect(time).toHaveAttribute("datetime", "2026-12-08T02:30:00Z");
    expect(time).toHaveAttribute("tabindex", "0");
    expect(time.textContent).toContain("07");
    fireEvent.focus(time);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(time.title);
});

it("opens the tab named in the URL and states the configured expiry window", async () => {
    const get = vi.spyOn(api, "get").mockImplementation(async path => path.startsWith("/reports/expiry") ? { data: [], meta: { total: 0, nextCursor: null, withinDays: 15 } } : { data: [] });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/reportes?reporte=expiry"]}><Reportes /></MemoryRouter></QueryClientProvider>);
    expect(screen.getByRole("tab", { name: "Vencimientos" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText(/vencen en los próximos 15 días/)).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith("/reports/expiry?limit=50");
});
