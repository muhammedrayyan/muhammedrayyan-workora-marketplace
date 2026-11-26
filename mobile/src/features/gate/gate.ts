// Post-sign-in gate: decides which screen a member sees, mirroring the
// website's loadProfileForUser / signedInDestination (public/goworkora/main.js)
// and profileHasVerifiedActiveAccess. Pure so it can be unit-tested; the
// database still enforces every rule (RLS + RPC checks) on every request.

import type { AccountProfile } from "@/api/types";

export type GateUser = { id: string; email?: string | null; email_confirmed_at?: string | null };

export type GateProfileState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "loaded"; profile: AccountProfile }
  | { status: "missing" }
  | { status: "untrusted" }
  | { status: "error"; message: string };

export type RestrictedReason =
  /** suspended / deactivated by status, or a login lock / full restriction */
  | "suspended"
  | "deactivated"
  | "locked"
  /** pending, or an email that is not verified on the profile or the identity */
  | "not_active"
  /** a profile row the app cannot trust, or a confirmed identity cannot be matched */
  | "profile_recovery";

export type GateDecision =
  | { screen: "not_configured" }
  | { screen: "booting" }
  | { screen: "signed_out" }
  | { screen: "loading" }
  | { screen: "load_error"; message: string }
  | { screen: "role_choice" }
  | { screen: "restricted"; reason: RestrictedReason }
  | { screen: "admin_notice" }
  | { screen: "finish_profile"; role: "client" | "freelancer" }
  | { screen: "workspace"; role: "client" | "freelancer" };

export type GateInput = {
  configured: boolean;
  authReady: boolean;
  user: GateUser | null;
  profile: GateProfileState;
};

/** web: profileHasVerifiedActiveAccess */
export function profileHasVerifiedActiveAccess(profile: AccountProfile | null | undefined, user: GateUser | null | undefined): boolean {
  return Boolean(
    user &&
      profile &&
      profile.account_status === "active" &&
      !profile.access_locked &&
      profile.email_verified_at &&
      user.email_confirmed_at,
  );
}

/** web: the restricted page's accountStatus ("locked" when an active account has a lock). */
export function restrictedReasonFor(profile: AccountProfile): RestrictedReason {
  if (profile.account_status === "deactivated") return "deactivated";
  if (profile.account_status === "suspended") return "suspended";
  if (profile.access_locked) return "locked";
  return "not_active";
}

export function decideGate({ configured, authReady, user, profile }: GateInput): GateDecision {
  if (!configured) return { screen: "not_configured" };
  if (!authReady) return { screen: "booting" };
  if (!user) return { screen: "signed_out" };

  switch (profile.status) {
    case "idle":
    case "loading":
      return { screen: "loading" };
    case "error":
      // The web shows "needs profile recovery" for any failure; on a phone a
      // dropped connection is far more likely, so offer a retry instead.
      return { screen: "load_error", message: profile.message };
    case "missing":
      // Verified, but no account type yet: continue to the role choice.
      return user.email_confirmed_at ? { screen: "role_choice" } : { screen: "restricted", reason: "profile_recovery" };
    case "untrusted":
      return { screen: "restricted", reason: "profile_recovery" };
    case "loaded":
      break;
  }

  const account = profile.profile;
  if (!profileHasVerifiedActiveAccess(account, user)) {
    return { screen: "restricted", reason: restrictedReasonFor(account) };
  }
  if (account.role === "admin") return { screen: "admin_notice" };
  if (!account.onboarding_completed) return { screen: "finish_profile", role: account.role };
  return { screen: "workspace", role: account.role };
}

/**
 * First route segment a decision allows (src/app/<segment>). The root layout
 * redirects whenever the current top segment differs, so a member can never
 * stay on a screen their account state does not allow.
 */
export function gateSegment(decision: GateDecision): string | null {
  switch (decision.screen) {
    case "signed_out":
      return "(auth)";
    case "role_choice":
      return "role-choice";
    case "restricted":
      return "restricted";
    case "admin_notice":
      return "admin-notice";
    case "finish_profile":
      return "finish-profile";
    case "workspace":
      return decision.role;
    default:
      return null;
  }
}

/**
 * Route group for screens both roles open on top of their tabs (conversation,
 * notifications, profile, settings, support): src/app/(shared)/. Only a
 * member the gate lets into their workspace may stay on it.
 */
export const SHARED_SEGMENT = "(shared)";

/** True when the current route (useSegments()) is not where the gate wants the member. */
export function needsRedirect(decision: GateDecision, segments: readonly string[]): boolean {
  const required = gateSegment(decision);
  if (required === null) return false;
  if (decision.screen === "workspace" && segments[0] === SHARED_SEGMENT) return false;
  return segments[0] !== required;
}

/** expo-router path for a decision (the root layout redirects here). */
export function gatePath(decision: GateDecision): string | null {
  switch (decision.screen) {
    case "not_configured":
    case "booting":
    case "loading":
    case "load_error":
      return null; // rendered in place by the root layout, no route change
    case "signed_out":
      return "/sign-in";
    case "role_choice":
      return "/role-choice";
    case "restricted":
      return "/restricted";
    case "admin_notice":
      return "/admin-notice";
    case "finish_profile":
      return "/finish-profile";
    case "workspace":
      return decision.role === "client" ? "/client" : "/freelancer";
  }
}
