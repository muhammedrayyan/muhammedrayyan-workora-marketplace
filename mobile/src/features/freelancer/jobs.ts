// Pure Find Work / job detail / proposal rules, ported from the website:
//   public/goworkora/shared/categories.js
//   public/goworkora/features/jobs/workflow.js
//   public/goworkora/features/jobs/experience.js (copy + small helpers)
// Keep wording and behaviour identical; jobs.test.ts compares them with the web files.

import { formatMoney } from "@/utils/format";

// ---- Categories (shared/categories.js) -------------------------------------

export const MARKETPLACE_CATEGORIES = Object.freeze([
  "Admin & Support",
  "Data Science",
  "Design & Creative",
  "Development & IT",
  "Finance & Accounting",
  "Healthcare",
  "Sales & Marketing",
  "Writing & Translation",
] as const);
export const JOB_CATEGORIES = MARKETPLACE_CATEGORIES;

export const LEGACY_CATEGORY_MAP: Readonly<Record<string, string>> = Object.freeze({
  "administrative support": "Admin & Support",
  administration: "Admin & Support",
  "customer support": "Admin & Support",
  operations: "Admin & Support",
  "virtual assistance": "Admin & Support",
  "project management": "Admin & Support",
  "data & analytics": "Data Science",
  "data and analytics": "Data Science",
  "ai services": "Data Science",
  "design and creative": "Design & Creative",
  creative: "Design & Creative",
  "software development": "Development & IT",
  engineering: "Development & IT",
  "it support": "Development & IT",
  "quality assurance": "Development & IT",
  "finance & consulting": "Finance & Accounting",
  finance: "Finance & Accounting",
  "healthcare administration": "Healthcare",
  marketing: "Sales & Marketing",
  sales: "Sales & Marketing",
  "sales and marketing": "Sales & Marketing",
  writing: "Writing & Translation",
});

/** Returns the unified category name for any current or legacy value. */
export function canonicalCategory(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const key = text.toLowerCase();
  const exact = MARKETPLACE_CATEGORIES.find((item) => item.toLowerCase() === key);
  return exact || LEGACY_CATEGORY_MAP[key] || text;
}

// ---- Job shapes -------------------------------------------------------------

export type ScreeningQuestion = { id: string; label: string; required: boolean };

export type JobRow = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  category: string | null;
  status?: string | null;
  visibility?: string | null;
  experience_level: string | null;
  engagement_type: string | null;
  location_type: string | null;
  estimated_duration?: string | null;
  weekly_hours?: number | string | null;
  budget_min_minor: number | null;
  budget_max_minor: number | null;
  hourly_min_minor: number | null;
  hourly_max_minor: number | null;
  currency: string;
  published_at: string | null;
  created_at?: string | null;
  application_deadline: string | null;
  application_credit_cost?: number | null;
  allowed_countries?: string[] | null;
  screening_questions?: unknown[] | null;
  client_user_id?: string | null;
  is_demo?: boolean | null;
  /** list_saved_jobs only */
  accepting_proposals?: boolean | null;
  saved_at?: string | null;
  /** attached by the app after loading job_skills */
  skillNames?: string[];
};

export const JOB_PAGE_SIZE = 8;
export const JOB_ENGAGEMENTS = ["fixed", "hourly", "managed"] as const;
export const JOB_EXPERIENCE_LEVELS = ["entry", "intermediate", "expert"] as const;
export const JOB_SORTS = ["newest", "deadline", "budget-high"] as const;
export type JobSort = (typeof JOB_SORTS)[number];

export const ENGAGEMENT_OPTIONS: [string, string][] = [
  ["all", "All types"],
  ["fixed", "Fixed"],
  ["hourly", "Hourly"],
  ["managed", "Managed"],
];
export const EXPERIENCE_OPTIONS: [string, string][] = [
  ["all", "All levels"],
  ["entry", "Entry"],
  ["intermediate", "Intermediate"],
  ["expert", "Expert"],
];
export const SORT_OPTIONS: [JobSort, string][] = [
  ["newest", "Newest"],
  ["deadline", "Deadline"],
  ["budget-high", "Highest budget"],
];

export type JobFilters = {
  query: string;
  category: string;
  engagement: string;
  experience: string;
  sort: JobSort;
  savedOnly: boolean;
};

export const DEFAULT_JOB_FILTERS: JobFilters = { query: "", category: "all", engagement: "all", experience: "all", sort: "newest", savedOnly: false };

