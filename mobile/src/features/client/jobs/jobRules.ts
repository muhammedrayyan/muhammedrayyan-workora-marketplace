// Client job rules, ported from public/goworkora/features/jobs/workflow.js and
// the client parts of features/jobs/experience.js. Wording is identical to the
// website (see jobRules.test.ts, which imports the web file).

import { randomUUID } from "expo-crypto";

import { safeMarketplaceError } from "@/api/errors";
import { MARKETPLACE_CATEGORIES, canonicalCategory } from "@/features/client/categories";

export { canonicalCategory };
export const JOB_CATEGORIES = MARKETPLACE_CATEGORIES;
// GoWorkora prices, charges and pays out in US dollars only.
export const JOB_CURRENCIES = ["USD"] as const;

export type JobStatus = "draft" | "published" | "paused" | "closed" | "filled" | "cancelled" | string;
export type ScreeningQuestion = { id: string; label: string; required: boolean };

export function majorToMinor(value: unknown): number | null {
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null;
}

export function minorToMajor(value: number | string | null | undefined): string {
  return value == null ? "" : String(Number(value) / 100);
}

export function jobSlug(title: string, suffix: string = randomUUID().replaceAll("-", "").slice(0, 8)): string {
  const base =
    String(title ?? "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 52) || "job";
  return `${base}-${suffix}`;
}

/** Published (or paused/closed) jobs keep their URL; drafts follow the title. */
export function draftJobSlug(title: string, currentSlug = "", status: string | null = "draft", suffix?: string): string {
  const current = String(currentSlug || "").trim();
  if (current && status && status !== "draft") return current;
  const fresh = suffix === undefined ? jobSlug(title) : jobSlug(title, suffix);
  if (!current) return fresh;
  const base = (slug: string) => String(slug).replace(/-[0-9a-z]{8}$/i, "");
  return base(current) === base(fresh) ? current : fresh;
}

const pad2 = (value: number) => String(value).padStart(2, "0");

/**
 * "YYYY-MM-DDTHH:mm" in the device's own timezone (web: toLocalDateTimeInput).
 * The editor keeps the deadline in this form so it round-trips without
 * shifting by the UTC offset.
 */
export function toLocalDateTimeInput(value: Date | string | number | null | undefined): string {
  if (value == null || value === "") return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** ISO timestamp for a local "YYYY-MM-DDTHH:mm" value, or null (web: fromLocalDateTimeInput). */
export function fromLocalDateTimeInput(value: string | null | undefined): string | null {
  const date = localDateTimeToDate(value);
  return date ? date.toISOString() : null;
}

/** Parses the local form by its parts (never as UTC), so every JS engine agrees. */
export function localDateTimeToDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value));
  if (!match) {
    const fallback = new Date(String(value));
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }
  const [, y, mo, d, h, mi] = match.map(Number) as [number, number, number, number, number, number];
  const date = new Date(y, mo - 1, d, h, mi);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function normalizeScreeningQuestions(questions: unknown): ScreeningQuestion[] {
  const rows = Array.isArray(questions) ? (questions as Record<string, unknown>[]) : [];
  return rows
    .map((question, index) => ({
      id: String(question?.id || `question-${index + 1}`).trim(),
      label: String(question?.label || "").trim(),
      required: Boolean(question?.required),
    }))
    .filter((question) => question.label);
}

export type JobForm = {
  title: string;
  description: string;
  category: string;
  experienceLevel: string;
  engagementType: string;
  budgetMin: string;
  budgetMax: string;
  hourlyMin: string;
  hourlyMax: string;
  currency: string;
  estimatedDuration: string;
  weeklyHours: string;
  locationType: string;
  allowedCountries: string;
  visibility: string;
  /** Local "YYYY-MM-DDTHH:mm" or "". */
  applicationDeadline: string;
  screeningQuestions: ScreeningQuestion[];
};

export type JobRow = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  category: string | null;
  experience_level: string | null;
  engagement_type: string | null;
  budget_min_minor: number | null;
  budget_max_minor: number | null;
  hourly_min_minor: number | null;
  hourly_max_minor: number | null;
  currency: string | null;
  estimated_duration: string | null;
  weekly_hours: number | null;
  location_type: string | null;
  allowed_countries: string[] | null;
  visibility: string | null;
  status: JobStatus;
  application_deadline: string | null;
  screening_questions: unknown;
  published_at?: string | null;
  updated_at?: string | null;
  client_user_id?: string;
  company_id?: string | null;
};

