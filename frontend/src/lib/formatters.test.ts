import { describe, expect, it } from "vitest";
import { currency, formatDate, formatDateTime } from "./formatters";

describe("currency", () => {
  it("formats a numeric string without ever passing through a JS number for the caller", () => {
    expect(currency("1234.5")).toBe("Q 1,234.50");
  });

  it("formats a plain number the same way", () => {
    expect(currency(1234.5)).toBe("Q 1,234.50");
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
});

describe("formatDateTime", () => {
  it("renders a date and time", () => {
    const out = formatDateTime("2026-03-05T14:30:00Z");
    expect(out).toMatch(/2026/);
  });
});
