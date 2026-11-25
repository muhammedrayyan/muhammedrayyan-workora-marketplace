// Human-readable profile values: month-year dates and labels for stored
// enum values, so profiles never show "2021-03-01" or "available".

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2021-03-01" → "Mar 2021"; "2021" → "2021"; anything else → "". */
export function formatMonthYear(value) {
  const text = String(value ?? "").trim();
  const match = text.match(/^(\d{4})(?:-(\d{1,2}))?/);
  if (!match) return "";
  const month = Number(match[2]);
  return month >= 1 && month <= 12 ? `${MONTHS[month - 1]} ${match[1]}` : match[1];
}

/** "Mar 2021 – Present", "Mar 2021 – Jun 2023", or a single side when the other is missing. */
export function formatDateRange(start, end, { current = false } = {}) {
  const from = formatMonthYear(start);
  const to = current ? "Present" : formatMonthYear(end);
  if (from && to) return `${from} – ${to}`;
  return from || (to === "Present" ? "Present" : to) || "";
}

const LABELS = Object.freeze({
  availability: { available: "Available now", limited: "Limited availability", unavailable: "Not available" },
  experience: { entry: "Entry level", intermediate: "Intermediate", expert: "Expert" },
  proficiency: { basic: "Basic", conversational: "Conversational", professional: "Professional", native: "Native or bilingual", fluent: "Fluent" },
  visibility: { public: "Public", marketplace: "Marketplace members", private: "Private" },
  verification: { verified: "Verified", pending: "In review", rejected: "Needs attention", unverified: "Not verified" },
  account: { active: "Active", pending: "Pending verification", suspended: "Suspended" },
});

/** Sentence-case fallback for unknown values: "hiring_manager" → "Hiring manager". */
export function humanizeValue(value) {
  const text = String(value ?? "").trim().replaceAll("_", " ").replaceAll("-", " ");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
}

/** @param {keyof typeof LABELS} kind */
export function profileValueLabel(kind, value, fallback = "Not set") {
  if (value === null || value === undefined || value === "") return fallback;
  return LABELS[kind]?.[String(value)] || humanizeValue(value);
}
