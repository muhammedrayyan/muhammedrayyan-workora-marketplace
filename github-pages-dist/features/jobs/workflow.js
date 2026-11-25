import { ACCOUNT_RESTRICTED_MESSAGE, isAccountRestrictionError } from '../../shared/account-restriction.js';
import { profileApprovalErrorMessage } from '../../shared/profile-review.js';
import { MARKETPLACE_CATEGORIES, canonicalCategory } from '../../shared/categories.js';
export { canonicalCategory };
// Job categories are the unified marketplace list (the skill categories).
export const JOB_CATEGORIES = MARKETPLACE_CATEGORIES;

export const JOB_CURRENCIES = ["AUD", "CAD", "EUR", "GBP", "INR", "NZD", "PKR", "SGD", "USD", "ZAR"];
export const JOB_PAGE_SIZE = 8;

export function majorToMinor(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null;
}

export function minorToMajor(value) {
  return value == null ? "" : String(Number(value) / 100);
}

export function formatMoney(value, currency = "USD") {
  if (value == null) return "Not specified";
  return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(value) / 100);
}

export function jobSlug(title, suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 8)) {
  const base = String(title ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 52) || "job";
  return `${base}-${suffix}`;
}

/**
 * Slug for a saved job. Published (or paused/closed) jobs keep their public
 * URL. Drafts follow the title: when the title no longer matches the slug
 * (for example a duplicated "-copy-" job that was renamed) a fresh slug is made.
 */
export function draftJobSlug(title, currentSlug = "", status = "draft", suffix) {
  const current = String(currentSlug || "").trim();
  if (current && status && status !== "draft") return current;
  const fresh = suffix === undefined ? jobSlug(title) : jobSlug(title, suffix);
  if (!current) return fresh;
  const base = (slug) => String(slug).replace(/-[0-9a-z]{8}$/i, "");
  return base(current) === base(fresh) ? current : fresh;
}

const pad2 = (value) => String(value).padStart(2, "0");

/**
 * Value for an <input type="datetime-local"> in the viewer's own timezone.
 * The browser reads that input back as local time, so the pair round-trips
 * without shifting by the UTC offset.
 */
