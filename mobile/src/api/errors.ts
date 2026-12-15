// Friendly error messages, ported from the website so members see the same
// wording on every surface:
//   features/jobs/workflow.js        safeMarketplaceError
//   shared/account-restriction.js    ACCOUNT_RESTRICTED_MESSAGE
//   shared/profile-review.js         profileApprovalErrorMessage
// Never show raw database/PostgREST text to members; map it here.

import { agreementPassthrough } from "@/features/agreements/agreementRules";
import { taskWording } from "@/utils/taskWording";

export const ACCOUNT_RESTRICTED_MESSAGE =
  "Your account is restricted from this action right now. Contact GoWorkora support if you think this is a mistake.";

export function isAccountRestrictionError(message: unknown): boolean {
  return /account action is currently restricted|account is (?:currently )?restricted|account_restricted/i.test(String(message ?? ""));
}

type MaybeError = { message?: string; hint?: string; code?: string } | string | null | undefined;

function messageOf(error: unknown): string {
  if (error == null) return "";
  if (typeof error === "string") return error;
  if (typeof error === "object" && "message" in error) return String((error as { message?: unknown }).message ?? "");
  return String(error);
}

/** True for the friendly approval message raised by the database locks. */
export function isProfileApprovalError(message: unknown): boolean {
  return /^Your profile (needs to be approved|was not approved)|other person.s profile is not approved|profile_approval_required/i.test(
    String(message ?? "").trim(),
  );
}

/** The database message is written for members; show it as-is (bounded). */
export function profileApprovalErrorMessage(error: unknown): string | null {
  const message = messageOf(error).replace(/\s+/g, " ").trim();
  const hint = error && typeof error === "object" ? (error as { hint?: unknown }).hint : undefined;
  if (!isProfileApprovalError(message) && !isProfileApprovalError(hint)) return null;
  if (/^Your profile|other person/i.test(message) && message.length <= 240 && !/[<>]/.test(message)) return taskWording(message);
  return "Your profile needs to be approved before you can do this. Profiles are usually reviewed within 2 working days.";
}

export const GENERIC_ERROR = "Something went wrong. Please try again.";

/**
 * Port of the website's safeMarketplaceError (features/jobs/workflow.js).
 * Keep the order: approval -> restriction -> domain rules -> permission ->
 * network -> fallback. (The schema-cache line keeps app wording: there is no
 * page to refresh.)
 */
export function safeMarketplaceError(error: MaybeError | unknown, fallback = GENERIC_ERROR): string {
  const message = messageOf(error);
  const approvalMessage = profileApprovalErrorMessage(error);
  if (approvalMessage) return approvalMessage;
  if (isAccountRestrictionError(message)) return ACCOUNT_RESTRICTED_MESSAGE;
  if (/save_client_job|schema cache|PGRST202/i.test(message)) return "This GoWorkora service is being updated. Pull to refresh and try again.";
  if (/verified active client account/i.test(message)) return "Use a verified, active client account to post a task.";
  if (/company role cannot create jobs/i.test(message)) return "Your company role does not include permission to post tasks.";
  if (/only open to freelancers based in/i.test(message))
    return message.length <= 160 && !/[<>]/.test(message) ? taskWording(`${message.replace(/\.$/, "")}.`) : "This task is only open to freelancers in specific countries.";
  if (/only an active proposal can be declined/i.test(message)) return "This proposal has already been decided.";
  if (/rejection reason/i.test(message)) return "Keep the reason under 1000 characters.";
  if (/not enough gosparks/i.test(message)) return "You need more Sparks to submit this proposal. Your draft is still saved.";
  if (/incomplete/i.test(message)) return "Complete the title, description, skills, budget, and deadline before publishing.";
  if (/duplicate key|unique constraint|23505/i.test(message)) return "You already have an active proposal for this task.";
  if (/not accepting|deadline|closed|filled|cancelled/i.test(message)) return "This task is no longer accepting proposals.";
  if (/shortlist this application/i.test(message)) return "Shortlist the application before you schedule a screening call.";
  if (/interview time|five minutes in the future|future|duration|timezone/i.test(message)) return "Choose a valid interview time in the future and try again.";
  // Written-agreement messages come from the database in plain words (same passthrough as the website).
  const agreementMessage = agreementPassthrough(message);
  if (agreementMessage) return taskWording(agreementMessage);
  if (/offer|application is no longer eligible/i.test(message)) return "This offer could not be sent. Check the amount and application status, then try again.";
  if (/must accept an offer|offer is no longer awaiting/i.test(message)) return "This offer has changed. Refresh the application to see the latest status.";
  if (/row-level security|not authorized|permission denied|42501/i.test(message)) return "You do not have permission to perform this action.";
  if (/network|fetch|timed out|timeout|offline/i.test(message)) return "The connection was interrupted. Check your internet connection and try again.";
  return fallback;
}

