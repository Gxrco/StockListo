import { afterEach, describe, expect, it, vi } from "vitest";
import { currency, decimalAdd, decimalMul, decimalDiv, compareDecimal, formatDate, formatDateTime, formatTime, setDisplayTimeZone, todayIso, lotLabel } from "./formatters";

describe("currency", () => {
  it("formats a numeric string without ever passing through a JS number for the caller", () => {
    expect(currency("1234.5")).toBe("Q 1,234.50");
  });

  it("formats a plain number the same way", () => {
    expect(currency(1234)).toBe("Q 1,234.00");
    expect(currency(1234.5)).toBe("—");
  });

  it("accepts a custom currency symbol", () => {
    expect(currency("10", "$")).toBe("$ 10.00");
  });

  it("pads to two decimals", () => {
    expect(currency("10")).toBe("Q 10.00");
  });
});

describe("formatDate", () => {
  it("renders a short es-GT date", () => {
    expect(formatDate("2026-03-05T00:00:00Z")).toMatch(/2026/);
  });

  it("keeps a date-only value on its calendar day in any timezone", () => {
    // Vitest runs on Node; the app's tsconfig has no Node types, so reach `process` untyped.
    const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } })
      .process.env;
    const original = env.TZ;
    env.TZ = "America/Guatemala"; // UTC-6: a UTC parse would show the 12th
    try {
      expect(formatDate("2027-01-13")).toMatch(/^13\b/);
    } finally {
      env.TZ = original;
    }
  });
});

describe("formatDateTime", () => {
  it("renders a date and time", () => {
    const out = formatDateTime("2026-03-05T14:30:00Z");
    expect(out).toMatch(/2026/);
  });
});

describe("decimal helpers", () => {
  it("adds and multiplies exactly", () => {
    expect(decimalAdd("0.1", "0.2")).toBe("0.3");
    expect(decimalAdd("-2.50", "1.25")).toBe("-1.25");
    expect(decimalMul("12.5000", 3)).toBe("37.5000");
    expect(decimalMul("-0.1", "0.2")).toBe("-0.02");
    expect(decimalAdd("9007199254740993", "1")).toBe("9007199254740994");
  });
  it("rounds ties away from zero", () => {
    expect(decimalDiv("1", "8", 2)).toBe("0.13");
    expect(decimalDiv("-1", "8", 2)).toBe("-0.13");
    expect(decimalDiv("1", "-8", 2)).toBe("-0.13");
    expect(decimalDiv("1", "3", 4)).toBe("0.3333");
    expect(currency("999.995")).toBe("Q 1,000.00");
    expect(currency("-1.005")).toBe("Q -1.01");
    expect(currency("x")).toBe("—");
    expect(() => decimalDiv("1", "0", 2)).toThrow();
  });
  it("compares decimal values, including negative and padded values", () => {
    expect(compareDecimal("9.0000", "12.5000")).toBe(-1);
    expect(compareDecimal("12.5000", "9.0000")).toBe(1);
    expect(compareDecimal("-12.5", "-9")).toBe(-1);
    expect(compareDecimal("9.0", "9.0000")).toBe(0);
  });
});

describe("lotLabel", () => {
  const lot = { loteId: "12345678-1234-5678-9abc-123456789abc" };
  it("prefers the invoice and formats expiry as a calendar date", () => {
    const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
    const original = env.TZ;
    env.TZ = "America/Guatemala";
    try {
      expect(lotLabel({ ...lot, numeroFactura: "FAC-001", fechaIngreso: "2026-11-12T18:00:00Z", fechaVencimiento: "2027-01-13" })).toBe("Fact. FAC-001 · vence 13 ene 2027");
    } finally {
      if (original === undefined) delete env.TZ;
      else env.TZ = original;
    }
  });
  it("uses the ingress date when no invoice is present", () => {
    expect(lotLabel({ ...lot, numeroFactura: null, fechaIngreso: "2026-11-12T18:00:00Z", fechaVencimiento: "2027-01-13" })).toBe("Ingreso 12 nov 2026 · vence 13 ene 2027");
  });
  it("labels a known lot without expiry", () => {
    expect(lotLabel({ ...lot, numeroFactura: "FAC-001", fechaVencimiento: null })).toBe("Fact. FAC-001 · sin vencimiento");
    expect(lotLabel({ ...lot, numeroFactura: " ", fechaIngreso: "2026-11-12T18:00:00Z" })).toBe("Ingreso 12 nov 2026 · sin vencimiento");
  });
  it("keeps expiry when it is the only known metadata", () => {
    expect(lotLabel({ ...lot, fechaVencimiento: "2027-01-13" })).toBe("Lote 12345678 · vence 13 ene 2027");
  });
  it("supports older carts with missing or null metadata", () => {
    expect(lotLabel(lot)).toBe("Lote 12345678");
    expect(lotLabel({ ...lot, numeroFactura: null, fechaIngreso: null, fechaVencimiento: null })).toBe("Lote 12345678");
  });
});


describe("platform time zone", () => {
  afterEach(() => {
    setDisplayTimeZone("America/Guatemala");
    vi.useRealTimers();
  });

  it("uses the platform date when UTC is already on the next day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T05:30:00Z"));
    setDisplayTimeZone("America/Guatemala");
    expect(todayIso()).toBe("2026-12-08");
    expect(formatDate("2026-12-09T05:30:00Z")).toBe("08 dic 2026");
    expect(formatDateTime("2026-12-09T05:30:00Z")).toBe(new Date("2026-12-08T23:30:00-06:00").toLocaleString("es-GT", {
      timeZone: "America/Guatemala", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    }));
    expect(formatTime("2026-12-09T05:30:00Z")).toBe(new Date("2026-12-09T05:30:00Z").toLocaleTimeString("es-GT", {
      timeZone: "America/Guatemala", hour: "2-digit", minute: "2-digit",
    }));
    setDisplayTimeZone("UTC");
    expect(todayIso()).toBe("2026-12-09");
    expect(formatDate("2026-12-09T05:30:00Z")).toBe("09 dic 2026");
  });

  it("keeps calendar dates unchanged across platform zones", () => {
    for (const zone of ["America/Guatemala", "America/New_York", "UTC", "Pacific/Auckland"]) {
      setDisplayTimeZone(zone);
      expect(formatDate("2027-01-13")).toBe("13 ene 2027");
    }
  });

  it("ignores an invalid persisted zone", () => {
    setDisplayTimeZone("America/Guatemala");
    setDisplayTimeZone("Mars/Olympus");
    expect(formatDate("2026-12-09T05:30:00Z")).toBe("08 dic 2026");
  });
});
