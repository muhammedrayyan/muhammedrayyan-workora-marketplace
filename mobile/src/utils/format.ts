// Money and date formatting shared by every feature.
// Amounts are stored in minor units (cents) in the database, exactly as the
// website treats them (features/jobs/workflow.js formatMoney).

export const NOT_SPECIFIED = "Not specified";

/** web: formatMoney(value, currency) — value in minor units. */
export function formatMoney(value: number | string | null | undefined, currency = "USD", locale?: string): string {
  if (value == null) return NOT_SPECIFIED;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return NOT_SPECIFIED;
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 2 }).format(amount / 100);
  } catch {
    // Unknown currency code: fall back to a plain number with the code.
    return `${(amount / 100).toFixed(2)} ${currency}`;
  }
}

/** Whole numbers with grouping, e.g. a GoSparks balance (web: toLocaleString()). */
export function formatCount(value: number | string | null | undefined, locale?: string): string {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? amount.toLocaleString(locale) : "—";
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parses a database value into a Date. Date-only values ("2026-12-01":
 * availability, work history, education, deadlines) are calendar days, so they
 * are read as local midnight. `new Date("2026-12-01")` would read UTC midnight
 * and show the previous day anywhere west of UTC.
 */
export function parseDate(value: Date | string | number | null | undefined): Date | null {
  if (value == null || value === "") return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "string") {
    const match = DATE_ONLY.exec(value.trim());
    if (match) {
      const [, y, m, d] = match.map(Number) as [number, number, number, number];
      const local = new Date(y, m - 1, d);
      return local.getFullYear() === y && local.getMonth() === m - 1 && local.getDate() === d ? local : null;
    }
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const toDate = parseDate;

/** "26 Nov 2026" */
export function formatDate(value: Date | string | number | null | undefined, locale = "en"): string {
  const date = toDate(value);
  return date ? date.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }) : NOT_SPECIFIED;
}

/** "26 Nov 2026, 14:05" */
export function formatDateTime(value: Date | string | number | null | undefined, locale = "en"): string {
  const date = toDate(value);
  return date ? date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : NOT_SPECIFIED;
}

const RELATIVE_STEPS: [number, string][] = [
  [60, "second"],
  [60, "minute"],
  [24, "hour"],
  [7, "day"],
  [4.34524, "week"],
  [12, "month"],
  [Number.POSITIVE_INFINITY, "year"],
];

/**
 * "just now", "5 minutes ago", "in 2 days", "yesterday" — for lists, chats and
 * notifications. English wording (like the website); written by hand because
 * Hermes does not ship Intl.RelativeTimeFormat.
 */
export function formatRelative(value: Date | string | number | null | undefined, now: Date | number = Date.now()): string {
  const date = toDate(value);
  if (!date) return "";
  let delta = (date.getTime() - Number(now instanceof Date ? now.getTime() : now)) / 1000;
  if (Math.abs(delta) < 45) return "just now";
  for (const [size, unit] of RELATIVE_STEPS) {
    if (Math.abs(delta) < size) {
      const amount = Math.max(1, Math.round(Math.abs(delta)));
      if (unit === "day" && amount === 1) return delta < 0 ? "yesterday" : "tomorrow";
      const label = `${amount} ${unit}${amount === 1 ? "" : "s"}`;
      return delta < 0 ? `${label} ago` : `in ${label}`;
    }
    delta /= size;
  }
  return formatDate(date);
}

/** Initials for avatars: "Ada Lovelace" -> "AL", "ada@x.com" -> "A". */
export function initials(name: string | null | undefined): string {
  const words = String(name ?? "")
    .replace(/@.*/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (!words.length) return "?";
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}
