import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import DespachoDetalle from "./DespachoDetalle";

vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), api:{get:vi.fn()} }));
afterEach(() => vi.unstubAllGlobals());

it.each([true, false])("retains all print rows and repeated headers with phone layout %s", async phone => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({matches:phone, addEventListener:vi.fn(), removeEventListener:vi.fn()})));
  vi.mocked(api.get).mockResolvedValue({data:{
    id:"note", numero:42, estado:"PENDIENTE", solicitante:"Ana", destino:"Clínica", totalUnidades:300, totalCosto:"37.50", createdAt:"2026-11-14T12:00:00Z",
    lineas:Array.from({length:50}, (_,i) => ({id:String(i), productoNombre:`Producto ${i}`, loteId:`lote-${i}`, numeroFactura:`FAC-${i}`, fechaIngreso:"2026-11-12T18:00:00Z", fechaVencimiento:"2027-01-13", cantidad:6, unidadPresentacion:"caja", cantidadPresentacion:2, costoUnitario:"0.1250"})),
  }});
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/despachos/note"]}><Routes><Route path="/despachos/:id" element={<DespachoDetalle />} /></Routes></MemoryRouter></QueryClientProvider>);
  await screen.findByRole("heading", {name:"Nota de despacho #42"});
  const table = screen.getByRole("table");
  expect(within(table).getAllByRole("row")).toHaveLength(51);
  expect(table.parentElement).toHaveClass("hidden", "md:block", "print:block");
  expect(within(table).getByText("Producto 49")).toBeInTheDocument();
  expect(within(table).getByText("Fact. FAC-49 · vence 13 ene 2027")).toBeInTheDocument();
  expect(table.querySelector("thead")).toBeInTheDocument();
  expect(document.querySelector("#dispatch-note style")).toHaveTextContent("thead { display: table-header-group; }");
  expect(document.querySelector(".signatures")).toHaveClass("print:grid");
  if (phone) {
    const cards = screen.getByRole("list", {name:"Líneas del despacho"});
    expect(cards).toHaveClass("print:hidden", "md:hidden");
    const last = within(cards).getAllByRole("listitem")[49];
    expect(last).toHaveTextContent("Producto 49");
    expect(last).toHaveTextContent("Fact. FAC-49 · vence 13 ene 2027");
    expect(last).toHaveTextContent("2 cajas");
    expect(last).toHaveTextContent("Unidades6");
    expect(last).toHaveTextContent("0.75");
  } else expect(screen.queryByRole("list", {name:"Líneas del despacho"})).not.toBeInTheDocument();
});
