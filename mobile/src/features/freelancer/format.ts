// Display helpers for public client facts and files (web experience.js countryName / monthYear / fileSize).

import { parseDate } from "@/utils/format";

export function countryName(code: string | null | undefined): string {
  if (!code) return "";
  try {
    const DisplayNames = (Intl as unknown as { DisplayNames?: new (locales: undefined, options: { type: string }) => { of(code: string): string | undefined } })
      .DisplayNames;
    if (!DisplayNames) return String(code).toUpperCase();
    return new DisplayNames(undefined, { type: "region" }).of(String(code).toUpperCase()) || code;
  } catch {
    return code;
  }
}

export function monthYear(value: string | null | undefined): string {
  // Date-only values are calendar days (local), see parseDate.
  const parsed = parseDate(value);
  if (!parsed) return "";
  try {
    return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(parsed);
  } catch {
    return String(parsed.getFullYear());
  }
}

export function fileSize(bytes: number | null | undefined): string {
  const value = Number(bytes) || 0;
  return value >= 1048576 ? `${(value / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(value / 1024))} KB`;
}

/** YYYY-MM-DD (the web <input type="date"> value), or null when it is not a real date. */
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
