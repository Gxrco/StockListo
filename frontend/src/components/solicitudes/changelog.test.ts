import { expect, it } from "vitest";
import { hasChanges, versionChangelog } from "./changelog";
import type { SolicitudLinea } from "./types";

const base: SolicitudLinea = {
  id: "x", orden: 1, grupo: 1, productoId: "p1", productoNombre: "Agar", loteId: null, loteNombre: null, cantidad: 2,
  unidadPresentacion: "unidad", cantidadPresentacion: 2, unidadesPorCaja: null, costoUnitario: "1.00", costoTotal: null,
  fechaVencimiento: null, descripcion: null, motivo: null, despachoLineaId: null,
};
const line = (patch: Partial<SolicitudLinea>): SolicitudLinea => ({ ...base, ...patch });

it("ignores lot re-resolution and reports units per product", () => {
  const before = [line({ loteId: "a", cantidad: 1 }), line({ id: "y", orden: 2, loteId: "b", cantidad: 1 })];
  const after = [line({ loteId: "c", cantidad: 2 })];
  expect(hasChanges(versionChangelog(before, after))).toBe(false);
});

it("lists only what changed: added, removed, quantity and typed fields", () => {
  const before = [line({}), line({ id: "b", productoId: "p2", productoNombre: "Bolsas", cantidad: 3 })];
  const after = [line({ cantidad: 5, costoUnitario: "1.5000" }), line({ id: "c", productoId: "p3", productoNombre: "Algodón", cantidad: 1 })];
  const log = versionChangelog(before, after);
  expect(log.agregados).toEqual([{ productoId: "p3", nombre: "Algodón", antes: 0, despues: 1 }]);
  expect(log.eliminados).toEqual([{ productoId: "p2", nombre: "Bolsas", antes: 3, despues: 0 }]);
  expect(log.cantidad).toEqual([{ productoId: "p1", nombre: "Agar", antes: 2, despues: 5 }]);
  expect(log.datos[0].campos).toEqual([{ campo: "Costo unitario", antes: "Q 1.00", despues: "Q 1.50" }]);
});

it("treats equal decimals at different scales as unchanged", () => {
  expect(hasChanges(versionChangelog([line({})], [line({ costoUnitario: "1.0000" })]))).toBe(false);
});
