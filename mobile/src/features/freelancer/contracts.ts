// Pure contract workspace rules for freelancers, ported from
//   public/goworkora/features/contracts/workflow.js
//   public/goworkora/features/contracts/experience.js (copy)
//   public/goworkora/features/freelancer/workspace.js (work diary)
// contracts.test.ts compares them with the web files.

import { formatMoney } from "@/utils/format";

export type ContractRow = {
  id: string;
  title: string;
  status: string;
  contract_type: string;
  currency: string;
  total_value_minor: number | null;
  hourly_rate_minor: number | null;
  funding_status: string | null;
  platform_fee_rate_basis_points?: number | null;
  started_at: string | null;
  deadline_at: string | null;
  completed_at: string | null;
  updated_at: string | null;
  client_user_id?: string;
  freelancer_user_id?: string;
  proposal_id?: string | null;
};

export type MilestoneRow = {
  id: string;
  contract_id: string;
  title: string;
  description: string | null;
  amount_minor: number;
  currency: string;
  status: string;
  funding_source: string | null;
  due_at: string | null;
  updated_at: string | null;
  sequence?: number | null;
};

export type DeliverableRow = {
  id: string;
  milestone_id: string;
  version_number: number;
  message: string | null;
  file_path: string | null;
  file_name: string | null;
  created_at: string;
  url?: string | null;
};

export type ContractEventRow = {
  id: string;
  event_type: string;
  to_status: string | null;
  created_at: string;
  metadata: { reason?: string } | null;
};

export type ContractSummary = {
  client_name?: string | null;
  freelancer_name?: string | null;
  job_title?: string | null;
  job_slug?: string | null;
  company_name?: string | null;
  conversation_id?: string | null;
};

export const CONTRACTS_IN_PROGRESS = ["pending_funding", "active", "paused", "disputed"] as const;
export const CONTRACTS_IN_PROGRESS_HINT = "Active, awaiting funding, paused or in dispute";
export const CONTRACT_STATUSES = ["pending_funding", "active", "paused", "completed", "cancelled", "disputed"] as const;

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
/** MIME types for the document picker (same list the web file input accepts). */
export const DELIVERABLE_PICKER_TYPES = [...DELIVERABLE_MIME_TYPES];

export const FUNDING_LABELS: Record<string, string> = {
  not_funded: "Not funded yet",
  partially_funded: "Partly funded",
  verified_funded: "Funded in escrow",
  test_funded: "Funded (test payment)",
  refunded: "Refunded",
};

export const MILESTONE_SUCCESS: Record<string, string> = {
  awaiting_funding: "Milestone is ready to fund. Fund it so the freelancer can start work.",
  in_progress: "Work started. The client can see this milestone is in progress.",
  approved: "Work approved. Release the payment when you are ready.",
  revision_requested: "Revision requested. The freelancer has been notified.",
  cancelled: "Milestone cancelled.",
};

export function statusLabel(value: unknown): string {
  return String(value || "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function fundingLabel(value: unknown): string {
  return FUNDING_LABELS[String(value)] || statusLabel(value);
}

/** Contract value: total for fixed contracts, rate for hourly (web `money(contract)`). */
export function contractValue(contract: Pick<ContractRow, "contract_type" | "hourly_rate_minor" | "total_value_minor" | "currency">): string {
  return contract.contract_type === "hourly"
    ? `${formatMoney(contract.hourly_rate_minor, contract.currency)}/hr`
    : formatMoney(contract.total_value_minor, contract.currency);
}

export function contractProgress(milestones: Pick<MilestoneRow, "status">[] = []) {
  const rows = Array.isArray(milestones) ? milestones : [];
  const completedCount = rows.filter((milestone) => ["approved", "released"].includes(milestone.status)).length;
  const inProgressCount = rows.filter((milestone) => ["in_progress", "submitted", "revision_requested"].includes(milestone.status)).length;
  return {
    totalCount: rows.length,
    completedCount,
    inProgressCount,
    percent: rows.length ? Math.round((completedCount / rows.length) * 100) : 0,
  };
}

export type ContractAction = "cancel" | "pause" | "resume" | "dispute" | "complete" | "deadline" | "message";

export function contractActions(contract: Pick<ContractRow, "status">, role: "client" | "freelancer"): ContractAction[] {
  const actions: ContractAction[] = [];
  if (role === "client" && contract.status === "pending_funding") actions.push("cancel");
  if (["active", "paused"].includes(contract.status)) {
    actions.push(contract.status === "active" ? "pause" : "resume", "dispute");
    if (role === "client") actions.push("complete", "cancel");
  }
  if (role === "client" && ["pending_funding", "active", "paused"].includes(contract.status)) actions.push("deadline");
  actions.push("message");
  return [...new Set(actions)];
}

export type MilestoneAction = "edit" | "request_funding" | "cancel" | "fund_stripe_test" | "request_revision" | "approve" | "release_stripe_test" | "start" | "submit";

export function milestoneActions(
  milestone: Pick<MilestoneRow, "status" | "funding_source">,
  role: "client" | "freelancer",
  contract: Pick<ContractRow, "status">,
): MilestoneAction[] {
  if (["completed", "cancelled", "disputed"].includes(contract.status)) return [];
  const actions: MilestoneAction[] = [];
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

/** Freelancer "next step" line under a milestone (web milestoneMarkup). */
export function milestoneNextStep(milestone: Pick<MilestoneRow, "status">, contract: Pick<ContractRow, "status">): { strong: string; rest: string } | null {
  if (contract.status === "disputed") return null;
  if (milestone.status === "awaiting_funding")
    return { strong: "Next step:", rest: "Waiting for the client to fund this milestone. You can start work after funding is confirmed." };
  if (milestone.status === "submitted") return { strong: "Submitted for review.", rest: "The client will approve the work or request a revision." };
  return null;
}

export type PickedFile = { name: string; type: string; size: number };

export function validateSubmission({ message, file }: { message?: string | null; file?: PickedFile | null }): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!String(message || "").trim() && !file) errors.submission = "Add a submission message or choose a deliverable file.";
  if (String(message || "").length > 10000) errors.message = "Keep the submission message under 10,000 characters.";
  if (file && !DELIVERABLE_MIME_TYPES.has(file.type)) errors.file = "This file type is not supported.";
  if (file && file.size > DELIVERABLE_MAX_BYTES) errors.file = "Deliverable files must be 25 MB or smaller.";
  if (file && file.size <= 0) errors.file = "The selected file is empty.";
  return errors;
}

