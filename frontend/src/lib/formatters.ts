const CURRENCY_SYMBOL = import.meta.env.VITE_CURRENCY_SYMBOL ?? "Q";

function parseDecimal(value: string): { units: bigint; scale: number } {
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(value)) throw new Error("Invalid decimal");
  const [integer, fraction = ""] = value.split(".");
  return { units: BigInt(integer + fraction), scale: fraction.length };
}

function power(scale: number): bigint {
  return 10n ** BigInt(scale);
}

function decimalString(units: bigint, scale: number): string {
  const sign = units < 0n ? "-" : "";
  const digits = (units < 0n ? -units : units).toString().padStart(scale + 1, "0");
  return sign + (scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits);
}

export function decimalAdd(a: string, b: string): string {
  const x = parseDecimal(a), y = parseDecimal(b);
  const scale = Math.max(x.scale, y.scale);
  return decimalString(x.units * power(scale - x.scale) + y.units * power(scale - y.scale), scale);
}

export function decimalMul(a: string, intOrDecimal: string | number): string {
  if (typeof intOrDecimal === "number" && !Number.isSafeInteger(intOrDecimal)) throw new Error("Expected safe integer");
  const x = parseDecimal(a), y = parseDecimal(String(intOrDecimal));
  return decimalString(x.units * y.units, x.scale + y.scale);
}

// Round to nearest, with exact ties away from zero (including negative values).
export function decimalDiv(a: string, b: string, scale: number): string {
  if (!Number.isSafeInteger(scale) || scale < 0) throw new Error("Invalid scale");
  const x = parseDecimal(a), y = parseDecimal(b);
  if (y.units === 0n) throw new Error("Division by zero");
  const numerator = x.units * power(y.scale + scale);
  const denominator = y.units * power(x.scale);
  const negative = (numerator < 0n) !== (denominator < 0n);
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const rounded = n / d + (n % d * 2n >= d ? 1n : 0n);
  return decimalString(negative ? -rounded : rounded, scale);
}

export function compareDecimal(a: string, b: string): -1 | 0 | 1 {
  const difference = parseDecimal(decimalAdd(a, decimalMul(b, -1))).units;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export function currency(value: string | number, symbol = CURRENCY_SYMBOL): string {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return "—";
  try {
    const [integer, fraction] = decimalDiv(String(value), "1", 2).split(".");
    return `${symbol} ${integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction}`;
  } catch {
    return "—";
  }
}

export function formatDate(iso: string): string {
  // A bare "YYYY-MM-DD" (expiry dates, document dates) is a calendar date, not an instant:
  // `new Date("2027-01-13")` is UTC midnight, which renders as Jan 12 west of UTC.
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const date = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(iso);
  return date.toLocaleDateString("es-GT", { day: "2-digit", month: "short", year: "numeric" });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("es-GT", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export interface LotLabelData {
  loteId: string;
  numeroFactura?: string | null;
  fechaVencimiento?: string | null;
  fechaIngreso?: string | null;
}

export function lotLabel(lot: LotLabelData): string {
  const identity = lot.numeroFactura?.trim()
    ? `Fact. ${lot.numeroFactura.trim()}`
    : lot.fechaIngreso ? `Ingreso ${formatDate(lot.fechaIngreso)}` : `Lote ${lot.loteId.slice(0, 8)}`;
  if (!lot.numeroFactura?.trim() && !lot.fechaIngreso && !lot.fechaVencimiento) return identity;
  return `${identity} · ${lot.fechaVencimiento ? `vence ${formatDate(lot.fechaVencimiento)}` : "sin vencimiento"}`;
}
