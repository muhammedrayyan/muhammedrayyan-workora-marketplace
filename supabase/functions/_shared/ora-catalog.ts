// Ora's action catalog: the vetted list of the app's own actions and tables
// Ora may use beyond its hand-made tools. Claude finds an entry with
// find_actions and uses it with run_action. Everything runs with the signed-in
// person's own session, so row-level security and each action's own checks
// decide what they may see and do; the catalog only decides what Ora offers.
// Anything that changes data becomes a confirm button first.

import { BOTH, bool, cents, CLIENT, type CatalogEntry, id, int, list, rpc, type Role, table, text, when } from "./ora-catalog-kit.ts";
import { CLIENT_CATALOG } from "./ora-catalog-client.ts";
import { FREELANCER_CATALOG } from "./ora-catalog-freelancer.ts";
import { ADMIN_CATALOG } from "./ora-catalog-admin.ts";

export type { CatalogEntry, Role } from "./ora-catalog-kit.ts";

const CORE: CatalogEntry[] = [
  // ---- Reading tables (row-level security limits rows to the person's own) ----
  table("contracts", BOTH, "Contracts: title, type, status, value, deadline, the other party's user id.", ["id", "job_id", "title", "contract_type", "status", "total_value_minor", "hourly_rate_minor", "client_user_id", "freelancer_user_id", "started_at", "completed_at", "deadline_at", "funding_status"], ["id", "status", "job_id", "contract_type"], "updated_at", "agreements jobs hires"),
  table("milestones", BOTH, "Milestones (payment stages) with status, amount, due date and done-means checklist.", ["id", "contract_id", "title", "description", "amount_minor", "due_at", "sequence", "status", "funded_at", "submitted_at", "approved_at", "released_at", "acceptance_criteria"], ["id", "contract_id", "status"], "sequence", "payments stages escrow due"),
  table("jobs", CLIENT, "The client's tasks (job posts): title, status, budget, dates.", ["id", "title", "slug", "status", "engagement_type", "budget_min_minor", "budget_max_minor", "hourly_min_minor", "hourly_max_minor", "experience_level", "published_at", "application_deadline", "created_at", "moderation_status"], ["id", "status", "engagement_type"], "updated_at", "tasks posts listings"),
  table("proposals", BOTH, "Proposals (applications) with status, bid and cover letter.", ["id", "job_id", "freelancer_user_id", "status", "proposed_rate_minor", "proposed_budget_minor", "estimated_duration", "cover_letter", "submitted_at", "rejection_reason"], ["id", "job_id", "status", "freelancer_user_id"], "submitted_at", "applications applicants bids"),
  table("work_diary_entries", BOTH, "Hourly timesheet entries: date, minutes, memo, billable, status.", ["id", "contract_id", "freelancer_user_id", "work_date", "minutes", "memo", "billable", "status", "source"], ["contract_id", "status", "work_date", "billable"], "work_date", "timesheet hours logged time tracker work diary"),
  table("payment_transactions", BOTH, "Payments, releases, refunds and fees: type, amount, fee, net, status, date. Receipts.", ["id", "contract_id", "milestone_id", "transaction_type", "amount_minor", "platform_fee_minor", "net_amount_minor", "status", "processed_at", "created_at"], ["contract_id", "milestone_id", "transaction_type", "status"], "created_at", "receipts invoices billing money paid charges"),
  table("notifications", BOTH, "The person's notifications with read status.", ["id", "notification_type", "title", "body", "action_url", "read_at", "created_at"], ["notification_type"], "created_at", "alerts updates"),
  table("notification_preferences", BOTH, "Which emails and push notifications the person gets.", ["email_enabled", "email_invitations", "email_proposals", "email_messages", "email_contracts", "email_milestones", "email_payments", "email_reviews", "email_disputes", "email_new_jobs", "email_briefing", "push_enabled"], [], "updated_at", "email settings notification settings"),
  table("contract_change_requests", BOTH, "Change requests (extra work proposed on a contract) with amount and status.", ["id", "contract_id", "proposed_by_user_id", "title", "description", "amount_minor", "due_at", "done_means", "status", "response_note", "responded_at", "created_at"], ["contract_id", "status"], "created_at", "scope change extra work"),
  table("disputes", BOTH, "Disputes on the person's contracts: category, reason, status, resolution.", ["id", "contract_id", "milestone_id", "opened_by_user_id", "category", "reason", "status", "resolution", "resolution_notes", "created_at", "resolved_at"], ["id", "contract_id", "status"], "created_at", "complaints conflicts"),
  table("reviews", BOTH, "Reviews given and received: rating, title, text, status.", ["id", "contract_id", "reviewer_user_id", "reviewee_user_id", "rating", "title", "body", "status", "direction", "submitted_at", "editable_until", "published_at"], ["contract_id", "direction", "status"], "submitted_at", "ratings feedback stars"),
  table("proposal_interviews", BOTH, "Scheduled interviews on proposals: time, length, status.", ["id", "proposal_id", "scheduled_at", "duration_minutes", "timezone", "notes", "status"], ["proposal_id", "status"], "scheduled_at", "meetings calls"),
  table("contract_tasks", BOTH, "To-dos on a contract's work board: title, status, estimate.", ["id", "contract_id", "milestone_id", "title", "details", "status", "estimate_hours", "completed_at"], ["contract_id", "milestone_id", "status"], "sequence", "todos work board kanban"),
  table("contract_timesheet_settings", BOTH, "Timesheet settings of hourly contracts: edits locked, capture mode.", ["contract_id", "edits_locked", "capture_mode", "webcam_consent"], ["contract_id"], "updated_at", "tracker settings screenshots"),

  // ---- Reading through the app's own functions ----
  rpc("contract_workspace_summary", BOTH, false, "Overview of one contract's workspace: progress, hours, next steps.", { p_contract_id: id("Contract id") }),
  rpc("payment_contract_summary", BOTH, false, "Money on one contract: funded, in escrow, released, refunded.", { p_contract_id: id("Contract id") }, undefined, "escrow balance"),
  rpc("list_contract_change_requests", BOTH, false, "Change requests on one contract.", { p_contract_id: id("Contract id") }),
  rpc("list_dispute_events", BOTH, false, "The timeline of one dispute.", { p_dispute_id: id("Dispute id") }),
  rpc("get_unread_counts", BOTH, false, "Counts of unread messages and notifications."),
  rpc("my_support_requests", BOTH, false, "The person's support requests and their status.", { p_limit: int("How many, up to 50") }, [], "help tickets"),
  rpc("my_ai_entitlement", BOTH, false, "The person's plan and AI access: plan, trial days left, Ora messages used.", {}, [], "subscription plan pro trial"),
  rpc("search_conversation_messages", BOTH, false, "Search the messages in one conversation.", { p_conversation_id: id("Conversation id"), p_query: text("Words to find"), p_limit: int("How many, up to 50") }, ["p_conversation_id", "p_query"]),
  rpc("search_freelancers", CLIENT, false, "Search GoWorkora's freelancers by words, skills, rate, rating and more.", { p_query: text("Words to search for"), p_min_rating: { type: "number", says: "Lowest rating, 0–5" }, p_rate_max_minor: cents("Highest hourly rate"), p_page_size: int("How many, up to 20") }, [], "find talent hire"),
  rpc("freelancer_track_record", CLIENT, false, "A freelancer's track record on GoWorkora: on-time rate, first-pass rate, contracts.", { p_user_id: id("The freelancer's user id") }),
  rpc("match_talent_for_job", CLIENT, false, "Freelancers who fit one of the client's tasks.", { p_job_id: id("Task id"), p_limit: int("How many, up to 10") }, ["p_job_id"]),
  rpc("list_company_members_secure", CLIENT, false, "Members of the client's company and their roles.", { p_company_id: id("Company id") }, undefined, "team colleagues seats"),
  rpc("list_company_invitations", CLIENT, false, "Pending invitations to the client's company.", { p_company_id: id("Company id") }),

  // ---- Changes (always a confirm button) ----
  rpc("propose_contract_change_request", BOTH, true, "Propose extra work on a contract as a change request.", { p_contract_id: id("Contract id"), p_title: text("Short title"), p_description: text("What the extra work is"), p_amount_minor: cents("Price of the extra work"), p_due_at: when("Due date"), p_done_means: list("Done-means checklist items") }, ["p_contract_id", "p_title", "p_description", "p_amount_minor"]),
  rpc("respond_contract_change_request", BOTH, true, "Accept or decline a change request.", { p_request_id: id("Change request id"), p_accept: bool("true to accept, false to decline"), p_note: text("Optional note") }, ["p_request_id", "p_accept"]),
  rpc("withdraw_contract_change_request", BOTH, true, "Withdraw a change request the person proposed.", { p_request_id: id("Change request id") }),
  rpc("open_contract_dispute", BOTH, true, "Open a dispute on a contract or one milestone.", { p_contract_id: id("Contract id"), p_milestone_id: id("Milestone id, if about one milestone"), p_category: text("Category", ["quality", "scope", "communication", "deadline", "payment", "conduct", "other"]), p_description: text("What went wrong") }, ["p_contract_id", "p_category", "p_description"], "complain problem"),
  rpc("reply_to_dispute", BOTH, true, "Reply in a dispute.", { p_dispute_id: id("Dispute id"), p_message: text("The reply") }),
  rpc("request_dispute_review", BOTH, true, "Ask GoWorkora to review a dispute decision (appeal).", { p_dispute_id: id("Dispute id"), p_reason: text("Why") }, undefined, "appeal"),
  rpc("reply_to_support_request", BOTH, true, "Reply to one of the person's support requests.", { p_request_id: id("Support request id"), p_message: text("The reply") }),
  rpc("submit_contract_review", BOTH, true, "Leave a review on a finished contract.", { p_contract_id: id("Contract id"), p_rating: int("Stars, 1–5"), p_title: text("Short title"), p_body: text("The review") }, undefined, "rate feedback"),
  rpc("edit_contract_review", BOTH, true, "Edit a review the person wrote, while it is still editable.", { p_review_id: id("Review id"), p_rating: int("Stars, 1–5"), p_title: text("Short title"), p_body: text("The review") }),
  rpc("submit_user_report", BOTH, true, "Report a freelancer, a task or a client to GoWorkora's safety team.", { p_subject_type: text("What is reported: a freelancer, a task, or the client behind a task", ["freelancer", "job", "job_client"]), p_subject_id: id("The freelancer's user id or the task id"), p_category: text("Category", ["scam_fraud", "harassment", "off_platform_payment", "fake_profile_or_job", "inappropriate_content", "other"]), p_details: text("What happened") }, ["p_subject_type", "p_subject_id", "p_category", "p_details"], "flag abuse scam"),
  rpc("mark_all_notifications_read", BOTH, true, "Mark all notifications as read.", {}, [], "clear notifications"),
  rpc("set_contract_task_status", BOTH, true, "Move a to-do on the work board.", { p_task_id: id("To-do id"), p_status: text("New status", ["todo", "in_progress", "done"]) }),
  rpc("delete_contract_task", BOTH, true, "Delete a to-do from the work board.", { p_task_id: id("To-do id") }),
  rpc("duplicate_job", CLIENT, true, "Copy one of the client's tasks into a new draft.", { p_job_id: id("Task id") }, undefined, "copy repost"),
  rpc("change_job_status", CLIENT, true, "Pause, reopen or close one of the client's tasks.", { p_job_id: id("Task id"), p_new_status: text("New status", ["published", "paused", "closed", "cancelled"]) }, undefined, "pause reopen"),
  rpc("update_contract_deadline", CLIENT, true, "Change a contract's deadline.", { p_contract_id: id("Contract id"), p_deadline_at: when("New deadline") }, undefined, "extend due date"),
  rpc("update_draft_milestone", CLIENT, true, "Edit a milestone that is still a draft: title, description, amount, due date.", { p_milestone_id: id("Milestone id"), p_title: text("Title"), p_description: text("Description"), p_amount_minor: cents("Amount"), p_due_at: when("Due date") }, ["p_milestone_id"]),
  rpc("set_milestone_criteria", CLIENT, true, "Set a milestone's done-means checklist.", { p_milestone_id: id("Milestone id"), p_criteria: list("Checklist items"), p_source: text("Where it came from", ["manual", "ai", "rules"]) }, ["p_milestone_id", "p_criteria"], "acceptance criteria definition of done"),
  rpc("schedule_proposal_interview", CLIENT, true, "Schedule an interview with an applicant.", { p_proposal_id: id("Proposal id"), p_scheduled_at: when("Start time"), p_duration_minutes: int("Length in minutes"), p_timezone: text("IANA time zone, for example America/New_York"), p_notes: text("Optional notes") }, ["p_proposal_id", "p_scheduled_at", "p_duration_minutes", "p_timezone"], "meeting call"),
  rpc("reject_proposal", CLIENT, true, "Decline an applicant's proposal with an optional reason.", { p_proposal_id: id("Proposal id"), p_reason: text("Optional reason") }, ["p_proposal_id"]),
  rpc("save_freelancer", CLIENT, true, "Save a freelancer to a list.", { p_freelancer_user_id: id("Freelancer's user id"), p_collection_name: text("List name") }, ["p_freelancer_user_id"], "bookmark favourite"),
  rpc("unsave_freelancer", CLIENT, true, "Remove a freelancer from the saved list.", { p_freelancer_user_id: id("Freelancer's user id") }),
  rpc("set_contract_timesheet_settings", CLIENT, true, "Lock or unlock timesheet edits, or change how time is captured, on an hourly contract.", { p_contract_id: id("Contract id"), p_edits_locked: bool("Lock edits"), p_capture_mode: text("What the desktop tracker captures", ["off", "active_screen", "all_displays", "all_displays_webcam"]) }, ["p_contract_id"]),
  rpc("invite_company_member", CLIENT, true, "Invite someone to the client's company team.", { p_company_id: id("Company id"), p_email: text("Their email"), p_role: text("Role", ["admin", "hiring_manager", "recruiter", "viewer", "billing", "member"]) }, undefined, "add colleague seat"),
  rpc("update_company_member_access", CLIENT, true, "Change a team member's role or suspend them.", { p_company_id: id("Company id"), p_user_id: id("Member's user id"), p_role: text("Role", ["admin", "hiring_manager", "recruiter", "viewer", "billing", "member"]), p_status: text("Status", ["active", "suspended", "removed"]) }, ["p_company_id", "p_user_id"]),
  rpc("revoke_company_invitation", CLIENT, true, "Cancel a pending company invitation.", { p_invitation_id: id("Invitation id") }),
];