export function filterAndSortJobs(jobs: JobRow[] | null | undefined, filters: Partial<JobFilters> & { savedIds?: Set<string> } = {}): JobRow[] {
  const query = String(filters.query ?? "").trim().toLowerCase();
  const filtered = (jobs ?? []).filter((job) => {
    const skillNames = Array.isArray(job.skillNames) ? job.skillNames.join(" ") : "";
    if (query && !`${job.title} ${job.description} ${job.category} ${skillNames}`.toLowerCase().includes(query)) return false;
    if (filters.category && filters.category !== "all" && canonicalCategory(job.category) !== canonicalCategory(filters.category)) return false;
    if (filters.engagement && filters.engagement !== "all" && job.engagement_type !== filters.engagement) return false;
    if (filters.experience && filters.experience !== "all" && job.experience_level !== filters.experience) return false;
    if (filters.savedOnly && !filters.savedIds?.has(job.id)) return false;
    return true;
  });
  return filtered.sort((left, right) => {
    if (filters.sort === "deadline")
      return new Date(left.application_deadline || "9999-12-31").getTime() - new Date(right.application_deadline || "9999-12-31").getTime();
    if (filters.sort === "budget-high") {
      const leftAmount = left.engagement_type === "hourly" ? left.hourly_max_minor : left.budget_max_minor;
      const rightAmount = right.engagement_type === "hourly" ? right.hourly_max_minor : right.budget_max_minor;
      return Number(rightAmount ?? 0) - Number(leftAmount ?? 0);
    }
    return new Date(right.published_at ?? right.created_at ?? 0).getTime() - new Date(left.published_at ?? left.created_at ?? 0).getTime();
  });
}

/** Number of active (non-default) filters, for the "Filters · 2" button. */
export function activeFilterCount(filters: JobFilters): number {
  return [filters.engagement !== "all", filters.experience !== "all", filters.sort !== "newest", filters.savedOnly].filter(Boolean).length;
}

// ---- Availability ----------------------------------------------------------

export const JOB_AVAILABILITY_MESSAGES = Object.freeze({
  filled: { title: "This position has been filled", message: "The client hired someone for this task, so it no longer accepts proposals." },
  closed: { title: "This task is closed", message: "The client closed this task and is not accepting proposals." },
  cancelled: { title: "This task was cancelled", message: "The client cancelled this task. It is no longer open." },
  paused: { title: "This task is paused", message: "The client paused this task. It may reopen later, so check back soon." },
  deadline_passed: { title: "Proposals have closed", message: "The proposal deadline for this task has passed." },
  not_found: { title: "Task not found", message: "This task is private, was removed, or the link is incorrect." },
});
export type AvailabilityReason = keyof typeof JOB_AVAILABILITY_MESSAGES;

export function jobAvailabilityMessage(reason: unknown): { title: string; message: string } {
  return JOB_AVAILABILITY_MESSAGES[reason as AvailabilityReason] || JOB_AVAILABILITY_MESSAGES.not_found;
}

/** Reason a loaded job cannot take proposals right now, or null when open. */
export function jobClosedReason(job: Pick<JobRow, "status" | "application_deadline"> | null | undefined, now = Date.now()): string | null {
  if (!job) return "not_found";
  if (job.status && job.status !== "published") return JOB_AVAILABILITY_MESSAGES[job.status as AvailabilityReason] ? job.status : "closed";
  if (job.application_deadline && new Date(job.application_deadline).getTime() <= now) return "deadline_passed";
  return null;
}

/** True when the job limits applicants by country and the freelancer is outside it. */
export function isCountryRestricted(job: Pick<JobRow, "allowed_countries"> | null | undefined, countryCode: unknown): boolean {
  const allowed = (job?.allowed_countries || []).map((code) => String(code).trim().toUpperCase()).filter(Boolean);
  if (!allowed.length) return false;
  return !allowed.includes(String(countryCode || "").trim().toUpperCase());
}

/** Saved-job card note for listings that stopped accepting proposals (web CLOSED_JOB_LABELS). */
export const CLOSED_JOB_LABELS: Record<string, string> = {
  filled: "Position filled",
  closed: "Closed by the client",
  paused: "Paused by the client",
  cancelled: "Cancelled by the client",
  published: "Proposal deadline passed",
};

export function closedJobNote(job: Pick<JobRow, "status">): string {
  return `${CLOSED_JOB_LABELS[String(job.status)] || "No longer accepting proposals"}. It stays here for your records until you remove it.`;
}

// ---- Screening questions and proposal validation ---------------------------

export function normalizeScreeningQuestions(questions: unknown): ScreeningQuestion[] {
  return ((questions as Record<string, unknown>[] | null | undefined) ?? [])
    .map((question, index) => ({
      id: String(question?.id || `question-${index + 1}`).trim(),
      label: String(question?.label || "").trim(),
      required: Boolean(question?.required),
    }))
    .filter((question) => question.label);
}

export type ProposalInput = {
  coverLetter?: string;
  rate?: string | number;
  budget?: string | number;
  answers?: Record<string, string>;
};

