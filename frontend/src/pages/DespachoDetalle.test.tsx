import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { fileTimestamp, setDisplayTimeZone } from "@/lib/formatters";
import { api } from "@/lib/api";
import userEvent from "@testing-library/user-event";
import { useAuthStore } from "@/stores/authStore";
import { toast } from "@/components/ui/Toast";
import DespachoDetalle from "./DespachoDetalle";

vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), api:{get:vi.fn(), post:vi.fn()} }));
vi.mock("@/components/ui/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); useAuthStore.setState({ user: null }); vi.clearAllMocks(); });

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

it.each(["ADMIN", "OPERATOR"] as const)("opens returns from the table and submits for %s", async rol => {
  useAuthStore.setState({ user: { id: "user", nombre: "Ana", email: "ana@test.com", rol } });
  vi.mocked(api.get).mockImplementation(async path => path.startsWith("/products/") ? { data: { codigo: "ARR-01" } } : { data: {
    id: "note", numero: 42, estado: "EJECUTADO", solicitante: "Ana", totalUnidades: 6, totalCosto: "6", createdAt: "2026-11-14T12:00:00Z",
    lineas: [{ id: "line", productoId: "product", productoNombre: "Arroz", numeroFactura: "F-1", cantidad: 6, cantidadDevuelta: 2, cantidadRetornable: 4, costoUnitario: "1", cantidadPresentacion: 6, unidadPresentacion: "unidad" },
      { id: "returned", loteId: "lot-salt", productoNombre: "Sal", cantidad: 2, cantidadDevuelta: 2, cantidadRetornable: 0, costoUnitario: "1", cantidadPresentacion: 2, unidadPresentacion: "unidad" }],
  } });
  vi.mocked(api.post).mockResolvedValue({ data: { requiresAuthorization: rol !== "ADMIN" } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/despachos/note"]}><Routes><Route path="/despachos/:id" element={<DespachoDetalle />} /></Routes></MemoryRouter></QueryClientProvider>);
  const section = await screen.findByRole("region", { name: "Devoluciones" });
  expect(section).toHaveClass("no-print");
  expect(await within(section).findByText("ARR-01")).toBeInTheDocument();
  for (const name of ["Producto", "Lote", "Despachadas", "Devueltas", "Pendientes", "Acción"]) expect(within(section).getByRole("columnheader", { name })).toBeInTheDocument();
  expect(section).not.toHaveClass("app-card");
  const buttons = within(section).getAllByRole("button", { name: /^Devolver / });
  expect(buttons).toHaveLength(1);
  expect(within(section).getByText("Devuelto")).toBeInTheDocument();
  await userEvent.click(buttons[0]);
  const dialog = screen.getByRole("dialog", { name: "Registrar devolución" });
  expect(within(dialog).getByText("ARR-01")).toBeInTheDocument();
  if (rol === "ADMIN") expect(within(dialog).queryByText(/solicitud para aprobación/)).not.toBeInTheDocument();
  else expect(within(dialog).getByText(/solicitud para aprobación/)).toBeInTheDocument();
  const quantity = within(dialog).getByLabelText("Cantidad a devolver");
  expect(quantity).toBeRequired();
  expect(quantity).toHaveAttribute("max", "4");
  const submit = within(dialog).getByRole("button", { name: "Confirmar devolución" });
  for (const value of ["", "0", "5", "1.5"]) {
    fireEvent.change(quantity, { target: { value } });
    expect(quantity).toHaveValue(value);
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest("form")!);
  }
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.change(quantity, { target: { value: "3" } });
  const reason = within(dialog).getByRole("textbox", { name: "Motivo" });
  expect(reason).not.toBeRequired();
  expect(reason).toHaveAttribute("maxlength", "400");
  fireEvent.change(reason, { target: { value: "Sin utilizar" } });
  await userEvent.click(submit);
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/devoluciones", { despachoId: "note", lineaId: "line", cantidad: 3, motivo: "Sin utilizar" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(toast.success).toHaveBeenCalledWith(rol === "ADMIN" ? "Devolución registrada" : "Solicitud enviada");
  for (const key of ["despachos", "products", "lots", "kardex", "alerts", "reports", "request-detail"]) expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
});


it("sets and restores the dispatch PDF filename in the business time zone", async () => {
  setDisplayTimeZone("America/Guatemala");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-13T05:30:45Z"));
  document.title = "StockListo anterior";
  vi.mocked(api.get).mockResolvedValue({ data: { numero: 42, estado: "PENDIENTE", lineas: [], totalCosto: "0", createdAt: "2026-12-12T12:00:00Z" } });
  const { unmount } = render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/despachos/note"]}><Routes><Route path="/despachos/:id" element={<DespachoDetalle />} /></Routes></MemoryRouter></QueryClientProvider>);
  await screen.findByRole("heading", { name: "Nota de despacho #42" });
  expect(document.title).toBe(`stocklisto_nota-despacho_42_${fileTimestamp()}`);
  unmount();
  expect(document.title).toBe("StockListo anterior");
});

it.each([
  ["CANCELADO", "Cancelado", "No aplica: el solicitante canceló la solicitud"],
  ["VENCIDO", "Vencido", "No aplica: la solicitud venció sin autorización"],
  ["RECHAZADO", "Rechazado", "Rechazado por Luis"],
])("labels a %s note by why it closed", async (estado, chip, autorizo) => {
  vi.mocked(api.get).mockResolvedValue({ data: { id: "note", numero: 5, estado, solicitante: "Olga", autorizo: "Luis", destino: "Lab", totalUnidades: 1, totalCosto: "0", createdAt: "2026-12-12T12:00:00Z", lineas: [] } });
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/despachos/note"]}><Routes><Route path="/despachos/:id" element={<DespachoDetalle />} /></Routes></MemoryRouter></QueryClientProvider>);
  await screen.findByRole("heading", { name: "Nota de despacho #5" });
  expect(screen.getByText(chip, { selector: "span" })).toBeInTheDocument();
  expect(screen.getByText(autorizo)).toBeInTheDocument();
});
