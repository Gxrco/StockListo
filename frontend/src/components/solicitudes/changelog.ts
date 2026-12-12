import { compareDecimal, currency } from "@/lib/formatters";
import type { SolicitudLinea } from "./types";

export interface ProductoCambio { productoId: string; nombre: string; antes: number; despues: number }
export interface DatoCambio { productoId: string; nombre: string; campos: { campo: string; antes: string; despues: string }[] }
export interface VersionChangelog {
  agregados: ProductoCambio[];
  eliminados: ProductoCambio[];
  cantidad: ProductoCambio[];
  datos: DatoCambio[];
}

const campos = [
  ["unidadPresentacion", "Presentación"], ["unidadesPorCaja", "Unidades por caja"],
  ["costoUnitario", "Costo unitario"], ["costoTotal", "Costo total"],
  ["fechaVencimiento", "Vencimiento"], ["descripcion", "Descripción"], ["motivo", "Motivo"],
] as const;

function show(field: string, value: string | number | null): string {
  if (value == null || value === "") return "—";
  return field === "costoUnitario" || field === "costoTotal" ? currency(String(value)) : String(value);
}

function same(field: string, a: string | number | null, b: string | number | null): boolean {
  if ((field === "costoUnitario" || field === "costoTotal") && a != null && b != null) return compareDecimal(String(a), String(b)) === 0;
  return (a ?? null) === (b ?? null);
}

function byProduct(lines: readonly SolicitudLinea[]) {
  const products = new Map<string, { nombre: string; total: number; lines: SolicitudLinea[] }>();
  for (const line of [...lines].sort((a, b) => a.orden - b.orden)) {
    const entry = products.get(line.productoId) ?? { nombre: line.productoNombre ?? "Producto sin nombre", total: 0, lines: [] };
    entry.total += line.cantidad;
    entry.lines.push(line);
    products.set(line.productoId, entry);
  }
  return products;
}

/**
 * What the requester changed between two versions, per product. Dispatch lots are
 * re-resolved on every version, so lots are not compared: only units per product and,
 * for single-line products on the same lot, the fields the requester typed.
 */
export function versionChangelog(anterior: readonly SolicitudLinea[], actual: readonly SolicitudLinea[]): VersionChangelog {
  const before = byProduct(anterior), after = byProduct(actual);
  const result: VersionChangelog = { agregados: [], eliminados: [], cantidad: [], datos: [] };
  for (const [productoId, now] of after) {
    const prev = before.get(productoId);
    if (!prev) { result.agregados.push({ productoId, nombre: now.nombre, antes: 0, despues: now.total }); continue; }
    if (prev.total !== now.total) result.cantidad.push({ productoId, nombre: now.nombre, antes: prev.total, despues: now.total });
    if (prev.lines.length === 1 && now.lines.length === 1 && prev.lines[0].loteId === now.lines[0].loteId) {
      const [a, b] = [prev.lines[0], now.lines[0]];
      const changed = campos
        .filter(([field]) => !(field === "costoTotal" && (a.costoUnitario != null || b.costoUnitario != null)))
        .filter(([field]) => !same(field, a[field], b[field]))
        .map(([field, campo]) => ({ campo, antes: show(field, a[field]), despues: show(field, b[field]) }));
      if (changed.length) result.datos.push({ productoId, nombre: now.nombre, campos: changed });
    }
  }
  for (const [productoId, prev] of before) {
    if (!after.has(productoId)) result.eliminados.push({ productoId, nombre: prev.nombre, antes: prev.total, despues: 0 });
  }
  return result;
}

export function hasChanges(log: VersionChangelog): boolean {
  return log.agregados.length + log.eliminados.length + log.cantidad.length + log.datos.length > 0;
}
