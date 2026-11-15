import { compareDecimal } from "@/lib/formatters";
import type { SolicitudLinea } from "./types";

const fields = [
  "cantidad", "unidadPresentacion", "cantidadPresentacion", "unidadesPorCaja",
  "costoUnitario", "costoTotal", "fechaVencimiento", "descripcion", "motivo",
] as const;
export type LineaDiffField = typeof fields[number];
export interface LineaDiff {
  tipo: "agregada" | "eliminada" | "modificada" | "sinCambios";
  anterior: SolicitudLinea | null;
  actual: SolicitudLinea | null;
  campos: LineaDiffField[];
}

// Version rows receive new UUIDs. Match by product + lot + dispatch line, with
// occurrence order for duplicates. A change of lot/product is removal + addition;
// row UUIDs, position and display names are not business changes.
function identity(line: SolicitudLinea): string {
  return JSON.stringify([line.productoId, line.loteId, line.despachoLineaId]);
}

/** Pure, non-mutating diff; decimal scale differences (2.0 vs 2.0000) are equal. */
export function diffLineas(anterior: readonly SolicitudLinea[], actual: readonly SolicitudLinea[]): LineaDiff[] {
  const remaining = new Map<string, SolicitudLinea[]>();
  for (const line of [...anterior].sort((a, b) => a.orden - b.orden)) {
    const key = identity(line);
    remaining.set(key, [...(remaining.get(key) ?? []), line]);
  }
  const result: LineaDiff[] = [...actual].sort((a, b) => a.orden - b.orden).map(line => {
    const before = remaining.get(identity(line))?.shift();
    if (!before) return { tipo: "agregada", anterior: null, actual: line, campos: [] };
    const campos = fields.filter(field => {
      const a = before[field], b = line[field];
      if ((field === "costoUnitario" || field === "costoTotal") && a !== null && b !== null) {
        return compareDecimal(String(a), String(b)) !== 0;
      }
      return a !== b;
    });
    return { tipo: campos.length ? "modificada" : "sinCambios", anterior: before, actual: line, campos };
  });
  for (const lines of remaining.values()) {
    for (const line of lines) result.push({ tipo: "eliminada", anterior: line, actual: null, campos: [] });
  }
  return result;
}
