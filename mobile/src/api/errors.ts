// Friendly error messages, ported from the website so members see the same
// wording on every surface:
//   features/jobs/workflow.js        safeMarketplaceError
//   shared/account-restriction.js    ACCOUNT_RESTRICTED_MESSAGE
//   shared/profile-review.js         profileApprovalErrorMessage
// Never show raw database/PostgREST text to members; map it here.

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
  if (/^Your profile|other person/i.test(message) && message.length <= 240 && !/[<>]/.test(message)) return message;
  return "Your profile needs to be approved before you can do this. Profiles are usually reviewed within 2 working days.";
}

export const GENERIC_ERROR = "Something went wrong. Please try again.";

/**
 * Basic port of safeMarketplaceError. Feature phases may add domain rules
 * (copy them from the matching web workflow file) but must keep the order:
 * approval -> restriction -> domain rules -> permission -> network -> fallback.
 */
export function safeMarketplaceError(error: MaybeError | unknown, fallback = GENERIC_ERROR): string {
  const message = messageOf(error);
  const approvalMessage = profileApprovalErrorMessage(error);
  if (approvalMessage) return approvalMessage;
  if (isAccountRestrictionError(message)) return ACCOUNT_RESTRICTED_MESSAGE;
  if (/schema cache|PGRST202/i.test(message)) return "This GoWorkora service is being updated. Pull to refresh and try again.";
  if (/not enough gosparks/i.test(message)) return "You need more GoSparks to submit this proposal. Your draft is still saved.";
  if (/duplicate key|unique constraint|23505/i.test(message)) return "That has already been saved.";
  if (/row-level security|not authorized|permission denied|42501/i.test(message)) return "You do not have permission to perform this action.";
  if (/network|fetch|timed out|timeout|offline/i.test(message)) return "The connection was interrupted. Check your internet connection and try again.";
  return fallback;
}

/** Error thrown by src/api functions; `message` is already member-safe. */
export class ApiError extends Error {
  readonly original: unknown;
  readonly code: string | undefined;
  constructor(cause: unknown, fallback?: string) {
    super(safeMarketplaceError(cause, fallback));
    this.name = "ApiError";
    this.original = cause;
    this.code = cause && typeof cause === "object" && "code" in cause ? String((cause as { code?: unknown }).code ?? "") || undefined : undefined;
  }
}

/** Unwraps a Supabase `{ data, error }` result, throwing a member-safe ApiError. */
export function unwrap<T>(result: { data: T | null; error: unknown }, fallback?: string): T {
  if (result.error) throw new ApiError(result.error, fallback);
  return result.data as T;
}

/** Member-safe text for anything caught in a screen (ApiError or not). */
export function errorMessage(error: unknown, fallback = GENERIC_ERROR): string {
  if (error instanceof ApiError) return error.message;
  return safeMarketplaceError(error, fallback);
}