/** Editor state for a job (or an empty new job) — web renderEditor `form`. */
export function jobFormFromRow(job: Partial<JobRow> | null | undefined): JobForm {
  return {
    title: job?.title || "",
    description: job?.description || "",
    category: canonicalCategory(job?.category) || "",
    experienceLevel: job?.experience_level || "intermediate",
    engagementType: job?.engagement_type || "fixed",
    budgetMin: minorToMajor(job?.budget_min_minor),
    budgetMax: minorToMajor(job?.budget_max_minor),
    hourlyMin: minorToMajor(job?.hourly_min_minor),
    hourlyMax: minorToMajor(job?.hourly_max_minor),
    currency: job?.currency || "USD",
    estimatedDuration: job?.estimated_duration || "",
    weeklyHours: job?.weekly_hours == null ? "" : String(job.weekly_hours),
    locationType: job?.location_type || "remote",
    allowedCountries: (job?.allowed_countries || []).join(", "),
    visibility: job?.visibility || "public",
    applicationDeadline: toLocalDateTimeInput(job?.application_deadline),
    screeningQuestions: normalizeScreeningQuestions(job?.screening_questions || []),
  };
}

export type JobErrors = Partial<Record<"title" | "description" | "category" | "currency" | "compensation" | "applicationDeadline" | "screeningQuestions" | "skills", string>>;

export function validateJobDraft(job: JobForm, { forPublish = false, skillIds = [] as string[] } = {}, now = Date.now()): JobErrors {
  const errors: JobErrors = {};
  const titleLength = String(job.title ?? "").trim().length;
  const descriptionLength = String(job.description ?? "").trim().length;
  if (!titleLength) errors.title = "Add a task title.";
  if (!descriptionLength) errors.description = "Add a task description.";
  if (!String(job.category ?? "").trim()) errors.category = "Choose a category.";
  if (!(JOB_CURRENCIES as readonly string[]).includes(String(job.currency ?? ""))) errors.currency = "Choose a supported currency.";

  const hourly = job.engagementType === "hourly";
  const minValue = Number(hourly ? job.hourlyMin : job.budgetMin);
  const maxRaw = hourly ? job.hourlyMax : job.budgetMax;
  const maxValue = maxRaw === "" || maxRaw == null ? minValue : Number(maxRaw);
  if (!Number.isFinite(minValue) || minValue < 0) errors.compensation = "Enter a valid minimum amount.";
  if (!Number.isFinite(maxValue) || maxValue < minValue) errors.compensation = "The maximum must be at least the minimum.";

  if (job.applicationDeadline) {
    const deadline = localDateTimeToDate(job.applicationDeadline);
    if (!deadline) errors.applicationDeadline = "Enter a valid application deadline.";
    else if (forPublish && deadline.getTime() <= now) errors.applicationDeadline = "The deadline must be in the future.";
  }

  const questions = normalizeScreeningQuestions(job.screeningQuestions);
  if (questions.length > 10) errors.screeningQuestions = "Use no more than 10 screening questions.";

  if (forPublish) {
    if (titleLength < 10) errors.title = "Use a clear title with at least 10 characters.";
    if (descriptionLength < 80) errors.description = "Add at least 80 characters so freelancers can scope the work.";
    if (!skillIds.length) errors.skills = "Choose at least one required skill.";
    if (!Number.isFinite(minValue) || minValue <= 0) errors.compensation = "A positive budget or rate is required to publish.";
  }
  return errors;
}

export type JobPayload = {
  title: string;
  slug: string;
  description: string;
  category: string;
  experience_level: string;
  engagement_type: string;
  budget_min_minor: number | null;
  budget_max_minor: number | null;
  hourly_min_minor: number | null;
  hourly_max_minor: number | null;
  currency: string;
  estimated_duration: string | null;
  weekly_hours: number | null;
  location_type: string;
  allowed_countries: string[];
  visibility: string;
  application_deadline: string | null;
  screening_questions: ScreeningQuestion[];
};