export function toLocalDateTimeInput(value) {
  if (value == null || value === "") return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** ISO timestamp for a datetime-local value (read as local time), or null. */
export function fromLocalDateTimeInput(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

// Why a job page cannot accept proposals (or be shown at all).
export const JOB_AVAILABILITY_MESSAGES = Object.freeze({
  filled: { title: "This position has been filled", message: "The client hired someone for this job, so it no longer accepts proposals." },
  closed: { title: "This job is closed", message: "The client closed this job and is not accepting proposals." },
  cancelled: { title: "This job was cancelled", message: "The client cancelled this job. It is no longer open." },
  paused: { title: "This job is paused", message: "The client paused this job. It may reopen later, so check back soon." },
  deadline_passed: { title: "Proposals have closed", message: "The proposal deadline for this job has passed." },
  not_found: { title: "Job not found", message: "This job is private, was removed, or the link is incorrect." },
});

export function jobAvailabilityMessage(reason) {
  return JOB_AVAILABILITY_MESSAGES[reason] || JOB_AVAILABILITY_MESSAGES.not_found;
}

/** Reason a loaded job cannot take proposals right now, or null when open. */
export function jobClosedReason(job, now = Date.now()) {
  if (!job) return "not_found";
  if (job.status && job.status !== "published") return JOB_AVAILABILITY_MESSAGES[job.status] ? job.status : "closed";
  if (job.application_deadline && new Date(job.application_deadline).getTime() <= now) return "deadline_passed";
  return null;
}

/** True when the job limits applicants by country and the freelancer is outside it. */
export function isCountryRestricted(job, countryCode) {
  const allowed = (job?.allowed_countries || []).map((code) => String(code).trim().toUpperCase()).filter(Boolean);
  if (!allowed.length) return false;
  return !allowed.includes(String(countryCode || "").trim().toUpperCase());
}

export function normalizeScreeningQuestions(questions) {
  return (questions ?? [])
    .map((question, index) => ({
      id: String(question.id || `question-${index + 1}`).trim(),
      label: String(question.label || "").trim(),
      required: Boolean(question.required),
    }))
    .filter((question) => question.label);
}

export function clientJobRpcParams({ jobId = null, payload, skillIds = [], publish = false }) {
  return {
    p_job_id: jobId,
    p_title: payload.title,
    p_slug: payload.slug,
    p_description: payload.description,
    p_category: payload.category,
    p_experience_level: payload.experience_level,
    p_engagement_type: payload.engagement_type,
    p_budget_min_minor: payload.budget_min_minor,
    p_budget_max_minor: payload.budget_max_minor,
    p_hourly_min_minor: payload.hourly_min_minor,
    p_hourly_max_minor: payload.hourly_max_minor,
    p_currency: payload.currency,
    p_estimated_duration: payload.estimated_duration,
    p_weekly_hours: payload.weekly_hours,
    p_location_type: payload.location_type,
    p_allowed_countries: payload.allowed_countries,
    p_visibility: payload.visibility,
    p_application_deadline: payload.application_deadline,
    p_screening_questions: payload.screening_questions,
    p_skill_ids: [...new Set(skillIds)],
    p_publish: Boolean(publish),
  };
}

export function validateJobDraft(job, { forPublish = false, skillIds = [] } = {}) {
  const errors = {};
  const titleLength = String(job.title ?? "").trim().length;
  const descriptionLength = String(job.description ?? "").trim().length;
  if (!titleLength) errors.title = "Add a job title.";
  if (!descriptionLength) errors.description = "Add a job description.";
  if (!String(job.category ?? "").trim()) errors.category = "Choose a category.";
  if (!JOB_CURRENCIES.includes(String(job.currency ?? ""))) errors.currency = "Choose a supported currency.";

  const engagement = job.engagementType ?? job.engagement_type;
  const minValue = Number(engagement === "hourly" ? job.hourlyMin ?? job.hourly_min : job.budgetMin ?? job.budget_min);
  const maxRaw = engagement === "hourly" ? job.hourlyMax ?? job.hourly_max : job.budgetMax ?? job.budget_max;
  const maxValue = maxRaw === "" || maxRaw == null ? minValue : Number(maxRaw);
  if (!Number.isFinite(minValue) || minValue < 0) errors.compensation = "Enter a valid minimum amount.";
  if (!Number.isFinite(maxValue) || maxValue < minValue) errors.compensation = "The maximum must be at least the minimum.";

  if (job.applicationDeadline || job.application_deadline) {
    const deadline = new Date(job.applicationDeadline ?? job.application_deadline);
    if (Number.isNaN(deadline.getTime())) errors.applicationDeadline = "Enter a valid application deadline.";
    else if (forPublish && deadline.getTime() <= Date.now()) errors.applicationDeadline = "The deadline must be in the future.";
  }

  const questions = normalizeScreeningQuestions(job.screeningQuestions ?? job.screening_questions);
  if (questions.length > 10) errors.screeningQuestions = "Use no more than 10 screening questions.";

  if (forPublish) {
    if (titleLength < 10) errors.title = "Use a clear title with at least 10 characters.";
    if (descriptionLength < 80) errors.description = "Add at least 80 characters so freelancers can scope the work.";
    if (!skillIds.length) errors.skills = "Choose at least one required skill.";
    if (!Number.isFinite(minValue) || minValue <= 0) errors.compensation = "A positive budget or rate is required to publish.";
  }
  return errors;
}

export function validateProposalDraft(proposal, job, { forSubmit = false } = {}) {
  const errors = {};
  const coverLength = String(proposal.coverLetter ?? proposal.cover_letter ?? "").trim().length;
  const engagement = job.engagement_type ?? job.engagementType;
  const price = Number(engagement === "hourly" ? proposal.rate : proposal.budget);
  if (forSubmit && coverLength < 40) errors.coverLetter = "Write at least 40 characters about your fit for this job.";
  if (forSubmit && (!Number.isFinite(price) || price <= 0)) errors.price = engagement === "hourly" ? "Enter a positive hourly rate." : "Enter a positive project price.";
  for (const question of normalizeScreeningQuestions(job.screening_questions ?? job.screeningQuestions)) {
    if (forSubmit && question.required && !String(proposal.answers?.[question.id] ?? "").trim()) {
      errors[`answer:${question.id}`] = "This answer is required.";
    }
  }
  return errors;
}

export function filterAndSortJobs(jobs, filters = {}) {
  const query = String(filters.query ?? "").trim().toLowerCase();
  const filtered = (jobs ?? []).filter((job) => {
    const skillNames = Array.isArray(job.skillNames) ? job.skillNames.join(" ") : Array.isArray(job.skills) ? job.skills.join(" ") : "";
    if (query && !`${job.title} ${job.description} ${job.category} ${skillNames}`.toLowerCase().includes(query)) return false;
    if (filters.category && filters.category !== "all" && canonicalCategory(job.category) !== canonicalCategory(filters.category)) return false;
    if (filters.engagement && filters.engagement !== "all" && job.engagement_type !== filters.engagement) return false;
    if (filters.experience && filters.experience !== "all" && job.experience_level !== filters.experience) return false;
    if (filters.savedOnly && !filters.savedIds?.has(job.id)) return false;
    return true;
  });
  return filtered.sort((left, right) => {
    if (filters.sort === "deadline") return new Date(left.application_deadline || "9999-12-31").getTime() - new Date(right.application_deadline || "9999-12-31").getTime();
    if (filters.sort === "budget-high") {
      const leftAmount = left.engagement_type === "hourly" ? left.hourly_max_minor : left.budget_max_minor;
      const rightAmount = right.engagement_type === "hourly" ? right.hourly_max_minor : right.budget_max_minor;
      return Number(rightAmount ?? 0) - Number(leftAmount ?? 0);
    }
    return new Date(right.published_at ?? right.created_at).getTime() - new Date(left.published_at ?? left.created_at).getTime();
  });
}

export const JOB_ENGAGEMENTS = ["fixed", "hourly", "managed"];
export const JOB_EXPERIENCE_LEVELS = ["entry", "intermediate", "expert"];
export const JOB_SORTS = ["newest", "deadline", "budget-high"];

/** Find Work filters read from a query string (unknown values fall back). */
export function jobsFiltersFromQuery(query = "") {
  const params = new URLSearchParams(query);
  const pick = (key, allowed, fallback) => (allowed.includes(params.get(key)) ? params.get(key) : fallback);
  const page = Number.parseInt(params.get("page") || "", 10);
  return {
    query: (params.get("q") || "").trim(),
    category: (params.get("category") || "").trim().slice(0, 80) || "all",
    engagement: pick("engagement", JOB_ENGAGEMENTS, "all"),
    experience: pick("experience", JOB_EXPERIENCE_LEVELS, "all"),
    sort: pick("sort", JOB_SORTS, "newest"),
    onlySaved: params.get("only") === "saved",
    page: Number.isFinite(page) && page > 1 ? page : 1,
  };
}

/** Query string for Find Work filters; defaults are left out. */
export function jobsQueryFromFilters(filters = {}) {
  const params = new URLSearchParams();
  if (String(filters.query || "").trim()) params.set("q", String(filters.query).trim());
  if (filters.category && filters.category !== "all") params.set("category", filters.category);
  if (JOB_ENGAGEMENTS.includes(filters.engagement)) params.set("engagement", filters.engagement);
  if (JOB_EXPERIENCE_LEVELS.includes(filters.experience)) params.set("experience", filters.experience);
  if (JOB_SORTS.includes(filters.sort) && filters.sort !== "newest") params.set("sort", filters.sort);
  if (filters.onlySaved) params.set("only", "saved");
  if (Number(filters.page) > 1) params.set("page", String(filters.page));
  return params.toString();
}

export function parseJobsRoute(hash) {
  const normalized = String(hash || "#jobs").replace(/^#/, "");
  const [routeValue, query = ""] = normalized.split("?");
  const route = routeValue.replace(/\/+$/, "");
  const interviewMatch = route.match(/^interviews\/([^/]+)$/);
  if (interviewMatch) return { view: "interview", interviewId: decodeURIComponent(interviewMatch[1]) };
  if (route === "jobs") {
    const params = new URLSearchParams(query);
    const search = (params.get("q") || "").trim();
    const category = (params.get("category") || "").trim().slice(0, 80);
    const filters = jobsFiltersFromQuery(query);
    return {
      view: "discover",
      savedOnly: params.get("saved") === "1",
      ...(search ? { query: search } : {}),
      ...(category ? { category } : {}),
      ...(filters.engagement !== "all" ? { engagement: filters.engagement } : {}),
      ...(filters.experience !== "all" ? { experience: filters.experience } : {}),
      ...(filters.sort !== "newest" ? { sort: filters.sort } : {}),
      ...(filters.onlySaved ? { onlySaved: true } : {}),
      ...(filters.page > 1 ? { page: filters.page } : {}),
    };
  }
  if (route === "jobs/manage") return { view: "manage" };
  if (route === "jobs/new") return { view: "editor" };
  if (route === "proposals") return { view: "proposals", status: new URLSearchParams(query).get("status") || "all" };
  const proposalMatch = route.match(/^proposals\/([^/]+)$/);
  if (proposalMatch) return { view: "proposal-detail", proposalId: decodeURIComponent(proposalMatch[1]), action: new URLSearchParams(query).get("action") || null };
  const match = route.match(/^jobs\/([^/]+)(?:\/(edit|preview|proposals))?$/);
  if (!match) return { view: "discover" };
  if (match[2] === "edit") return { view: "editor", slug: decodeURIComponent(match[1]) };
  if (match[2] === "preview") return { view: "preview", slug: decodeURIComponent(match[1]) };
  if (match[2] === "proposals") return { view: "proposals", slug: decodeURIComponent(match[1]) };
  return { view: "detail", slug: decodeURIComponent(match[1]) };
}

/**
 * Label an interview time for the person viewing it. The time is shown in the
 * viewer's own timezone with its zone name; when the scheduler used another
 * timezone, their local time is added so both sides read the same moment.
 */
export function formatInterviewTime(value, schedulerTimezone, viewerTimezone) {
  const startsAt = new Date(value);
  if (Number.isNaN(startsAt.getTime())) return "Time not set";
  const format = (timeZone) => {
    try {
      const label = new Intl.DateTimeFormat("en", { dateStyle: "full", timeStyle: "short", timeZone }).format(startsAt);
      const zone = new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "short" }).formatToParts(startsAt).find((part) => part.type === "timeZoneName")?.value;
      return zone ? `${label} ${zone}` : label;
    } catch {
      return null;
    }
  };
  const viewerZone = viewerTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const local = format(viewerZone) || startsAt.toISOString();
  if (!schedulerTimezone || schedulerTimezone === viewerZone) return local;
  const scheduler = format(schedulerTimezone);
  return scheduler ? `${local} (${scheduler} for the scheduler)` : local;
}

export function safeMarketplaceError(error, fallback = "Something went wrong. Please try again.") {
  const message = String(error?.message ?? error ?? "");
  const approvalMessage = profileApprovalErrorMessage(error);
  if (approvalMessage) return approvalMessage;
  if (isAccountRestrictionError(message)) return ACCOUNT_RESTRICTED_MESSAGE;
  if (/save_client_job|schema cache|PGRST202/i.test(message)) return "The secure job publishing service is being updated. Refresh the page and try again.";
  if (/verified active client account/i.test(message)) return "Use a verified, active client account to post a job.";
  if (/company role cannot create jobs/i.test(message)) return "Your company role does not include permission to post jobs.";
  if (/only open to freelancers based in/i.test(message)) return message.length <= 160 && !/[<>]/.test(message) ? `${message.replace(/\.$/, "")}.` : "This job is only open to freelancers in specific countries.";
  if (/only an active proposal can be declined/i.test(message)) return "This proposal has already been decided.";
  if (/rejection reason/i.test(message)) return "Keep the reason under 1000 characters.";
  if (/not enough gosparks/i.test(message)) return "You need more GoSparks to submit this proposal. Your draft is still saved.";
  if (/incomplete/i.test(message)) return "Complete the title, description, skills, budget, and deadline before publishing.";
  if (/duplicate key|unique constraint|23505/i.test(message)) return "You already have an active proposal for this job.";
  if (/not accepting|deadline|closed|filled|cancelled/i.test(message)) return "This job is no longer accepting proposals.";
  if (/shortlist this application/i.test(message)) return "Shortlist the application before you schedule a screening call.";
  if (/interview time|five minutes in the future|future|duration|timezone/i.test(message)) return "Choose a valid interview time in the future and try again.";
  if (/offer|application is no longer eligible/i.test(message)) return "This offer could not be sent. Check the amount and application status, then try again.";
  if (/must accept an offer|offer is no longer awaiting/i.test(message)) return "This offer has changed. Refresh the application to see the latest status.";
  if (/row-level security|not authorized|permission denied|42501/i.test(message)) return "You do not have permission to perform this action.";
  if (/network|fetch/i.test(message)) return "The connection was interrupted. Check your internet connection and try again.";
  return fallback;
}