export const CATALOG: CatalogEntry[] = [...CORE, ...CLIENT_CATALOG, ...FREELANCER_CATALOG, ...ADMIN_CATALOG];

const BY_NAME = new Map(CATALOG.map((entry) => [entry.name, entry]));

export function catalogEntry(name: unknown, role: Role) {
  const entry = BY_NAME.get(String(name || ""));
  return entry && entry.roles.includes(role) ? entry : null;
}

const STOP = new Set(["a", "an", "the", "my", "to", "of", "on", "for", "and", "or", "in", "is", "what", "how", "can", "i", "me", "do", "show", "get", "list", "all"]);
const tokens = (value: string) => value.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((word) => word.length > 1 && !STOP.has(word));

/** The entries that best fit a plain-English request, for this role. */
export function findActions(query: unknown, role: Role, limit = 8, permissions?: Set<string>) {
  const wanted = tokens(String(query || ""));
  // Admins only see actions their role's permissions allow (the functions check again).
  const usable = (entry: CatalogEntry) => entry.roles.includes(role) && (!permissions || !entry.permission || entry.permission === "admin.read" || permissions.has(entry.permission));
  const scored = CATALOG.filter(usable).map((entry) => {
    const hay = tokens(`${entry.name.replace(/_/g, " ")} ${entry.says} ${entry.words || ""}`);
    const score = wanted.reduce((sum, word) => sum + (hay.includes(word) ? 2 : hay.some((other) => other.startsWith(word.slice(0, 5)) || word.startsWith(other.slice(0, 5))) ? 1 : 0), 0);
    return { entry, score };
  }).filter((row) => row.score > 0).sort((x, y) => y.score - x.score);
  return scored.slice(0, limit).map(({ entry }) => describe(entry));
}

