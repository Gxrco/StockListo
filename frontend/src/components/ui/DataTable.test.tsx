import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataTable, type DataTableColumn } from "./DataTable";
import { compareDecimal } from "@/lib/formatters";
import { ApiError } from "@/lib/api";
type Row = {
    id: string;
    costo: string;
};
const columns: DataTableColumn<Row>[] = [{ id: "costo", header: "Costo", cell: row => row.costo, compare: (a, b) => compareDecimal(a.costo, b.costo) }];
const props = { columns, rows: [] as Row[], rowKey: (row: Row) => row.id };
describe("DataTable", () => {
    it("escribe los nombres de columna como vienen, también en las ordenables", () => {
        render(<DataTable {...props} rows={[{ id: "a", costo: "1" }]} columns={[...columns, { id: "x", header: "Código", cell: () => "x" }]} />);
        for (const header of screen.getAllByRole("columnheader")) expect(header.outerHTML).not.toMatch(/uppercase/);
    });
    it("distingue carga, vacío y error", () => {
        const { rerender } = render(<DataTable {...props} loading/>);
        expect(screen.getByRole("status")).toHaveAccessibleName("Cargando datos");
        expect(screen.queryByText("Sin datos")).not.toBeInTheDocument();
        rerender(<DataTable {...props}/>);
        expect(screen.getByText("Sin datos")).toBeInTheDocument();
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
        rerender(<DataTable {...props} error={new ApiError({ type: "error", title: "Error", status: 500, detail: "Servicio no disponible" })}/>);
        expect(screen.getByRole("alert")).toHaveTextContent("Servicio no disponible");
        expect(screen.queryByText("Sin datos")).not.toBeInTheDocument();
    });
    it("ordena decimales sin comparación lexicográfica", () => {
        render(<DataTable {...props} rows={[{ id: "a", costo: "12.5000" }, { id: "b", costo: "9.0000" }]}/>);
        fireEvent.click(screen.getByRole("button", { name: /Costo/ }));
        expect(within(screen.getAllByRole("row")[1]).getByRole("cell")).toHaveTextContent("9.0000");
        fireEvent.click(screen.getByRole("button", { name: /Costo/ }));
        expect(within(screen.getAllByRole("row")[1]).getByRole("cell")).toHaveTextContent("12.5000");
    });
    it("filtra antes de paginar y vuelve a la primera página", () => {
        render(<DataTable {...props} rows={[{ id: "a", costo: "12.5000" }, { id: "b", costo: "9.0000" }]} filter={{ text: row => row.costo }} pagination={{ mode: "client", pageSize: 1 }}/>);
        fireEvent.click(screen.getByText("Siguiente"));
        expect(screen.getByText("9.0000")).toBeInTheDocument();
        fireEvent.change(screen.getByRole("textbox"), { target: { value: "12.5" } });
        expect(screen.getByText("12.5000")).toBeInTheDocument();
        expect(screen.getByText("pág. 1 / 1")).toBeInTheDocument();
    });
});

it("keeps server pagination controlled", () => {
    const onPageChange = vi.fn();
    render(<DataTable {...props} rows={[{ id: "a", costo: "12" }]} pagination={{ mode: "server", page: 2, pageSize: 1, total: 3, onPageChange }} />);
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(onPageChange).toHaveBeenCalledWith(3);
    fireEvent.click(screen.getByRole("button", { name: "Anterior" }));
    expect(onPageChange).toHaveBeenCalledWith(1);
});

