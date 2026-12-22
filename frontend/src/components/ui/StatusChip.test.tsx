import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { despachoEstados } from "@/pages/Despachos";
import { solicitudEstados } from "@/components/solicitudes/types";
import { tipoMovimientoChip } from "./StatusChip";

it("gives each movement type its own soft colour", () => {
  render(<>{["INGRESO", "DESPACHO", "AJUSTE", "DEVOLUCION"].map(tipo => <div key={tipo}>{tipoMovimientoChip(tipo)}</div>)}</>);
  const colours = ["Ingreso", "Despacho", "Ajuste", "Devolución"].map(label => screen.getByText(label).className.match(/bg-\S+/)?.[0]);
  expect(new Set(colours).size).toBe(4);
  for (const colour of colours) expect(colour).toMatch(/-100$/);
});

it("shows a pending operation like the operation itself", () => {
  render(<>{tipoMovimientoChip("DESPACHO")}{tipoMovimientoChip("DESPACHO_PENDIENTE")}</>);
  const [movement, request] = screen.getAllByText("Despacho");
  expect(request.className).toBe(movement.className);
});

it("uses the same tone for the same outcome in requests and dispatch notes", () => {
  for (const [request, note] of [["PENDIENTE", "PENDIENTE"], ["APROBADA", "EJECUTADO"], ["RECHAZADA", "RECHAZADO"], ["CANCELADA", "CANCELADO"], ["VENCIDA", "VENCIDO"]] as const) {
    expect(solicitudEstados[request].variant).toBe(despachoEstados[note].variant);
  }
});
