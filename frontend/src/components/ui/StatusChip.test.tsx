import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { tipoMovimientoChip } from "./StatusChip";

it("gives each movement type its own soft colour", () => {
  render(<>{["INGRESO", "DESPACHO", "AJUSTE", "DEVOLUCION"].map(tipo => <div key={tipo}>{tipoMovimientoChip(tipo)}</div>)}</>);
  const colours = ["Ingreso", "Despacho", "Ajuste", "Devolución"].map(label => screen.getByText(label).className.match(/bg-\S+/)?.[0]);
  expect(new Set(colours).size).toBe(4);
  for (const colour of colours) expect(colour).toMatch(/-100$/);
});
