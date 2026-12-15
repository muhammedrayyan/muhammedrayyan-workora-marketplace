// Contract workspace rules, ported from public/goworkora/features/contracts/
// workflow.js and experience.js (parity-tested in contractRules.test.ts).

import { safeContractError } from "@/api/errors";

export type ContractRow = {
  id: string;
  title: string;
  status: string;
  contract_type: string;
  currency: string;
  hourly_rate_minor: number | null;
  total_value_minor: number | null;
  platform_fee_rate_basis_points: number | null;
  funding_status: string | null;
  client_user_id: string;
  freelancer_user_id: string;
  company_id: string | null;
  job_id: string | null;
  proposal_id: string | null;
  started_at: string | null;
  completed_at: string | null;
  deadline_at: string | null;
  updated_at: string;
};

export type MilestoneRow = {
  id: string;
  contract_id: string;
  title: string;
  description: string | null;
  amount_minor: number;
  currency: string;
  due_at: string | null;
  sequence: number;
  status: string;
  funding_source: string | null;
  updated_at: string;
};

export function majorToMinor(value: unknown): number | null {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null;
}

export function statusLabel(value: unknown): string {
  return String(value || "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export type MilestoneDraft = { title: string; amount: string; dueAt: string | null; description?: string };

/** dueAt: an ISO string, a local "YYYY-MM-DDTHH:mm" value, or empty. */
export function validateMilestoneDraft(value: MilestoneDraft, now = Date.now()) {
  const errors: Partial<Record<"title" | "amount" | "dueAt", string>> = {};
  const title = String(value.title || "").trim();
  const amount = Number(value.amount);
  if (!title) errors.title = "Add a milestone title.";
  else if (title.length > 180) errors.title = "Keep the milestone title under 180 characters.";
  if (!Number.isFinite(amount) || amount <= 0) errors.amount = "Enter a positive milestone amount.";
  if (value.dueAt) {
    const due = new Date(value.dueAt);
    if (Number.isNaN(due.getTime())) errors.dueAt = "Enter a valid due date.";
    else if (due.getTime() <= now) errors.dueAt = "The due date must be in the future.";
  }
  return errors;
}

const UNCOUNTED_MILESTONE_STATUSES = new Set(["cancelled", "refunded"]);

/**
 * Running total of milestones against the contract value. `editingId` and
 * `amountMinor` describe the milestone being typed (null id = a new one).
 * Hourly contracts have no fixed value, so they never go "over".
 */
export function milestoneBudget(
  contract: Pick<ContractRow, "contract_type" | "total_value_minor"> | null | undefined,
  milestones: Pick<MilestoneRow, "id" | "status" | "amount_minor">[] = [],
  { editingId = null as string | null, amountMinor = 0 as number | null } = {},
) {
  const rows = Array.isArray(milestones) ? milestones : [];
  const others = rows
    .filter((milestone) => !UNCOUNTED_MILESTONE_STATUSES.has(milestone.status) && milestone.id !== editingId)
    .reduce((sum, milestone) => sum + Number(milestone.amount_minor || 0), 0);
  const current = editingId ? Number(rows.find((milestone) => milestone.id === editingId)?.amount_minor || 0) : 0;
  const typed = Number.isFinite(Number(amountMinor)) && Number(amountMinor) > 0 ? Number(amountMinor) : 0;
  const plannedMinor = others + (typed || current);
  const capped = contract?.contract_type !== "hourly" && Number(contract?.total_value_minor) > 0;
  const valueMinor = capped ? Number(contract?.total_value_minor) : null;
  return {
    plannedMinor,
    valueMinor,
    remainingMinor: capped && valueMinor != null ? valueMinor - plannedMinor : null,
    // Lowering an existing amount is always allowed, so an already-over plan can be fixed.
    over: capped && valueMinor != null && plannedMinor > valueMinor && typed > current,
  };
}

/** The running-total line under the milestone editor (web updateMilestoneBudget). */
export function milestoneBudgetMessage(budget: ReturnType<typeof milestoneBudget>, money: (minor: number) => string): { text: string; over: boolean } {
  if (!budget.valueMinor) return { text: `Milestones planned: ${money(budget.plannedMinor)}.`, over: false };
  if (budget.over)
    return {
      text: `Milestones would total ${money(budget.plannedMinor)}, more than the ${money(budget.valueMinor)} contract value. Lower this amount or cancel another draft milestone.`,
      over: true,
    };
  if ((budget.remainingMinor ?? 0) < 0)
    return {
      text: `Milestones already total ${money(budget.plannedMinor)}, ${money(-(budget.remainingMinor ?? 0))} more than the ${money(budget.valueMinor)} contract value. Lower an amount or cancel a draft milestone.`,
      over: true,
    };
  return {
    text: `Milestones planned: ${money(budget.plannedMinor)} of ${money(budget.valueMinor)} contract value · ${money(Math.max(0, budget.remainingMinor ?? 0))} left to plan.`,
    over: false,
  };
}

export function contractActions(contract: Pick<ContractRow, "status">, role: "client" | "freelancer"): string[] {
  const actions: string[] = [];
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

export function contractProgress(milestones: Pick<MilestoneRow, "status">[] = []) {
  const rows = Array.isArray(milestones) ? milestones : [];
  const completedCount = rows.filter((milestone) => ["approved", "released"].includes(milestone.status)).length;
  const inProgressCount = rows.filter((milestone) => ["in_progress", "submitted", "revision_requested"].includes(milestone.status)).length;
  return { totalCount: rows.length, completedCount, inProgressCount, percent: rows.length ? Math.round((completedCount / rows.length) * 100) : 0 };
}

export function canCompleteContract(contract: Pick<ContractRow, "status"> | null, role: string, milestones: Pick<MilestoneRow, "status">[] = []): boolean {
  const rows = Array.isArray(milestones) ? milestones : [];
  return role === "client" && ["active", "paused"].includes(contract?.status ?? "") && rows.every((milestone) => COMPLETED_MILESTONE_STATUSES.has(milestone.status));
}

export function milestoneActions(milestone: Pick<MilestoneRow, "status" | "funding_source">, role: "client" | "freelancer" | "viewer", contract: Pick<ContractRow, "status">): string[] {
  if (["completed", "cancelled", "disputed"].includes(contract.status)) return [];
  const actions: string[] = [];
  if (role === "client") {
    if (milestone.status === "draft") actions.push("edit", "request_funding", "cancel");
    if (milestone.status === "awaiting_funding" && milestone.funding_source === "unfunded") actions.push("fund_stripe_test", "cancel");
    if (milestone.status === "submitted") actions.push("request_revision", "approve");
    if (milestone.status === "approved" && milestone.funding_source === "verified") actions.push("release_stripe_test");
  }
  if (role === "freelancer") {
    if (milestone.status === "funded" && contract.status === "active") actions.push("start");
    if (["in_progress", "revision_requested", "submitted"].includes(milestone.status) && contract.status === "active") actions.push("submit");
  }
  return actions;
}


export const MILESTONE_SUCCESS: Record<string, string> = {
  awaiting_funding: "Milestone is ready to fund. Fund it so the freelancer can start work.",
  in_progress: "Work started. The client can see this milestone is in progress.",
  approved: "Work approved. Release the payment when you are ready.",
  revision_requested: "Revision requested. The freelancer has been notified.",
  cancelled: "Milestone cancelled.",
};

export const FUNDING_LABELS: Record<string, string> = {
  not_funded: "Not funded yet",
  partially_funded: "Partly funded",
  verified_funded: "Funded in escrow",
  test_funded: "Funded (test payment)",
  refunded: "Refunded",
};

export const CONTRACT_FILTER_STATUSES = ["pending_funding", "active", "paused", "completed", "cancelled", "disputed"];
export const CONTRACTS_IN_PROGRESS = ["pending_funding", "active", "paused", "disputed"];

export const CONTRACT_CONFIRMATIONS: Record<string, { title: string; message: string; confirmLabel: string; cancelLabel: string; destructive?: boolean }> = {
  completed: {
    title: "Complete this contract?",
    message: "The contract closes and both sides can leave a review. No further milestones can be added.",
    confirmLabel: "Complete contract",
    cancelLabel: "Not yet",
  },
  cancelled: { title: "Cancel this contract?", message: "The contract ends for both sides. This cannot be undone.", confirmLabel: "Cancel contract", cancelLabel: "Keep contract", destructive: true },
};

export const RELEASE_CONFIRMATION = {
  title: "Release this milestone payment?",
  message: "The approved amount, less the platform fee, is paid to the freelancer. Released payments cannot be reversed here.",
  confirmLabel: "Release payment",
  cancelLabel: "Not yet",
};

// Error wording: the shared port in src/api/errors.ts (features/contracts/workflow.js safeContractError).
export { safeContractError };