it("supports accumulated rows, optional totals and a disabled loading-more control", () => {
    const onLoadMore = vi.fn();
    const { rerender } = render(<DataTable {...props} rows={[{ id: "a", costo: "12" }]} hasMore onLoadMore={onLoadMore} total={1234} />);
    expect(screen.getByRole("status")).toHaveTextContent(`1 de ${(1234).toLocaleString("es-GT")}`);
    fireEvent.click(screen.getByRole("button", { name: "Cargar más" }));
    expect(onLoadMore).toHaveBeenCalledOnce();
    rerender(<DataTable {...props} hasMore onLoadMore={onLoadMore} loadingMore />);
    expect(screen.getByRole("button", { name: "Cargando más…" })).toBeDisabled();
    rerender(<DataTable {...props} onLoadMore={onLoadMore} />);
    expect(screen.queryByRole("button", { name: "Cargar más" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("0 registros");
});

describe("phone cards", () => {
    const cardColumns: DataTableColumn<Row>[] = [
        { ...columns[0], header: "Costo" },
        { id: "id", header: "Código", cell: row => row.id },
        { id: "third", header: "Existencia", cell: () => "Tres" },
        { id: "detail", header: "Proveedor", cell: () => "Acme" },
    ];
    beforeEach(() => vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))));
    afterEach(() => vi.unstubAllGlobals());

    it("defaults to first primary, two secondary fields and expandable remaining details", () => {
        render(<DataTable {...props} columns={cardColumns} rows={[{ id: "a", costo: "12" }]} />);
        expect(screen.queryByRole("table")).not.toBeInTheDocument();
        const card = screen.getByRole("listitem");
        expect(within(card).getByText("12")).toHaveClass("font-semibold");
        expect(within(card).getByText("a")).toHaveClass("text-sm");
        expect(within(card).getByText("Tres")).toBeVisible();
        expect(within(card).getByText("Acme")).not.toBeVisible();
        fireEvent.click(screen.getByText("Ver detalles"));
        expect(within(card).getByText("Acme")).toBeVisible();
    });

    it("respects priorities and lets a custom renderer replace the card fields", () => {
        const prioritized = cardColumns.map(column => ({ ...column, priority: column.id === "detail" ? "primary" as const : "detail" as const }));
        const { rerender } = render(<DataTable {...props} columns={prioritized} rows={[{ id: "a", costo: "12" }]} />);
        expect(screen.getByText("Acme")).toBeVisible();
        expect(screen.getByText("12")).not.toBeVisible();
        rerender(<DataTable {...props} columns={prioritized} rows={[{ id: "a", costo: "12" }]} mobileCard={row => <button>{row.id} personalizado</button>} />);
        expect(screen.getByRole("button", { name: "a personalizado" })).toBeVisible();
        expect(screen.queryByText("Ver detalles")).not.toBeInTheDocument();
    });

    it("sorts decimals in cards and keeps filtering before client paging", () => {
        render(<DataTable {...props} rows={[{ id: "a", costo: "12.5000" }, { id: "b", costo: "9.0000" }]} filter={{ text: row => row.costo }} pagination={{ mode: "client", pageSize: 1 }} />);
        fireEvent.click(screen.getByRole("button", { name: /Ordenar por Costo/ }));
        expect(screen.getByRole("listitem")).toHaveTextContent("9.0000");
        fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
        expect(screen.getByRole("listitem")).toHaveTextContent("12.5000");
        fireEvent.change(screen.getByRole("textbox"), { target: { value: "9" } });
        expect(screen.getByRole("listitem")).toHaveTextContent("9.0000");
        expect(screen.getByText("pág. 1 / 1")).toBeInTheDocument();
    });

    it("keeps loading, errors, retry and custom empty states on phones", () => {
        const onRetry = vi.fn();
        const { rerender } = render(<DataTable {...props} loading />);
        expect(screen.getByRole("status", { name: "Cargando datos" })).toBeVisible();
        rerender(<DataTable {...props} error={new Error("private")} onRetry={onRetry} />);
        expect(screen.getByRole("alert")).not.toHaveTextContent("private");
        fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
        expect(onRetry).toHaveBeenCalledOnce();
        rerender(<DataTable {...props} empty={<p>Vacío personalizado</p>} />);
        expect(screen.getByText("Vacío personalizado")).toBeVisible();
    });

    it("switches representation on resize while retaining sorting state", () => {
        let phone = true;
        let notify = () => {};
        vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: phone, addEventListener: (_type: string, listener: () => void) => { notify = listener; }, removeEventListener: vi.fn() })));
        render(<DataTable {...props} rows={[{ id: "a", costo: "12" }, { id: "b", costo: "9" }]} />);
        fireEvent.click(screen.getByRole("button", { name: /Ordenar por Costo/ }));
        act(() => { phone = false; notify(); });
        expect(screen.getByRole("table")).toBeVisible();
        expect(screen.queryByRole("list", { name: "Registros" })).not.toBeInTheDocument();
        expect(within(screen.getAllByRole("row")[1]).getByRole("cell")).toHaveTextContent("9");
    });
});

it("keeps previous rows readable and announces refreshing until replacement data arrives", () => {
    const view = render(<DataTable {...props} rows={[{ id: "a", costo: "12.5000" }]} refreshing />);
    expect(screen.getByRole("table")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("12.5000")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Cargando datos" })).not.toBeInTheDocument();
    view.rerender(<DataTable {...props} rows={[{ id: "b", costo: "13.0000" }]} />);
    expect(screen.getByRole("table")).toHaveAttribute("aria-busy", "false");
    expect(screen.getByText("13.0000")).toBeInTheDocument();
    expect(screen.queryByText("12.5000")).not.toBeInTheDocument();
});

describe("DataTable sorting scope", () => {
    const rows = [{ id: "1", costo: "2" }, { id: "2", costo: "10" }] as Row[];
    it("offers no local sorting while the list is partial", () => {
        const { rerender } = render(<DataTable columns={columns} rows={rows} rowKey={row => row.id} hasMore onLoadMore={() => {}} />);
        expect(screen.queryByRole("button", { name: /Costo/ })).not.toBeInTheDocument();
        rerender(<DataTable columns={columns} rows={rows} rowKey={row => row.id} pagination={{ mode: "server", page: 1, pageSize: 2, total: 5, onPageChange: () => {} }} />);
        expect(screen.queryByRole("button", { name: /Costo/ })).not.toBeInTheDocument();
        rerender(<DataTable columns={columns} rows={rows} rowKey={row => row.id} hasMore={false} onLoadMore={() => {}} />);
        expect(screen.getByRole("button", { name: /Costo/ })).toBeInTheDocument();
    });
    it("delegates sorting to the server without reordering rows", () => {
        const change = vi.fn();
        const sortable = [{ id: "costo", header: "Costo", cell: (row: Row) => row.costo, sortable: true }];
        render(<DataTable columns={sortable} rows={rows} rowKey={row => row.id} hasMore onLoadMore={() => {}} sort={{ id: "costo", descending: false }} onSortChange={change} />);
        fireEvent.click(screen.getByRole("button", { name: /Costo/ }));
        expect(change).toHaveBeenCalledWith({ id: "costo", descending: true });
        expect(screen.getAllByRole("cell").map(cell => cell.textContent)).toEqual(["2", "10"]);
    });
});