/** MIME type for a picked file: the picker's value, else from the extension (some Android providers omit it). */
export function deliverableMimeType(name: string, pickerType?: string | null): string {
  if (pickerType && pickerType !== "application/octet-stream") return pickerType;
  const extension = String(name.split(".").pop() || "").toLowerCase();
  const byExtension: Record<string, string> = {
    pdf: "application/pdf",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    zip: "application/zip",
    txt: "text/plain",
    md: "text/markdown",
    markdown: "text/markdown",
    csv: "text/csv",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
  };
  return byExtension[extension] || pickerType || "application/octet-stream";
}

/** Storage path used by the website: <contract>/<milestone>/<user>/<uuid>.<ext>. */
export function deliverablePath(contractId: string, milestoneId: string, userId: string, uuid: string, fileName: string): string {
  const extension = fileName.split(".").pop()?.toLowerCase() || "bin";
  return `${contractId}/${milestoneId}/${userId}/${uuid}.${extension}`;
}

export const CONTRACT_HOLD_BANNER = {
  title: "On hold — dispute open",
  body: "Milestone funding, submissions, approvals and releases are paused until GoWorkora resolves the dispute. You can still message each other.",
};
export const TEST_FUNDING_BANNER = {
  title: "Test workflow only",
  body: "No real money has been funded, charged, held, paid, or released.",
};
export const FREELANCER_CLOSE_GUIDANCE =
  "The client closes this contract after all milestones are approved or otherwise resolved. You can leave a review once it is complete.";

// ---- Work diary (features/freelancer/workspace.js) -------------------------

export type WorkDiaryEntry = {
  id: string;
  contract_id: string;
  work_date: string;
  minutes: number;
  memo: string;
  billable: boolean;
  status: string;
  created_at?: string;
};

export function localDateValue(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatWorkDuration(minutes: unknown): string {
  const safeMinutes = Math.max(0, Number(minutes || 0));
  const hours = Math.floor(safeMinutes / 60);
  const remainder = safeMinutes % 60;
  if (!hours) return `${remainder}m`;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
}

export function validateWorkDiaryEntry({
  contractId,
  workDate,
  hours,
  memo,
}: {
  contractId?: string;
  workDate?: string;
  hours?: string | number;
  memo?: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const numericHours = Number(hours);
  if (!contractId) errors.contractId = "Choose an active hourly contract.";
  if (!workDate) errors.workDate = "Choose the date the work was completed.";
  else if (workDate > localDateValue()) {
    errors.workDate = "Time cannot be dated in the future.";
  }
  if (!Number.isFinite(numericHours) || numericHours <= 0 || numericHours > 24) {
    errors.hours = "Enter more than 0 and no more than 24 hours.";
  }
  const trimmedMemo = String(memo || "").trim();
  if (trimmedMemo.length < 3 || trimmedMemo.length > 2000) {
    errors.memo = "Describe the completed work in 3 to 2,000 characters.";
  }
  return errors;
}
