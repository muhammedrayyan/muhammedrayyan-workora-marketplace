import { ACCOUNT_RESTRICTED_MESSAGE, isAccountRestrictionError } from '../../shared/account-restriction.js';
import { profileApprovalErrorMessage } from '../../shared/profile-review.js?v=fl-pages-20261129';
import { MARKETPLACE_CATEGORIES, canonicalCategory } from '../../shared/categories.js';
import { taskWording } from '../../shared/server-text.js?v=fl-pages-20261129';
export { canonicalCategory };
// Job categories are the unified marketplace list (the skill categories).
export const JOB_CATEGORIES = MARKETPLACE_CATEGORIES;

// GoWorkora prices, charges and pays out in US dollars only.
export const JOB_CURRENCIES = ["USD"];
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
    .slice(0, 52)
    .replace(/-+$/, "") || "job";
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
  filled: { title: "This position has been filled", message: "The client hired someone for this task, so it no longer accepts proposals." },
  closed: { title: "This task is closed", message: "The client closed this task and is not accepting proposals." },
  cancelled: { title: "This task was cancelled", message: "The client cancelled this task. It is no longer open." },
  paused: { title: "This task is paused", message: "The client paused this task. It may reopen later, so check back soon." },
  deadline_passed: { title: "Proposals have closed", message: "The proposal deadline for this task has passed." },
  not_found: { title: "Task not found", message: "This task is private, was removed, or the link is incorrect." },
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
  if (!titleLength) errors.title = "Add a task title.";
  if (!descriptionLength) errors.description = "Add a task description.";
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
  if (forSubmit && coverLength < 40) errors.coverLetter = "Write at least 40 characters about your fit for this task.";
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
  if (/save_client_job|schema cache|PGRST202/i.test(message)) return "The secure task publishing service is being updated. Refresh the page and try again.";
  if (/verified active client account/i.test(message)) return "Use a verified, active client account to post a task.";
  if (/company role cannot create jobs/i.test(message)) return "Your company role does not include permission to post tasks.";
  if (/only open to freelancers based in/i.test(message)) return message.length <= 160 && !/[<>]/.test(message) ? `${taskWording(message).replace(/\.$/, "")}.` : "This task is only open to freelancers in specific countries.";
  if (/only an active proposal can be declined/i.test(message)) return "This proposal has already been decided.";
  if (/rejection reason/i.test(message)) return "Keep the reason under 1000 characters.";
  if (/not enough gosparks/i.test(message)) return "You need more Sparks to submit this proposal. Your draft is still saved.";
  if (/incomplete/i.test(message)) return "Complete the title, description, skills, budget, and deadline before publishing.";
  if (/duplicate key|unique constraint|23505/i.test(message)) return "You already have an active proposal for this task.";
  if (/not accepting|deadline|closed|filled|cancelled/i.test(message)) return "This task is no longer accepting proposals.";
  if (/shortlist this application/i.test(message)) return "Shortlist the application before you schedule a screening call.";
  if (/interview time|five minutes in the future|future|duration|timezone/i.test(message)) return "Choose a valid interview time in the future and try again.";
  // Written agreement messages come from the database in plain words; pass them through.
  if (/unknown merge fields|read the agreement|agreement changed since|choose one of your active templates|choose the template this agreement|agreement text is|tick .i have read and agree|fix the unknown merge fields/i.test(message)) return message.length <= 400 ? taskWording(message) : `${taskWording(message).slice(0, 397)}…`;
  if (/offer|application is no longer eligible/i.test(message)) return "This offer could not be sent. Check the amount and application status, then try again.";
  if (/must accept an offer|offer is no longer awaiting/i.test(message)) return "This offer has changed. Refresh the application to see the latest status.";
  if (/row-level security|not authorized|permission denied|42501/i.test(message)) return "You do not have permission to perform this action.";
  if (/network|fetch/i.test(message)) return "The connection was interrupted. Check your internet connection and try again.";
  return fallback;
}

