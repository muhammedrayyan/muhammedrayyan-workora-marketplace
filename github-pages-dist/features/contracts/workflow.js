import { ACCOUNT_RESTRICTED_MESSAGE, isAccountRestrictionError } from '../../shared/account-restriction.js';
import { profileApprovalErrorMessage } from '../../shared/profile-review.js?v=fl-pages-20261129';
import { taskWording } from '../../shared/server-text.js?v=fl-pages-20261129';
export const DELIVERABLE_MAX_BYTES = 25 * 1024 * 1024;
export const DELIVERABLE_MIME_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/zip",
  "text/plain",
  "text/markdown",
  "text/csv",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

// Some systems report no type for Markdown or CSV files; name them from the extension.
const TYPE_BY_EXTENSION = { md: "text/markdown", markdown: "text/markdown", csv: "text/csv", txt: "text/plain" };
export function deliverableType(file) {
  if (file?.type) return file.type === "text/x-markdown" ? "text/markdown" : file.type;
  return TYPE_BY_EXTENSION[String(file?.name || "").split(".").pop()?.toLowerCase()] || "";
}

export function parseContractsRoute(hash) {
  const route = String(hash || "#contracts").replace(/^#/, "").split("?")[0].replace(/\/+$/, "");
  if (route === "contracts") return { view: "list" };
  const match = route.match(/^contracts\/([0-9a-f-]{36})$/i);
  return match ? { view: "detail", contractId: match[1].toLowerCase() } : { view: "list" };
}

export function statusLabel(value) {
  return String(value || "").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function formatContractMoney(value, currency = "USD") {
  if (value == null) return "Not specified";
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(Number(value) / 100);
}

export function majorToMinor(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null;
}

export function validateMilestoneDraft(value) {
  const errors = {};
  const title = String(value.title || "").trim();
  const amount = Number(value.amount);
  if (!title) errors.title = "Add a milestone title.";
  else if (title.length > 180) errors.title = "Keep the milestone title under 180 characters.";
  if (!Number.isFinite(amount) || amount <= 0) errors.amount = "Enter a positive milestone amount.";
  if (value.dueAt) {
    const due = new Date(value.dueAt);
    if (Number.isNaN(due.getTime())) errors.dueAt = "Enter a valid due date.";
    else if (due.getTime() <= Date.now()) errors.dueAt = "The due date must be in the future.";
  }
  return errors;
}

const UNCOUNTED_MILESTONE_STATUSES = new Set(["cancelled", "refunded"]);

/**
 * Running total of milestones against the contract value. `editingId` and
 * `amountMinor` describe the milestone being typed (null id = a new one).
 * Hourly contracts have no fixed value, so they never go "over".
 */
export function milestoneBudget(contract, milestones = [], { editingId = null, amountMinor = 0 } = {}) {
  const rows = Array.isArray(milestones) ? milestones : [];
  const others = rows
    .filter((milestone) => !UNCOUNTED_MILESTONE_STATUSES.has(milestone.status) && milestone.id !== editingId)
    .reduce((sum, milestone) => sum + Number(milestone.amount_minor || 0), 0);
  const current = editingId ? Number(rows.find((milestone) => milestone.id === editingId)?.amount_minor || 0) : 0;
  const typed = Number.isFinite(Number(amountMinor)) && Number(amountMinor) > 0 ? Number(amountMinor) : 0;
  const plannedMinor = others + (typed || current);
  const capped = contract?.contract_type !== "hourly" && Number(contract?.total_value_minor) > 0;
  const valueMinor = capped ? Number(contract.total_value_minor) : null;
  return {
    plannedMinor,
    valueMinor,
    remainingMinor: capped ? valueMinor - plannedMinor : null,
    // Lowering an existing amount is always allowed, so an already-over plan can be fixed.
    over: capped && plannedMinor > valueMinor && typed > current,
  };
}

export function validateSubmission({ message, file }) {
  const errors = {};
  if (!String(message || "").trim() && !file) errors.submission = "Add a submission message or choose a deliverable file.";
  if (String(message || "").length > 10000) errors.message = "Keep the submission message under 10,000 characters.";
  if (file && !DELIVERABLE_MIME_TYPES.has(deliverableType(file))) errors.file = "This file type is not supported.";
  if (file && file.size > DELIVERABLE_MAX_BYTES) errors.file = "Deliverable files must be 25 MB or smaller.";
  if (file && file.size <= 0) errors.file = "The selected file is empty.";
  return errors;
}

export function contractActions(contract, role) {
  const actions = [];
  if (role === "client" && contract.status === "pending_funding") actions.push("cancel");
  if (["active", "paused"].includes(contract.status)) {
    actions.push(contract.status === "active" ? "pause" : "resume", "dispute");
    if (role === "client") actions.push("complete", "cancel");
  }
  if (role === "client" && ["pending_funding", "active", "paused"].includes(contract.status)) actions.push("deadline");
  actions.push("message");
  return [...new Set(actions)];
}

const COMPLETED_MILESTONE_STATUSES = new Set(["approved", "released", "refunded", "cancelled"]);

export function contractProgress(milestones = []) {
  const rows = Array.isArray(milestones) ? milestones : [];
  const completedCount = rows.filter((milestone) => ["approved", "released"].includes(milestone.status)).length;
  const inProgressCount = rows.filter((milestone) => ["in_progress", "submitted", "revision_requested"].includes(milestone.status)).length;
  return {
    totalCount: rows.length,
    completedCount,
    inProgressCount,
    percent: rows.length ? Math.round(completedCount / rows.length * 100) : 0,
  };
}

export function canCompleteContract(contract, role, milestones = []) {
  const rows = Array.isArray(milestones) ? milestones : [];
  return role === "client"
    && ["active", "paused"].includes(contract?.status)
    && rows.every((milestone) => COMPLETED_MILESTONE_STATUSES.has(milestone.status));
}

export function milestoneActions(milestone, role, contract) {
  if (["completed", "cancelled", "disputed"].includes(contract.status)) return [];
  const actions = [];
  if (role === "client") {
    if (milestone.status === "draft") actions.push("edit", "request_funding", "cancel");
    if (milestone.status === "awaiting_funding" && milestone.funding_source === "unfunded") actions.push("fund_stripe_test", "cancel");
    if (milestone.status === "submitted") actions.push("request_revision", "approve");
    if (milestone.status === "approved" && milestone.funding_source === "verified") actions.push("release_stripe_test");
  }
  if (role === "freelancer") {
    if (milestone.status === "funded" && contract.status === "active") actions.push("start");
    // A submission can be replaced until the client reviews it.
    if (["in_progress", "revision_requested", "submitted"].includes(milestone.status) && contract.status === "active") actions.push("submit");
  }
  return actions;
}

export function safeContractError(error, fallback = "The contract action could not be completed. Please try again.") {
  const message = String(error?.message ?? error ?? "");
  const approvalMessage = profileApprovalErrorMessage(error);
  if (approvalMessage) return approvalMessage;
  if (isAccountRestrictionError(message)) return ACCOUNT_RESTRICTED_MESSAGE;
  if (/not authorized|permission denied|row-level security|42501/i.test(message)) return "You do not have permission to perform this contract action.";
  if (/must agree to the definition of done/i.test(message)) return "The freelancer must agree to the definition of done before this milestone can be funded.";
  if (/definition of done is locked/i.test(message)) return "The definition of done is locked once a milestone leaves draft.";
  if (/no definition of done to agree/i.test(message)) return "There is no definition of done to agree to yet.";
  if (/at most ten done-means/i.test(message)) return "A definition of done can have up to ten items.";
  if (/on hold|dispute is open|open dispute/i.test(message)) return "This contract is on hold while a dispute is open. Milestone actions resume once GoWorkora resolves the dispute.";
  if (/already|duplicate|unique/i.test(message)) return "This action was already completed. Refresh the workspace to see the current state.";
  if (/fund|payment integration/i.test(message)) return "This action requires verified funding. GoWorkora will not represent test activity as real payment.";
  if (/invalid .*transition|not ready|no longer|cannot accept|cannot edit/i.test(message)) return "That action is not allowed in the milestone’s current state.";
  if (/more than the contract value/i.test(message)) return taskWording(message.replace(/^.*?(Milestones would total)/, "$1"));
  if (/future|deadline|due date/i.test(message)) return "Choose a future date.";
  if (/file|deliverable|unsupported/i.test(message)) return "Check the deliverable file and try again.";
  if (/network|fetch/i.test(message)) return "The connection was interrupted. Check your internet connection and try again.";
  return fallback;
}

// ---- Work board -----------------------------------------------------------
// Tasks under each milestone show both sides what is done and what is left.

export const TASK_STATUS_LABELS = { todo: "To do", in_progress: "In progress", done: "Done" };
const CLOSED_MILESTONES = new Set(["cancelled", "refunded"]);
const APPROVED_MILESTONES = new Set(["approved", "released"]);
const ESCROW_MILESTONES = new Set(["funded", "in_progress", "submitted", "revision_requested", "approved", "disputed"]);
const DAY_MS = 24 * 60 * 60 * 1000;

function taskHours(task) {
  const hours = Number(task?.estimate_hours);
  return Number.isFinite(hours) && hours > 0 ? hours : 0;
}

/** Share of a milestone's tasks that are done: by estimated hours when every task has one, otherwise by count. */
export function taskProgress(tasks = []) {
  const rows = Array.isArray(tasks) ? tasks : [];
  const done = rows.filter((task) => task.status === "done");
  const byHours = rows.length > 0 && rows.every((task) => taskHours(task) > 0);
  const total = byHours ? rows.reduce((sum, task) => sum + taskHours(task), 0) : rows.length;
  const complete = byHours ? done.reduce((sum, task) => sum + taskHours(task), 0) : done.length;
  return {
    total: rows.length,
    done: done.length,
    inProgress: rows.filter((task) => task.status === "in_progress").length,
    percent: total ? Math.round(complete / total * 100) : 0,
    estimateHours: rows.reduce((sum, task) => sum + taskHours(task), 0),
    remainingHours: rows.filter((task) => task.status !== "done").reduce((sum, task) => sum + taskHours(task), 0),
  };
}

function milestonePercent(milestone, progress) {
  if (APPROVED_MILESTONES.has(milestone.status)) return 100;
  if (progress.total) return progress.percent;
  // A milestone without tasks only shows movement once work is delivered.
  return milestone.status === "submitted" ? 90 : milestone.status === "in_progress" || milestone.status === "revision_requested" ? 25 : 0;
}

function milestoneHealth(milestone, percent, now) {
  if (APPROVED_MILESTONES.has(milestone.status)) return "complete";
  if (milestone.status === "submitted") return "awaiting_review";
  const due = milestone.due_at ? new Date(milestone.due_at).getTime() : null;
  if (due !== null && due < now) return "overdue";
  if (due !== null && due - now <= 3 * DAY_MS && percent < 70) return "at_risk";
  if (percent === 0 && !["in_progress", "revision_requested"].includes(milestone.status)) return "not_started";
  return "on_track";
}

const HEALTH_RANK = { overdue: 5, at_risk: 4, on_track: 3, awaiting_review: 2, not_started: 1, complete: 0 };
export const BOARD_HEALTH_LABELS = {
  overdue: "Overdue", at_risk: "At risk", on_track: "On track", awaiting_review: "Awaiting your review",
  not_started: "Not started", complete: "Complete",
};

/** Everything the work board shows, from the contract's milestones, tasks and logged time. */
export function workBoard({ milestones = [], tasks = [], loggedMinutes = 0, now = Date.now() } = {}) {
  const open = (Array.isArray(milestones) ? milestones : []).filter((milestone) => !CLOSED_MILESTONES.has(milestone.status));
  const taskRows = Array.isArray(tasks) ? tasks : [];
  const rows = open.map((milestone) => {
    const own = taskRows.filter((task) => task.milestone_id === milestone.id)
      .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
    const progress = taskProgress(own);
    const percent = milestonePercent(milestone, progress);
    return { milestone, tasks: own, progress, percent, health: milestoneHealth(milestone, percent, now) };
  });
  const weight = rows.reduce((sum, row) => sum + Math.max(Number(row.milestone.amount_minor) || 0, 0), 0);
  const percent = rows.length
    ? Math.round(weight
      ? rows.reduce((sum, row) => sum + row.percent * Math.max(Number(row.milestone.amount_minor) || 0, 0), 0) / weight
      : rows.reduce((sum, row) => sum + row.percent, 0) / rows.length)
    : 0;
  // Once a milestone is approved its work is accepted, so tasks left open on it count as done
  // (otherwise a fully paid contract shows "0 of 2 done · 10 h left" next to 100%).
  const all = rows.flatMap((row) => (APPROVED_MILESTONES.has(row.milestone.status)
    ? row.tasks.map((task) => ({ ...task, status: "done" }))
    : row.tasks));
  const totals = taskProgress(all);
  const unfinished = rows.filter((row) => row.health !== "complete");
  const nextDue = unfinished.filter((row) => row.milestone.due_at)
    .sort((a, b) => new Date(a.milestone.due_at) - new Date(b.milestone.due_at))[0]?.milestone || null;
  const health = rows.length
    ? rows.reduce((worst, row) => (HEALTH_RANK[row.health] > HEALTH_RANK[worst] ? row.health : worst), "complete")
    : "not_started";
  const sum = (statuses) => open.filter((milestone) => statuses(milestone))
    .reduce((total, milestone) => total + (Number(milestone.amount_minor) || 0), 0);
  return {
    milestones: rows,
    percent,
    // Finished work counts: one approved milestone and one not yet begun is on track, not "Not started".
    health: rows.length && rows.every((row) => row.health === "complete") ? "complete"
      : health === "not_started" && rows.some((row) => row.percent > 0) ? "on_track" : health,
    tasksDone: totals.done,
    tasksTotal: totals.total,
    tasksInProgress: totals.inProgress,
    estimateHours: totals.estimateHours,
    remainingHours: totals.remainingHours,
    loggedHours: Math.round((Number(loggedMinutes) || 0) / 6) / 10,
    releasedMinor: sum((milestone) => milestone.status === "released"),
    escrowMinor: sum((milestone) => ESCROW_MILESTONES.has(milestone.status) && milestone.funding_source === "verified"),
    unfundedMinor: sum((milestone) => ["draft", "awaiting_funding"].includes(milestone.status)),
    nextDue,
  };
}

/** Task buttons for a role. Only the freelancer moves work along, while the contract is active. */
export function taskActions(task, role, contract, milestone, userId) {
  const actions = [];
  const planOpen = ["pending_funding", "active", "paused"].includes(contract?.status)
    && !["released", "refunded", "cancelled"].includes(milestone?.status);
  if (!planOpen) return actions;
  // Work starts once the milestone's money is in escrow.
  const working = ["funded", "in_progress", "revision_requested", "submitted"].includes(milestone?.status);
  if (role === "freelancer" && contract.status === "active" && working) {
    if (task.status === "todo") actions.push("start");
    if (task.status === "in_progress") actions.push("done", "todo");
    if (task.status === "done") actions.push("reopen");
  }
  if (task.status !== "done" && task.created_by_user_id === userId) actions.push("remove");
  return actions;
}

export function canPlanTasks(contract, milestone) {
  return ["pending_funding", "active", "paused"].includes(contract?.status)
    && !["released", "refunded", "cancelled"].includes(milestone?.status);
}

export function validateTaskDraft({ title, hours }) {
  const errors = {};
  const cleanTitle = String(title || "").trim();
  if (cleanTitle.length < 2 || cleanTitle.length > 160) errors.title = "Give the to-do a short title (2–160 characters).";
  const estimate = hours === "" || hours == null ? null : Number(hours);
  if (estimate !== null && (!Number.isFinite(estimate) || estimate <= 0 || estimate > 1000)) errors.hours = "Estimated hours must be between 0 and 1000.";
  return { errors, value: { title: cleanTitle, hours: estimate } };
}