/** The save_client_job payload built from the editor (web renderEditor onsubmit). */
export function jobPayloadFromForm(values: JobForm, { publish, job }: { publish: boolean; job?: Pick<JobRow, "slug" | "status"> | null }): JobPayload {
  const hourly = values.engagementType === "hourly";
  return {
    title: values.title.trim(),
    slug: draftJobSlug(values.title, job?.slug, job?.status || "draft"),
    description: values.description.trim(),
    category: values.category,
    experience_level: values.experienceLevel,
    engagement_type: values.engagementType,
    budget_min_minor: hourly ? null : majorToMinor(values.budgetMin) || 0,
    budget_max_minor: hourly ? null : majorToMinor(values.budgetMax || values.budgetMin),
    hourly_min_minor: hourly ? majorToMinor(values.hourlyMin) || 0 : null,
    hourly_max_minor: hourly ? majorToMinor(values.hourlyMax || values.hourlyMin) : null,
    currency: values.currency,
    estimated_duration: values.estimatedDuration || null,
    weekly_hours: values.weeklyHours ? Number(values.weeklyHours) : null,
    location_type: values.locationType,
    allowed_countries: values.allowedCountries
      .split(",")
      .map((item) => item.trim().toUpperCase())
      .filter(Boolean),
    visibility: publish ? "public" : values.visibility,
    application_deadline: fromLocalDateTimeInput(values.applicationDeadline),
    screening_questions: values.screeningQuestions
      .filter((question) => question.label.trim())
      .map((question) => ({ ...question, label: question.label.trim() })),
  };
}

