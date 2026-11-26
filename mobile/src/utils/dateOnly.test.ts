import { monthYear } from "@/features/freelancer/format";

import { formatDate, parseDate } from "./format";

// Date-only database values ("YYYY-MM-DD": availability, work history,
// education, deadlines) are calendar days and must show the same day in every
// timezone (QA N-2: one day early west of UTC).
//
// The process timezone cannot be switched inside Jest, so `npm run
// test:timezones` (part of `npm run check`) runs this file once per zone with
// TZ set: America/Toronto, Pacific/Honolulu, UTC, Asia/Kolkata, Pacific/Kiritimati.
const zone = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone;

describe(`date-only values (TZ=${zone})`, () => {
  it("documents the bug being prevented: a naive parse is a day early west of UTC", () => {
    const westOfUtc = new Date(2026, 11, 1).getTimezoneOffset() > 0;
    expect(new Date("2026-12-01").getDate()).toBe(westOfUtc ? 30 : 1);
  });

  it("parses YYYY-MM-DD as that local calendar day", () => {
    const date = parseDate("2026-12-01");
    expect(date).not.toBeNull();
    expect([date!.getFullYear(), date!.getMonth(), date!.getDate()]).toEqual([2026, 11, 1]);
    expect(parseDate("2024-02-29")?.getDate()).toBe(29);
    expect(parseDate("2026-01-01")?.getFullYear()).toBe(2026);
  });

  it("formats the stored day, never the day before", () => {
    expect(formatDate("2026-12-01")).toBe("Dec 1, 2026");
    expect(formatDate("2026-01-01")).toBe("Jan 1, 2026");
    expect(monthYear("2026-01-01")).toMatch(/January 2026/);
  });

  it("rejects impossible dates and keeps timestamps as instants", () => {
    expect(parseDate("2026-02-30")).toBeNull();
    expect(parseDate("")).toBeNull();
    expect(parseDate("2026-12-01T12:00:00Z")?.toISOString()).toBe("2026-12-01T12:00:00.000Z");
  });
});