/** "$3,000.00" when both ends match, otherwise "$2,000.00 – $3,000.00" (with "/hr" for hourly). */
export function formatMoneyRange(min, max, currency = "USD", suffix = "") {
  const high = max ?? min;
  if (min == null && high == null) return "Not specified";
  if (min == null || Number(min) === Number(high)) return `${formatMoney(high, currency)}${suffix}`;
  return `${formatMoney(min, currency)} – ${formatMoney(high, currency)}${suffix}`;
}

// Proposal statuses grouped the way a client acts on them.
const NEW_PROPOSAL = new Set(["submitted", "viewed"]);
const SHORTLIST_PROPOSAL = new Set(["shortlisted", "interview"]);

/** Per-task proposal counts: { total, fresh (not yet decided), shortlisted, hired }. Archived ones are left out. */
export function clientTaskProposalCounts(proposals = []) {
  const counts = { total: 0, fresh: 0, shortlisted: 0, hired: 0 };
  for (const proposal of proposals || []) {
    if (NEW_PROPOSAL.has(proposal.status)) counts.fresh += 1;
    else if (SHORTLIST_PROPOSAL.has(proposal.status)) counts.shortlisted += 1;
    else if (proposal.status === "accepted") counts.hired += 1;
    else continue;
    counts.total += 1;
  }
  return counts;
}

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * The one thing a client should do next on a task, in plain words.
 * action.kind: 'link' (hash in action.href) or 'state' (change_job_status to action.state).
 */
export function clientTaskNextStep(job = {}, counts = {}) {
  const slug = encodeURIComponent(job.slug || job.id || "");
  const fresh = Number(counts.fresh || 0), shortlisted = Number(counts.shortlisted || 0), total = Number(counts.total || 0);
  const proposals = { kind: "link", href: `#jobs/${slug}/proposals` };
  switch (job.status) {
    case "draft":
      return { tone: "todo", title: "Draft: only you can see it", message: "Finish the brief and publish it so freelancers can send proposals.", action: { kind: "link", href: `#jobs/${slug}/edit`, label: "Finish and publish" } };
    case "published":
      if (fresh) return { tone: "todo", title: `${plural(fresh, "new proposal")} to review`, message: fresh === 1 ? "Read it, then shortlist or decline. Message the freelancer if you have questions." : "Read them, shortlist the best and message anyone you want to know more about.", action: { ...proposals, label: fresh === 1 ? "Review proposal" : "Review proposals" } };
      if (shortlisted) return { tone: "todo", title: `${shortlisted} on your shortlist`, message: "Compare your shortlist, then send an offer to the person you want to hire.", action: { ...proposals, label: "Compare and decide" } };
      if (total) return { tone: "wait", title: "Proposals reviewed", message: "You've seen every proposal. Send an offer, or invite more freelancers.", action: { ...proposals, label: "Open proposals" } };
      return { tone: "wait", title: "Live: waiting for proposals", message: "Freelancers can find and apply to this task now. Invite people whose profile fits to hear back sooner.", action: { kind: "link", href: "#talent", label: "Invite freelancers" } };
    case "paused":
      return { tone: "wait", title: "Paused: hidden from Find Work", message: "No new proposals arrive while it's paused. Reopen it when you're ready.", action: { kind: "state", state: "published", label: "Reopen task" } };
    case "closed":
      return { tone: "done", title: "Closed to new proposals", message: total ? "You can still review and hire from the proposals you received." : "Duplicate it if you want to post it again.", action: total ? { ...proposals, label: "Open proposals" } : null };
    case "filled":
      return { tone: "done", title: "Hired", message: "Track the work, fund milestones and release payments from the contract.", action: { kind: "link", href: "#contracts", label: "Open contracts" } };
    case "cancelled":
      return { tone: "done", title: "Cancelled", message: "Duplicate it if you want to post a similar task.", action: null };
    default:
      return { tone: "wait", title: String(job.status || "Unknown status"), message: "", action: null };
  }
}