/** What Claude sees for one entry: enough to call it correctly. */
export function describe(entry: CatalogEntry) {
  if (entry.via === "select") {
    return { name: entry.name, kind: "read", says: entry.says, how: `args: { filters?: {${entry.filters!.join(", ")}} (exact match), limit?: 1–50 }. Returns: ${entry.columns!.join(", ")}. Amounts ending _minor are US cents.` };
  }
  const params = Object.fromEntries(Object.entries(entry.params).map(([key, param]) => [key, `${param.type}${param.uuid ? " (id)" : ""}${param.values ? ` one of ${param.values.join("|")}` : ""}${entry.required.includes(key) ? ", required" : ""}: ${param.says}`]));
  return { name: entry.name, kind: entry.change ? `change (the person confirms with a button${entry.stepUp ? " and a fresh authenticator code" : ""})` : entry.stepUp ? "read (needs a fresh authenticator code)" : "read", says: entry.says, args: params };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Checks and tidies the arguments Claude sent; returns them or a reason they're wrong. */
export function checkArgs(entry: CatalogEntry, raw: unknown): { args: Record<string, unknown> } | { problem: string } {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  if (entry.via === "select") {
    const filters = input.filters && typeof input.filters === "object" && !Array.isArray(input.filters) ? input.filters as Record<string, unknown> : {};
    const clean: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(filters)) {
      if (!entry.filters!.includes(key)) return { problem: `${key} can't be used as a filter here. Use one of: ${entry.filters!.join(", ") || "none"}.` };
      if (!["string", "number", "boolean"].includes(typeof value)) return { problem: `The ${key} filter must be a single value.` };
      clean[key] = String(value).slice(0, 200) === String(value) ? value as string | number | boolean : String(value).slice(0, 200);
    }
    const limit = Math.min(50, Math.max(1, Math.round(Number(input.limit) || 20)));
    return { args: { filters: clean, limit } };
  }
  const args: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const param = entry.params[key];
    if (!param) return { problem: `${entry.name} doesn't take ${key}. It takes: ${Object.keys(entry.params).join(", ") || "nothing"}.` };
    if (value === null || value === undefined || value === "") continue;
    if (param.type === "array") {
      if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return { problem: `${key} must be a list of text items.` };
      args[key] = value.slice(0, 30).map((item) => String(item).slice(0, 500));
    } else if (param.type === "boolean") {
      if (typeof value !== "boolean") return { problem: `${key} must be true or false.` };
      args[key] = value;
    } else if (param.type === "integer" || param.type === "number") {
      const number = Number(value);
      if (!Number.isFinite(number) || (param.type === "integer" && !Number.isInteger(number))) return { problem: `${key} must be a ${param.type === "integer" ? "whole " : ""}number.` };
      args[key] = number;
    } else {
      const textValue = String(value);
      if (param.uuid && !UUID.test(textValue)) return { problem: `${key} must be an id. Look it up first.` };
      if (param.values && !param.values.includes(textValue)) return { problem: `${key} must be one of: ${param.values.join(", ")}.` };
      args[key] = textValue.slice(0, 4000);
    }
  }
  if ((entry.via === "update" || entry.via === "delete") && entry.key && !(entry.key in args)) return { problem: `Missing ${entry.key}.` };
  const missing = entry.required.filter((key) => !(key in args));
  if (missing.length) return { problem: `Missing ${missing.join(", ")}.` };
  return { args };
}

/** The confirm card's lines: what will run, in plain words. */
export function changeLines(entry: CatalogEntry, args: Record<string, unknown>) {
  return Object.entries(args).slice(0, 6).map(([key, value]) => ({
    label: entry.params[key]?.says.split(",")[0] || key,
    value: Array.isArray(value) ? value.join("; ").slice(0, 200) : key.endsWith("_minor") ? `$${(Number(value) / 100).toFixed(2)}` : String(value).slice(0, 200),
  }));
}
