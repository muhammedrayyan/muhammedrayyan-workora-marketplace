// Find Talent rules, ported from public/goworkora/features/talent/workflow.js,
// features/talent/actions.js and shared/public-privacy.js (parity-tested).

import { safeTalentError } from "@/api/errors";

export const TALENT_PAGE_SIZE = 12;
export const TALENT_CURRENCIES = ["AUD", "CAD", "EUR", "GBP", "INR", "NZD", "PKR", "SGD", "USD", "ZAR"];
export const TALENT_EXPERIENCE_LEVELS = ["entry", "intermediate", "expert"];
export const TALENT_AVAILABILITY = ["available", "limited", "unavailable"];
export const TALENT_SORTS = ["relevance", "rating", "rate_low", "contracts", "newest"] as const;
export const TALENT_SORT_LABELS: Record<string, string> = {
  relevance: "Best match",
  rating: "Highest rated",
  rate_low: "Lowest rate",
  contracts: "Most contracts",
  newest: "Newest profiles",
};
export const TALENT_RATING_OPTIONS = ["4", "4.5", "4.8"];

export const TALENT_TIMEZONE_REGIONS: readonly (readonly [string, string, number, number])[] = Object.freeze([
  ["americas", "Americas (UTC−10 to UTC−3)", -600, -180],
  ["europe-africa", "Europe & Africa (UTC−1 to UTC+3)", -60, 180],
  ["middle-east-south-asia", "Middle East & South Asia (UTC+3 to UTC+6)", 180, 360],
  ["asia-pacific", "Asia-Pacific (UTC+6 to UTC+13)", 360, 780],
] as const);

export type TalentFilters = {
  query: string;
  skillSlugs: string[];
  category: string;
  experience: string;
  rateMin: string;
  rateMax: string;
  currency: string;
  country: string;
  region: string;
  timezoneMin: string;
  timezoneMax: string;
  availability: string;
  verified: boolean;
  minimumRating: string;
  minimumContracts: string;
  sort: string;
  page: number;
};

export const EMPTY_TALENT_FILTERS: TalentFilters = {
  query: "",
  skillSlugs: [],
  category: "",
  experience: "",
  rateMin: "",
  rateMax: "",
  currency: "USD",
  country: "",
  region: "",
  timezoneMin: "",
  timezoneMax: "",
  availability: "",
  verified: false,
  minimumRating: "",
  minimumContracts: "",
  sort: "relevance",
  page: 1,
};