export function clientJobRpcParams({
  jobId = null,
  payload,
  skillIds = [],
  publish = false,
}: {
  jobId?: string | null;
  payload: JobPayload;
  skillIds?: string[];
  publish?: boolean;
}) {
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

/** web: status() — "in_progress" -> "In Progress". */
export function statusLabel(value: unknown): string {
  return String(value || "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** Draft vs live-job wording in the editor (web renderEditor `wording`). */
export function editorWording(job: Pick<JobRow, "status"> | null | undefined) {
  const isDraft = !job || job.status === "draft";
  if (isDraft) return { isDraft, eyebrow: job ? "Edit draft" : "New task", save: "Save draft", saved: "Draft saved.", note: "Drafts remain private." };
  return {
    isDraft,
    eyebrow: "Edit task",
    save: "Save changes",
    saved: "Changes saved.",
    note:
      job.status === "published"
        ? "Changes are visible to freelancers as soon as you save."
        : `This task is ${statusLabel(job.status).toLowerCase()}. Reopen it from My tasks when you are ready.`,
  };
}

export const JOB_STATE_DONE: Record<string, string> = {
  published: "Task published.",
  paused: "Task paused. It no longer appears in Find Work.",
  closed: "Task closed.",
  cancelled: "Task cancelled.",
};

export type JobStateConfirmation = { title: string; message: string; confirmLabel: string; cancelLabel: string; destructive?: boolean };

export const JOB_STATE_CONFIRMATIONS: Record<string, JobStateConfirmation> = {
  paused: {
    title: "Pause this task?",
    message: "The task is hidden from Find Work and stops taking new proposals. Existing proposals and invitations stay, and you can reopen it at any time.",
    confirmLabel: "Pause task",
    cancelLabel: "Keep it open",
  },
  closed: {
    title: "Close this task?",
    message: "The task stops taking proposals and open invitations expire. You can still review proposals you already received.",
    confirmLabel: "Close task",
    cancelLabel: "Keep it open",
    destructive: true,
  },
  cancelled: {
    title: "Cancel this task?",
    message: "The task is cancelled for good and open invitations expire. This cannot be undone.",
    confirmLabel: "Cancel task",
    cancelLabel: "Keep task",
    destructive: true,
  },
};

export type JobAction = "edit" | "proposals" | "duplicate" | "publish" | "pause" | "close" | "reopen" | "cancel";

/** Buttons on a My jobs card (web renderManage). Read-only roles get none. */
export function jobManageActions(status: JobStatus, canManageJobs: boolean): JobAction[] {
  if (!canManageJobs) return [];
  const actions: JobAction[] = ["edit", "proposals", "duplicate"];
  if (status === "draft") actions.push("publish");
  if (status === "published") actions.push("pause", "close");
  if (status === "paused" || status === "closed") actions.push("reopen");
  if (status === "draft" || status === "published" || status === "paused") actions.push("cancel");
  return actions;
}

/** "US$500.00 – US$1,000.00" or ".../hr" (web: compensation). */
export function compensation(job: Pick<JobRow, "engagement_type" | "budget_min_minor" | "budget_max_minor" | "hourly_min_minor" | "hourly_max_minor" | "currency">, money: (value: number | null | undefined, currency: string) => string): string {
  const currency = job.currency || "USD";
  return job.engagement_type === "hourly"
    ? `${money(job.hourly_min_minor, currency)} – ${money(job.hourly_max_minor ?? job.hourly_min_minor, currency)}/hr`
    : `${money(job.budget_min_minor, currency)} – ${money(job.budget_max_minor ?? job.budget_min_minor, currency)}`;
}

// Attachments (web: ATTACHMENT_EXTENSIONS, attachmentProblem, fileSize).
export const ATTACHMENT_EXTENSIONS = ["pdf", "docx", "jpg", "jpeg", "png", "webp"];
export const ATTACHMENT_MAX_BYTES = 10485760;

export function fileSize(bytes: unknown): string {
  const value = Number(bytes) || 0;
  return value >= 1048576 ? `${(value / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(value / 1024))} KB`;
}

export function attachmentProblem(file: { name: string; size: number }): string | null {
  const extension = String(file.name.split(".").pop() || "").toLowerCase();
  if (!ATTACHMENT_EXTENSIONS.includes(extension)) return `${file.name}: use PDF, DOCX, JPG, PNG or WebP.`;
  if (file.size > ATTACHMENT_MAX_BYTES) return `${file.name}: larger than 10 MB.`;
  return null;
}

export const ACTIVE_PROPOSAL_STATUSES = ["submitted", "viewed", "shortlisted", "interview"];
export const PROPOSAL_FILTER_STATUSES = ["submitted", "viewed", "shortlisted", "interview", "accepted", "rejected", "withdrawn"];

/** Which review actions a proposal allows (web renderProposalDetail / renderProposalManager). */
export function proposalReviewActions(proposal: { status: string }, { offerPending = false, hasContract = false, interviewStatus = null as string | null } = {}) {
  const active = ACTIVE_PROPOSAL_STATUSES.includes(proposal.status);
  const interviewPending = interviewStatus === "proposed" || interviewStatus === "confirmed";
  return {
    shortlist: ["submitted", "viewed", "interview"].includes(proposal.status),
    reject: active,
    offer: active && !offerPending && !hasContract,
    interview: ["shortlisted", "interview"].includes(proposal.status) && !offerPending && !interviewPending,
  };
}


// Decline dialog (features/jobs/reject-dialog.js).
export const REJECT_DIALOG = {
  title: "Decline this proposal?",
  body: (freelancerName = "the freelancer") => `${freelancerName} is notified and the proposal closes. This cannot be undone.`,
  label: "Reason for the freelancer (optional)",
  placeholder: "For example: we chose someone with more experience in this area. Thank you for applying.",
  hint: "Shown to the freelancer with the decision. Keep it short and kind.",
  cancel: "Keep reviewing",
  confirm: "Decline proposal",
  maxLength: 1000,
};

export const UNSAVED_JOB = {
  title: "Leave without saving?",
  message: "Your task has unsaved changes. If you leave now they will be lost.",
  confirmLabel: "Leave without saving",
  cancelLabel: "Keep editing",
};

/** Jobs error wording: the shared port of safeMarketplaceError in src/api/errors.ts. */
export const jobsMarketplaceError = safeMarketplaceError;

/** Skills of the job's category first (stable order otherwise), so the first chips shown are the relevant ones. */
export function prioritiseSkillsByCategory<T extends { category: string | null }>(skills: T[], category: string | null | undefined): T[] {
  const wanted = String(category || "").trim().toLowerCase();
  if (!wanted) return skills;
  const matches = skills.filter((skill) => String(skill.category || "").trim().toLowerCase() === wanted);
  return matches.length ? [...matches, ...skills.filter((skill) => !matches.includes(skill))] : skills;
}
