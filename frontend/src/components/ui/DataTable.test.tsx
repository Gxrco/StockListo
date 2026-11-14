import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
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