export function validateProposalDraft(
  proposal: ProposalInput,
  job: Pick<JobRow, "engagement_type" | "screening_questions">,
  { forSubmit = false }: { forSubmit?: boolean } = {},
): Record<string, string> {
  const errors: Record<string, string> = {};
  const coverLength = String(proposal.coverLetter ?? "").trim().length;
  const engagement = job.engagement_type;
  const price = Number(engagement === "hourly" ? proposal.rate : proposal.budget);
  if (forSubmit && coverLength < 40) errors.coverLetter = "Write at least 40 characters about your fit for this task.";
  if (forSubmit && (!Number.isFinite(price) || price <= 0)) errors.price = engagement === "hourly" ? "Enter a positive hourly rate." : "Enter a positive project price.";
  for (const question of normalizeScreeningQuestions(job.screening_questions)) {
    if (forSubmit && question.required && !String(proposal.answers?.[question.id] ?? "").trim()) {
      errors[`answer:${question.id}`] = "This answer is required.";
    }
  }
  return errors;
}

export function majorToMinor(value: unknown): number | null {
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null;
}

export function minorToMajor(value: number | string | null | undefined): string {
  return value == null ? "" : String(Number(value) / 100);
}

const JOB_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** /app/jobs/:key links carry either the slug or the id (web jobKeyColumn). */
export function jobKeyColumn(value: unknown): "id" | "slug" {
  return JOB_ID_PATTERN.test(String(value || "")) ? "id" : "slug";
}

// ---- Display helpers (experience.js) ---------------------------------------