/** Task status filters on My tasks (also read from ?status= links on the dashboard). */
export const CLIENT_TASK_FILTERS = Object.freeze([
  ["all", "All", null],
  ["draft", "Drafts", ["draft"]],
  ["published", "Open", ["published", "paused"]],
  ["filled", "Hired", ["filled"]],
  ["closed", "Closed", ["closed", "cancelled"]],
]);

export function clientTaskFilter(value) {
  return CLIENT_TASK_FILTERS.some(([key]) => key === value) ? value : "all";
}

export function jobsForClientFilter(jobs = [], filter = "all") {
  const statuses = CLIENT_TASK_FILTERS.find(([key]) => key === filter)?.[2];
  return statuses ? jobs.filter((job) => statuses.includes(job.status)) : [...jobs];
}

// "Done means" checklist: stored at the end of the task description in the same
// format Hire with AI uses ("Done means:" then one "- item" per line), so freelancers
// see it on the task post without any schema change.
const DONE_HEADING = /(^|\n)[ \t]*Done means:?[ \t]*\n/i;
const BULLET = /^\s*(?:[-*•]|\d+[.)])\s*/;

export function splitDoneMeans(description = "") {
  const text = String(description ?? "");
  const match = text.match(DONE_HEADING);
  if (!match) return { body: text, items: [] };
  const start = match.index + match[1].length;
  const after = text.slice(match.index + match[0].length).split("\n");
  const items = [];
  let index = 0;
  for (; index < after.length; index += 1) {
    const line = after[index];
    if (!line.trim()) break;
    items.push(line.replace(BULLET, "").trim());
  }
  const rest = after.slice(index).join("\n").trim();
  const before = text.slice(0, start).trimEnd();
  return { body: [before, rest].filter(Boolean).join("\n\n"), items: items.filter(Boolean) };
}

export function joinDoneMeans(body = "", items = []) {
  const base = String(body ?? "").trim();
  const done = (items || []).map((item) => String(item ?? "").replace(BULLET, "").trim()).filter(Boolean);
  if (!done.length) return base;
  return `${base}\n\nDone means:\n${done.map((item) => `- ${item}`).join("\n")}`;
}

/** Hiring steps for a proposal, as the client sees them. Returns the steps and the index of the current one. */
export const HIRING_STEPS = Object.freeze(["Review", "Shortlist", "Talk", "Offer", "Fund and start"]);

export function clientHiringStage({ proposal = {}, offer = null, contract = null, interview = null } = {}) {
  const statusValue = proposal.status;
  if (contract || statusValue === "accepted") return { current: 4, next: contract?.status === "pending_funding" ? "The offer was accepted. Fund the first milestone so work can start." : "You hired this freelancer. Manage the work from the contract." };
  if (offer?.status === "pending") return { current: 3, next: "Your offer is with the freelancer. You'll be notified when they accept or decline." };
  if (["rejected", "withdrawn", "declined", "expired"].includes(statusValue)) return { current: -1, next: statusValue === "withdrawn" ? "The freelancer withdrew this proposal." : "This proposal is closed." };
  if (statusValue === "interview" || ["proposed", "confirmed"].includes(interview?.status)) return { current: 2, next: "After your call, send an offer if they're the right fit." };
  if (statusValue === "shortlisted") return { current: 1, next: "Message them or book a short call, then send an offer when you're ready." };
  return { current: 0, next: "Read the proposal and screening answers. Shortlist them if they look right." };
}

/** How a bid compares with the task budget, in plain words ("" when the task has no budget). */
export function bidAgainstBudget(amountMinor, job = {}) {
  const hourly = job.engagement_type === "hourly";
  const min = Number(hourly ? job.hourly_min_minor : job.budget_min_minor);
  const max = Number((hourly ? job.hourly_max_minor : job.budget_max_minor) ?? min);
  const bid = Number(amountMinor);
  if (!Number.isFinite(bid) || bid <= 0 || !Number.isFinite(max) || max <= 0) return "";
  if (bid > max) return `${Math.round(((bid - max) / max) * 100)}% over budget`;
  if (Number.isFinite(min) && min > 0 && bid < min) return "Below budget";
  return "Within budget";
}
