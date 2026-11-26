import type { AccountProfile } from "@/api/types";

import { decideGate, gatePath, needsRedirect, profileHasVerifiedActiveAccess, type GateInput } from "./gate";
import { restrictedAccountCopy } from "./restrictedCopy";

const confirmedUser = { id: "u1", email: "a@b.co", email_confirmed_at: "2026-01-01T00:00:00Z" };

function profile(overrides: Partial<AccountProfile> = {}): AccountProfile {
  return {
    role: "freelancer",
    full_name: "Ada Lovelace",
    location: null,
    headline: "Engineer",
    organization: null,
    email_verified_at: "2026-01-01T00:00:00Z",
    account_status: "active",
    onboarding_completed: true,
    onboarding_step: null,
    ...overrides,
  };
}

function input(overrides: Partial<GateInput> = {}): GateInput {
  return { configured: true, authReady: true, user: confirmedUser, profile: { status: "loaded", profile: profile() }, ...overrides };
}

describe("decideGate", () => {
  it("handles configuration, boot and signed-out states", () => {
    expect(decideGate(input({ configured: false }))).toEqual({ screen: "not_configured" });
    expect(decideGate(input({ authReady: false }))).toEqual({ screen: "booting" });
    expect(decideGate(input({ user: null }))).toEqual({ screen: "signed_out" });
  });

  it("waits for the profile and offers a retry when it fails", () => {
    expect(decideGate(input({ profile: { status: "loading" } }))).toEqual({ screen: "loading" });
    expect(decideGate(input({ profile: { status: "idle" } }))).toEqual({ screen: "loading" });
    expect(decideGate(input({ profile: { status: "error", message: "offline" } }))).toEqual({ screen: "load_error", message: "offline" });
  });

  it("sends a verified email without a profile to the role choice", () => {
    expect(decideGate(input({ profile: { status: "missing" } }))).toEqual({ screen: "role_choice" });
  });

  it("needs recovery for an unconfirmed identity without a profile or an untrusted role", () => {
    expect(decideGate(input({ user: { id: "u1", email_confirmed_at: null }, profile: { status: "missing" } }))).toEqual({
      screen: "restricted",
      reason: "profile_recovery",
    });
    expect(decideGate(input({ profile: { status: "untrusted" } }))).toEqual({ screen: "restricted", reason: "profile_recovery" });
  });

  it.each([
    ["suspended", { account_status: "suspended" }],
    ["deactivated", { account_status: "deactivated" }],
    ["locked", { access_locked: true, lock_ends_at: "2026-12-01T00:00:00Z" }],
    ["not_active", { account_status: "pending" }],
    ["not_active", { email_verified_at: null }],
  ] as const)("restricts %s accounts", (reason, overrides) => {
    expect(decideGate(input({ profile: { status: "loaded", profile: profile(overrides) } }))).toEqual({ screen: "restricted", reason });
  });

  it("restricts when the identity email is not confirmed", () => {
    expect(decideGate(input({ user: { id: "u1", email_confirmed_at: null } }))).toEqual({ screen: "restricted", reason: "not_active" });
  });

  it("restriction wins over the admin notice (web order)", () => {
    expect(decideGate(input({ profile: { status: "loaded", profile: profile({ role: "admin", account_status: "suspended" }) } }))).toEqual({
      screen: "restricted",
      reason: "suspended",
    });
  });

  it("shows admins the website notice even before onboarding", () => {
    expect(decideGate(input({ profile: { status: "loaded", profile: profile({ role: "admin", onboarding_completed: false }) } }))).toEqual({
      screen: "admin_notice",
    });
  });

  it("asks members to finish onboarding, then opens their workspace", () => {
    expect(decideGate(input({ profile: { status: "loaded", profile: profile({ role: "client", onboarding_completed: false }) } }))).toEqual({
      screen: "finish_profile",
      role: "client",
    });
    expect(decideGate(input())).toEqual({ screen: "workspace", role: "freelancer" });
    expect(decideGate(input({ profile: { status: "loaded", profile: profile({ role: "client" }) } }))).toEqual({ screen: "workspace", role: "client" });
  });
});

describe("routing helpers", () => {
  it("maps decisions to routes", () => {
    expect(gatePath({ screen: "signed_out" })).toBe("/sign-in");
    expect(gatePath({ screen: "workspace", role: "client" })).toBe("/client");
    expect(gatePath({ screen: "workspace", role: "freelancer" })).toBe("/freelancer");
    expect(gatePath({ screen: "loading" })).toBeNull();
  });

  it("redirects only when the top segment is not allowed", () => {
    expect(needsRedirect({ screen: "signed_out" }, ["(auth)", "verify"])).toBe(false);
    expect(needsRedirect({ screen: "signed_out" }, ["freelancer"])).toBe(true);
    expect(needsRedirect({ screen: "workspace", role: "client" }, ["client", "jobs"])).toBe(false);
    expect(needsRedirect({ screen: "workspace", role: "client" }, ["freelancer"])).toBe(true);
    expect(needsRedirect({ screen: "workspace", role: "client" }, [])).toBe(true);
    expect(needsRedirect({ screen: "loading" }, [])).toBe(false);
  });

  it("lets only workspace members stay on the shared screens", () => {
    expect(needsRedirect({ screen: "workspace", role: "client" }, ["(shared)", "settings"])).toBe(false);
    expect(needsRedirect({ screen: "workspace", role: "freelancer" }, ["(shared)", "messages", "abc"])).toBe(false);
    expect(needsRedirect({ screen: "finish_profile", role: "freelancer" }, ["(shared)", "settings"])).toBe(true);
    expect(needsRedirect({ screen: "restricted", reason: "suspended" }, ["(shared)", "messages", "abc"])).toBe(true);
    expect(needsRedirect({ screen: "signed_out" }, ["(shared)", "notifications"])).toBe(true);
    expect(needsRedirect({ screen: "role_choice" }, ["(shared)", "profile"])).toBe(true);
  });

  it("matches profileHasVerifiedActiveAccess", () => {
    expect(profileHasVerifiedActiveAccess(profile(), confirmedUser)).toBe(true);
    expect(profileHasVerifiedActiveAccess(profile({ access_locked: true }), confirmedUser)).toBe(false);
    expect(profileHasVerifiedActiveAccess(null, confirmedUser)).toBe(false);
  });
});

describe("restrictedAccountCopy", () => {
  it("uses the website wording", () => {
    expect(restrictedAccountCopy("deactivated").title).toBe("Your account is deactivated.");
    expect(restrictedAccountCopy("locked").status).toBe("Locked");
    expect(restrictedAccountCopy("locked", "2026-12-01T10:00:00Z").status).toMatch(/^Locked until /);
    expect(restrictedAccountCopy("suspended").status).toBe("Suspended");
    expect(restrictedAccountCopy("not_active").status).toBe("Pending verification");
  });
});