/** web `status()`: "pending_funding" -> "Pending Funding". */
export function statusText(value: unknown): string {
  return String(value || "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** web `compensation(job)`: "$500.00 – $1,000.00" or "$40.00 – $60.00/hr". */
export function compensation(job: Pick<JobRow, "engagement_type" | "hourly_min_minor" | "hourly_max_minor" | "budget_min_minor" | "budget_max_minor" | "currency">): string {
  return job.engagement_type === "hourly"
    ? `${formatMoney(job.hourly_min_minor, job.currency)} – ${formatMoney(job.hourly_max_minor ?? job.hourly_min_minor, job.currency)}/hr`
    : `${formatMoney(job.budget_min_minor, job.currency)} – ${formatMoney(job.budget_max_minor ?? job.budget_min_minor, job.currency)}`;
}

/** Proposal cost: invited proposals are free, otherwise the job's cost (default 4). */
export function applicationCost(job: Pick<JobRow, "application_credit_cost">, invited: boolean): number {
  return invited ? 0 : Number(job.application_credit_cost ?? 4);
}

export function proposalCostNote(cost: number, balance: number | null): string {
  if (cost === 0) return "This client invitation can be answered without using Sparks.";
  if (balance === null) return "Your protected wallet balance will be checked when you submit.";
  return `${balance} Sparks available.`;
}

/** Copy for the confirmation shown after validation, before Sparks are spent. */
export function submitConfirmation(cost: number): { title: string; message: string; confirmLabel: string; cancelLabel: string } {
  if (cost > 0)
    return {
      title: `Submit for ${cost} Sparks?`,
      message: `Your proposal goes to the client and ${cost} Sparks are deducted from your balance. Sparks are not refunded if the client declines.`,
      confirmLabel: "Submit proposal",
      cancelLabel: "Keep editing",
    };
  return {
    title: "Submit this proposal?",
    message: "Your proposal goes to the client. This invitation does not use Sparks.",
    confirmLabel: "Submit proposal",
    cancelLabel: "Keep editing",
  };
}

export const WITHDRAW_CONFIRMATION = {
  title: "Withdraw this proposal?",
  message: "The client will no longer see your proposal. Sparks spent on it are not refunded.",
  confirmLabel: "Withdraw proposal",
  cancelLabel: "Keep proposal",
  destructive: true,
} as const;

export type ReviewNotice = { title: string; body: string; showProfileLink: boolean };

/** Proposal approval notice on a job page (web approvalNotice). Null when approved. */
export function proposalApprovalNotice(state: { status: string; locked: boolean }): ReviewNotice | null {
  if (!state.locked) return null;
  const rejected = state.status === "rejected";
  const needsWork = state.status === "changes_requested" || state.status === "draft";
  return {
    title: rejected ? "Your profile was not approved" : "Your profile needs approval before you can submit proposals",
    body: rejected
      ? "Contact support if you think this is a mistake."
      : needsWork
        ? "Finish your profile and submit it for review. You can save this proposal as a draft meanwhile."
        : "Profiles are usually reviewed within 2 working days. You can save this proposal as a draft meanwhile.",
    showProfileLink: needsWork,
  };
}

export function countryNotice(allowedCountries: string): { title: string; body: string } {
  return {
    title: `Only open to freelancers in ${allowedCountries}.`,
    body: "The client limited this task by country, so you can’t save or submit a proposal for it.",
  };
}

// ---- Proposals -------------------------------------------------------------

export const ACTIVE_PROPOSAL_STATUSES = ["submitted", "viewed", "shortlisted", "interview"] as const;
/** Statuses the job page treats as "your current proposal" (web renderDetail). */
export const CURRENT_PROPOSAL_STATUSES = ["draft", "submitted", "viewed", "shortlisted", "interview", "accepted"] as const;

export function isActiveProposal(status: unknown): boolean {
  return (ACTIVE_PROPOSAL_STATUSES as readonly string[]).includes(String(status));
}

export type ProposalTab = "drafts" | "submitted" | "shortlisted" | "declined" | "hired";

export const PROPOSAL_TABS: { value: ProposalTab; label: string }[] = [
  { value: "drafts", label: "Drafts" },
  { value: "submitted", label: "Submitted" },
  { value: "shortlisted", label: "Shortlisted" },
  { value: "declined", label: "Declined" },
  { value: "hired", label: "Hired" },
];

/** Which tab a proposal status belongs to. Withdrawn proposals sit with declined ones. */
export function proposalTab(status: unknown): ProposalTab {
  switch (String(status)) {
    case "draft":
      return "drafts";
    case "shortlisted":
      return "shortlisted";
    case "accepted":
      return "hired";
    case "rejected":
    case "withdrawn":
      return "declined";
    default:
      return "submitted"; // submitted, viewed, interview
  }
}

export function proposalAmountLabel(
  proposal: { proposed_rate_minor?: number | null; proposed_budget_minor?: number | null; currency?: string | null },
  engagement: string | null | undefined,
): string {
  const amount = engagement === "hourly" ? proposal.proposed_rate_minor : proposal.proposed_budget_minor;
  return `${formatMoney(amount, proposal.currency || "USD")}${engagement === "hourly" ? "/hr" : ""}`;
}

/** "Note from the client" is only shown for declined proposals with a reason (web rejectionReasonMarkup). */
export function rejectionNote(proposal: { status?: string | null; rejection_reason?: string | null } | null | undefined): string | null {
  if (proposal?.status !== "rejected") return null;
  const reason = String(proposal.rejection_reason || "").trim();
  return reason ? String(proposal.rejection_reason) : null;
}

export function offerHeading(status: unknown): string {
  if (status === "pending") return "Offer awaiting response";
  if (status === "accepted") return "Offer accepted";
  if (status === "declined") return "Offer declined";
  if (status === "withdrawn") return "Offer withdrawn";
  return "Previous offer";
}

export const OFFER_ACCEPT_CONFIRMATION = {
  title: "Accept this offer?",
  message: "Accepting creates the contract on these terms. The client funds milestones before work starts.",
  confirmLabel: "Accept offer",
  cancelLabel: "Not yet",
} as const;

export const OFFER_DECLINE_CONFIRMATION = {
  title: "Decline this offer?",
  message: "The client will be told you declined. This cannot be undone.",
  confirmLabel: "Decline offer",
  cancelLabel: "Keep offer",
  destructive: true,
} as const;

// ---- Invitations (features/talent/experience.js) ---------------------------

export type InvitationRow = {
  invitation_id: string;
  job_id: string;
  message: string | null;
  status: string;
  expires_at: string | null;
  created_at: string | null;
  job_title: string | null;
  job_slug: string | null;
  job_status: string | null;
  job_visibility: string | null;
};

const JOB_STATUS_NOTES: Record<string, string> = {
  filled: "This position has been filled.",
  closed: "The client closed this task.",
  cancelled: "The client cancelled this task.",
  paused: "The client paused this task. You can respond if it reopens.",
};

export function invitationNote(item: Pick<InvitationRow, "status" | "job_status">): string {
  if (item.status === "accepted")
    return item.job_status && item.job_status !== "published"
      ? `You responded to this invitation. ${JOB_STATUS_NOTES[item.job_status] || ""}`.trim()
      : "You responded to this invitation. Open the task to see your proposal.";
  if (item.job_status && item.job_status !== "published" && ["pending", "viewed", "expired"].includes(item.status))
    return JOB_STATUS_NOTES[item.job_status] || "This task is no longer open.";
  return "";
}

/** The freelancer can still accept or decline (web renderInvitations `active`). */
export function invitationIsActive(item: Pick<InvitationRow, "status" | "job_status" | "expires_at">, now = Date.now()): boolean {
  const jobOpen = !item.job_status || item.job_status === "published";
  return jobOpen && ["pending", "viewed"].includes(item.status) && (!item.expires_at || new Date(item.expires_at).getTime() > now);
}
