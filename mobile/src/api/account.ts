// Account / profile access — the same queries and RPCs as the website's
// loadProfileForUser (public/goworkora/main.js) and role choice
// (features/profile/role-choice.js). The database (RLS + RPC checks) is the
// source of truth; the app only explains the state it returns.

import { supabase } from "@/lib/supabase";

import { ApiError } from "./errors";
import type { AccountAccess, AccountProfile, CompanyInvitationPreview, TrustedRole } from "./types";

const PROFILE_COLUMNS =
  "role, full_name, location, headline, organization, email_verified_at, account_status, onboarding_completed, onboarding_step";
const REVIEW_COLUMNS = "profile_review_status, profile_review_reasons, profile_review_note, profile_review_submitted_at";

const TRUSTED_ROLES = new Set<string>(["client", "freelancer", "admin"]);
export const isTrustedRole = (value: unknown): value is TrustedRole => typeof value === "string" && TRUSTED_ROLES.has(value);

export type ProfileLoad =
  | { kind: "loaded"; profile: AccountProfile }
  /** No profile row yet: a verified email still has to choose an account type. */
  | { kind: "missing" }
  /** A row exists but its role is not one the app trusts: needs support. */
  | { kind: "untrusted" }
  | { kind: "error"; error: ApiError };

export async function loadAccountProfile(userId: string): Promise<ProfileLoad> {
  const { data, error } = await supabase.from("profiles").select(PROFILE_COLUMNS).eq("id", userId).maybeSingle();
  if (error) return { kind: "error", error: new ApiError(error, "We couldn’t load your account. Check your connection and try again.") };
  if (!data) return { kind: "missing" };

  // Optional columns are read separately so an older database never blocks
  // sign-in. Approval state only drives badges; the database enforces locks.
  const [optionalDemo, optionalReview, access] = await Promise.all([
    supabase.from("profiles").select("is_demo").eq("id", userId).maybeSingle(),
    supabase.from("profiles").select(REVIEW_COLUMNS).eq("id", userId).maybeSingle(),
    supabase.rpc("my_account_access"),
  ]);
  const row = data as Record<string, unknown>;
  if (!isTrustedRole(row.role)) return { kind: "untrusted" };

  const profile = { ...row } as AccountProfile;
  profile.is_demo = !optionalDemo.error && (optionalDemo.data as { is_demo?: boolean } | null)?.is_demo === true;
  if (!optionalReview.error && optionalReview.data) Object.assign(profile, optionalReview.data);
  const accessData = access.error ? null : (access.data as AccountAccess | null);
  if (accessData?.locked) {
    profile.access_locked = true;
    profile.lock_ends_at = accessData.lock_ends_at ?? null;
  }
  return { kind: "loaded", profile };
}

/** choose_account_role: accepted once, only for a verified identity without a profile; never assigns admin. */
export async function chooseAccountRole(role: "client" | "freelancer"): Promise<void> {
  const { error } = await supabase.rpc("choose_account_role", { p_role: role });
  if (!error) return;
  const message = /already been chosen/i.test(error.message || "")
    ? "Your account type is already set. Pull to refresh to continue."
    : "We couldn’t save your account type. Check your connection and try again.";
  throw Object.assign(new ApiError(error), { message });
}

export async function previewMyCompanyInvitations(): Promise<CompanyInvitationPreview[]> {
  const { data, error } = await supabase.rpc("preview_my_company_invitations");
  // Invitations are a convenience on the role choice screen: never block it.
  if (error || !Array.isArray(data)) return [];
  return data as CompanyInvitationPreview[];
}

/** Chooses the client account type, then accepts the invitation (web: joinInvitedCompany). */
export async function joinInvitedCompany(invitationId: string): Promise<{ joined: boolean }> {
  const chosen = await supabase.rpc("choose_account_role", { p_role: "client" });
  if (chosen.error) {
    const message = /already been chosen/i.test(chosen.error.message || "")
      ? "Your account type is already set. Pull to refresh to continue."
      : "We couldn’t set up your client account. Check your connection and try again.";
    throw Object.assign(new ApiError(chosen.error), { message });
  }
  const joined = await supabase.rpc("respond_company_invitation", { p_invitation_id: invitationId, p_accept: true });
  return { joined: !joined.error };
}

export async function declineCompanyInvitation(invitationId: string): Promise<void> {
  const { error } = await supabase.rpc("respond_company_invitation", { p_invitation_id: invitationId, p_accept: false });
  if (error) throw Object.assign(new ApiError(error), { message: "We couldn’t decline that invitation. Try again." });
}