/** Port of features/contracts/workflow.js safeContractError. */
export function safeContractError(error: unknown, fallback = "The contract action could not be completed. Please try again."): string {
  const message = messageOf(error);
  const approvalMessage = profileApprovalErrorMessage(error);
  if (approvalMessage) return approvalMessage;
  if (isAccountRestrictionError(message)) return ACCOUNT_RESTRICTED_MESSAGE;
  if (/not authorized|permission denied|row-level security|42501/i.test(message)) return "You do not have permission to perform this contract action.";
  if (/on hold|dispute is open|open dispute/i.test(message))
    return "This contract is on hold while a dispute is open. Milestone actions resume once GoWorkora resolves the dispute.";
  if (/already|duplicate|unique/i.test(message)) return "This action was already completed. Refresh the workspace to see the current state.";
  if (/fund|payment integration/i.test(message)) return "This action requires verified funding. GoWorkora will not represent test activity as real payment.";
  if (/invalid .*transition|not ready|no longer|cannot accept|cannot edit/i.test(message)) return "That action is not allowed in the milestone’s current state.";
  if (/more than the contract value/i.test(message)) return message.replace(/^.*?(Milestones would total)/, "$1");
  if (/future|deadline|due date/i.test(message)) return "Choose a future date.";
  if (/file|deliverable|unsupported/i.test(message)) return "Check the deliverable file and try again.";
  if (/network|fetch/i.test(message)) return "The connection was interrupted. Check your internet connection and try again.";
  return fallback;
}

/** Port of features/payments/workflow.js safePaymentError. */
export function safePaymentError(error: unknown, fallback = "The payment action could not be completed. Please try again."): string {
  const message = messageOf(error);
  const approvalMessage = profileApprovalErrorMessage(error);
  if (approvalMessage) return approvalMessage;
  if (isAccountRestrictionError(message)) return ACCOUNT_RESTRICTED_MESSAGE;
  if (/session|jwt|authentication|401/i.test(message)) return "Your session has expired. Log in and try again.";
  if (/permission|not eligible|role|42501|row-level/i.test(message)) return "Your account cannot perform this payment action.";
  if (/connected account|payout|transfer.*active|requirements/i.test(message)) return "The freelancer must finish Stripe onboarding before funds can be released.";
  if (/currency|amount|minimum|canonical|tamper/i.test(message)) return "The milestone amount or currency does not meet the configured payment rules.";
  if (/already|duplicate|idempot/i.test(message)) return "This payment action is already being processed. Refresh to see its current status.";
  if (/network|fetch|functionshttperror/i.test(message)) return "The secure payment service could not be reached. Check the connection and try again.";
  if (/refund/i.test(message)) return "This milestone is not currently eligible for the requested refund.";
  return fallback;
}

/** Port of features/talent/workflow.js safeTalentError (job invitations). */
export function safeTalentError(error: unknown, fallback = GENERIC_ERROR): string {
  const message = messageOf(error);
  const approvalMessage = profileApprovalErrorMessage(error);
  if (approvalMessage) return approvalMessage;
  if (isAccountRestrictionError(message)) return ACCOUNT_RESTRICTED_MESSAGE;
  if (/already applied to this job/i.test(message))
    return "This freelancer has already applied to this task. Review their proposal instead of sending an invitation.";
  if (/active invitation already exists|duplicate key|23505/i.test(message)) return "An active invitation already exists for this freelancer and task.";
  if (/not available for invitation|not available in talent discovery/i.test(message)) return "This freelancer is no longer available in talent discovery.";
  if (/open published job|no longer accepting|application deadline/i.test(message)) return "Choose an open, published task that is still accepting proposals.";
  if (/message must be between/i.test(message)) return "Write a personalized invitation message of at least 20 characters.";
  if (/rate range|currency filter|invalid talent/i.test(message)) return "Check the selected search filters and try again.";
  if (/row-level security|not authorized|permission denied|only clients|scope does not match|42501/i.test(message))
    return "You do not have permission to perform this action.";
  if (/network|fetch/i.test(message)) return "The connection was interrupted. Check your internet connection and try again.";
  return fallback;
}

/** Port of features/freelancer/workspace.js safeMessage (reports and the work diary). */
export function safeReportsError(error: unknown, fallback = GENERIC_ERROR): string {
  const message = messageOf(error).toLowerCase();
  if (message.includes("work_diary_entries") || message.includes("does not exist")) {
    return "The timesheet is not available yet. Please try again later or contact support.";
  }
  if (message.includes("row-level security") || message.includes("permission") || message.includes("42501")) {
    return "Your account does not have permission to access that record.";
  }
  if (message.includes("hourly contract") || message.includes("active contract")) {
    return "Time can only be recorded against your own active hourly contract.";
  }
  if (message.includes("network") || message.includes("fetch")) {
    return "The connection was interrupted. Check your internet connection and try again.";
  }
  return fallback;
}

/** Picks the domain wording for an ApiError (default: safeMarketplaceError). */
export type ErrorMapper = (error: unknown, fallback?: string) => string;

/** Error thrown by src/api functions; `message` is already member-safe. */
export class ApiError extends Error {
  readonly original: unknown;
  readonly code: string | undefined;
  constructor(cause: unknown, fallback?: string, map: ErrorMapper = safeMarketplaceError) {
    super(map(cause, fallback));
    this.name = "ApiError";
    this.original = cause;
    this.code = cause && typeof cause === "object" && "code" in cause ? String((cause as { code?: unknown }).code ?? "") || undefined : undefined;
  }
}

/** Unwraps a Supabase `{ data, error }` result, throwing a member-safe ApiError. */
export function unwrap<T>(result: { data: T | null; error: unknown }, fallback?: string, map?: ErrorMapper): T {
  if (result.error) throw new ApiError(result.error, fallback, map);
  return result.data as T;
}

/** Member-safe text for anything caught in a screen (ApiError or not). */
export function errorMessage(error: unknown, fallback = GENERIC_ERROR): string {
  if (error instanceof ApiError) return error.message;
  return safeMarketplaceError(error, fallback);
}
