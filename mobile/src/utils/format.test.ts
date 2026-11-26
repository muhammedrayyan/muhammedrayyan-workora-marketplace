import { formatMoney as webFormatMoney } from "../../../public/goworkora/features/jobs/workflow.js";

import { formatCount, formatDate, formatDateTime, formatMoney, formatRelative, initials, NOT_SPECIFIED } from "./format";

describe("formatMoney", () => {
  it("formats minor units like the website", () => {
    for (const [value, currency] of [
      [123456, "USD"],
      [0, "USD"],
      [99, "EUR"],
      [5000, "NZD"],
      ["2500", "GBP"],
    ] as const) {
      expect(formatMoney(value, currency, "en-US")).toBe(new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(value) / 100));
    }
    expect(formatMoney(123456, "USD", "en-US")).toBe("$1,234.56");
  });

  it("matches the web's null handling", () => {
    expect(formatMoney(null)).toBe(NOT_SPECIFIED);
    expect(formatMoney(undefined)).toBe(webFormatMoney(undefined));
    expect(formatMoney(null)).toBe(webFormatMoney(null));
  });

  it("survives bad input", () => {
    expect(formatMoney("abc")).toBe(NOT_SPECIFIED);
    expect(formatMoney(100, "NOPE")).toBe("1.00 NOPE");
  });
});

describe("dates", () => {
  it("formats dates and handles missing values", () => {
    expect(formatDate("2026-11-26T10:00:00Z")).toMatch(/26 Nov 2026|Nov 26, 2026/);
    expect(formatDate(null)).toBe(NOT_SPECIFIED);
    expect(formatDate("not a date")).toBe(NOT_SPECIFIED);
    expect(formatDateTime("2026-11-26T10:00:00Z")).toMatch(/2026/);
  });

  it("formats relative times", () => {
    const now = Date.parse("2026-11-26T12:00:00Z");
    expect(formatRelative(now - 10_000, now)).toBe("just now");
    expect(formatRelative(now - 5 * 60_000, now)).toBe("5 minutes ago");
    expect(formatRelative(now - 60 * 60_000, now)).toBe("1 hour ago");
    expect(formatRelative(now - 24 * 3_600_000, now)).toBe("yesterday");
    expect(formatRelative(now + 2 * 24 * 3_600_000, now)).toBe("in 2 days");
    expect(formatRelative(now - 3 * 7 * 24 * 3_600_000, now)).toBe("3 weeks ago");
    expect(formatRelative(null, now)).toBe("");
  });
});

describe("misc", () => {
  it("formats counts and initials", () => {
    expect(formatCount(12345, "en-US")).toBe("12,345");
    expect(formatCount("x")).toBe("—");
    expect(initials("Ada Lovelace")).toBe("AL");
    expect(initials("ada@example.com")).toBe("A");
    expect(initials("")).toBe("?");
    expect(initials("Grace Brewster Hopper")).toBe("GH");
  });
});