const nullable = (value: unknown) => (value == null || value === "" || value === "all" ? null : String(value));
const positiveInteger = (value: unknown, fallback: number) => {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export function majorToMinor(value: unknown): number | null {
  if (value == null || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null;
}

export function talentRpcArgs(filters: TalentFilters, { savedOnly = false } = {}) {
  const timezoneMin = nullable(filters.timezoneMin);
  const timezoneMax = nullable(filters.timezoneMax);
  return {
    p_query: nullable(filters.query),
    p_skill_slugs: filters.skillSlugs ?? [],
    p_category: nullable(filters.category),
    p_experience_level: nullable(filters.experience),
    p_rate_min_minor: majorToMinor(filters.rateMin),
    p_rate_max_minor: majorToMinor(filters.rateMax),
    p_currency: filters.rateMin || filters.rateMax ? filters.currency : null,
    p_country_code: nullable(filters.country)?.toUpperCase() ?? null,
    p_region: nullable(filters.region),
    p_timezone_min_offset: timezoneMin == null ? null : Number(timezoneMin),
    p_timezone_max_offset: timezoneMax == null ? null : Number(timezoneMax),
    p_availability: nullable(filters.availability),
    p_verified: filters.verified ? true : null,
    p_min_rating: nullable(filters.minimumRating) == null ? null : Number(filters.minimumRating),
    p_min_completed_contracts: nullable(filters.minimumContracts) == null ? null : Number(filters.minimumContracts),
    p_saved_only: savedOnly,
    p_sort: (TALENT_SORTS as readonly string[]).includes(filters.sort) ? filters.sort : "relevance",
    p_page: positiveInteger(filters.page, 1),
    p_page_size: TALENT_PAGE_SIZE,
  };
}

/** Number of narrowing filters (keyword, sort and page excluded) — for the Filters button badge. */
export function activeTalentFilterCount(filters: TalentFilters): number {
  return [
    filters.skillSlugs.length > 0,
    filters.category,
    filters.experience,
    filters.rateMin || filters.rateMax,
    filters.country,
    filters.region,
    filters.timezoneMin !== "" || filters.timezoneMax !== "",
    filters.availability,
    filters.verified,
    filters.minimumRating,
    filters.minimumContracts,
  ].filter(Boolean).length;
}

export function talentTimezoneRegion(filters: Pick<TalentFilters, "timezoneMin" | "timezoneMax">): string {
  const match = TALENT_TIMEZONE_REGIONS.find(([, , min, max]) => String(filters.timezoneMin) === String(min) && String(filters.timezoneMax) === String(max));
  if (match) return match[0];
  return filters.timezoneMin !== "" || filters.timezoneMax !== "" ? "custom" : "";
}

export function timezoneRangeForRegion(region: string) {
  const match = TALENT_TIMEZONE_REGIONS.find(([key]) => key === region);
  return match ? { timezoneMin: String(match[2]), timezoneMax: String(match[3]) } : { timezoneMin: "", timezoneMax: "" };
}

export function formatTalentRate(value: number | null | undefined, currency = "USD"): string {
  if (value == null) return "Rate unavailable";
  try {
    return `${new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(value) / 100)}/hr`;
  } catch {
    return `${(Number(value) / 100).toFixed(2)} ${currency}/hr`;
  }
}

export function statusLabel(value: unknown): string {
  return String(value || "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function timezoneLabel(offsetMinutes: unknown): string {
  const value = Number(offsetMinutes || 0);
  const sign = value >= 0 ? "+" : "−";
  const hours = Math.floor(Math.abs(value) / 60);
  const minutes = Math.abs(value) % 60;
  return `UTC${sign}${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}


// shared/public-privacy.js
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_PATTERN = /(?:^|\s)\+?\d[\d\s().-]{7,}\d(?:$|\s)/;
const URL_PATTERN = /(?:https?:\/\/|www\.)/i;

export function containsPrivateContact(value: unknown): boolean {
  const text = String(value || "").trim();
  return EMAIL_PATTERN.test(text) || PHONE_PATTERN.test(text) || URL_PATTERN.test(text);
}

export function safePublicDisplayName(value: unknown, fallback = "GoWorkora professional"): string {
  const text = String(value || "").trim();
  return text && !containsPrivateContact(text) ? text : fallback;
}

export function safePublicProfessionalTitle(value: unknown, fallback = "Independent professional"): string {
  const text = String(value || "").trim();
  return text && !containsPrivateContact(text) ? text : fallback;
}

// Invitation dialog wording (features/talent/actions.js openInviteDialog).
export const INVITE_COPY = {
  kicker: "Personal invitation",
  title: (name: string) => `Invite ${name}`,
  body: "Select an eligible job and add a personalized message.",
  defaultMessage: (name: string) => `Hi ${name}, I reviewed your GoWorkora profile and would like to invite you to consider this opportunity.`,
  alreadyAppliedNote: (name: string, count: number) =>
    `${name} already applied to ${count === 1 ? "one of your jobs" : `${count} of your jobs`}. Review the proposal instead of inviting again.`,
  alreadyAppliedError: (name: string) => `${name} has already applied to this job. Review their proposal instead of sending an invitation.`,
  appliedSuffix: " — already applied",
  sent: (name: string) => `Invitation sent to ${name}.`,
  failed: "The invitation could not be sent.",
  send: "Send invitation",
  noJobs: "Publish an open job to invite this professional.",
};

/** Client-side check before create_job_invitation (the database refuses too). */
export function inviteProblem({ jobId, message, appliedJobIds, name }: { jobId: string | null; message: string; appliedJobIds: Set<string>; name: string }): string | null {
  if (!jobId) return "Choose an open, published job that is still accepting proposals.";
  if (appliedJobIds.has(jobId)) return INVITE_COPY.alreadyAppliedError(name);
  const length = message.trim().length;
  if (length < 20 || length > 2000) return "Write a personalized invitation message of at least 20 characters.";
  return null;
}

export const ACTIVE_APPLICATION_STATUSES = ["submitted", "viewed", "shortlisted", "interview", "accepted"];

// Error wording: the shared port in src/api/errors.ts (features/talent/workflow.js safeTalentError).
export { safeTalentError };
