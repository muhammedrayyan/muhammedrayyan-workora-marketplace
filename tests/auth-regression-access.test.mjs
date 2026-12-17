// AUTH REGRESSION (access control, client side). Protected areas: role assignment, role isolation,
// administrator access, MFA, suspended accounts, return-path safety.
//
// The browser is not a security boundary: the database enforces everything (see supabase/tests/auth_regression.sql
// and scripts/auth-e2e.mjs). These tests make sure the app routes people the way the database expects, and that
// nobody can quietly widen who may open a page. Registered in tests/auth-protection-manifest.json.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import test from "node:test";

import { AUTHENTICATED_ROUTES, PUBLIC_ROUTES, matchRoute, safeReturnTo, dashboardPath, postAuthenticationPath } from "../public/goworkora/routing/site-routes.js";
import { adminMfaSnapshot } from "../public/goworkora/features/admin-security/workflow.js";

const SNAPSHOT = new URL("./fixtures/route-access.snapshot.txt", import.meta.url);
const main = readFileSync(new URL("../public/goworkora/main.js", import.meta.url), "utf8");

const accessLines = () => AUTHENTICATED_ROUTES.map((r) => `${r.path} => ${[...r.roles].sort().join("+")}`).sort();

test("route access snapshot: who may open each protected page changes only on purpose", () => {
  const current = `${accessLines().join("\n")}\n`;
  if (process.env.UPDATE_ROUTE_SNAPSHOT === "1") {
    writeFileSync(SNAPSHOT, current);
    return;
  }
  assert.ok(existsSync(SNAPSHOT), "missing snapshot. Run: UPDATE_ROUTE_SNAPSHOT=1 npm run test:auth");
  const expected = readFileSync(SNAPSHOT, "utf8");
  if (expected !== current) {
    const was = new Set(expected.split("\n"));
    const now = new Set(current.split("\n"));
    const added = [...now].filter((l) => !was.has(l));
    const removed = [...was].filter((l) => !now.has(l));
    assert.fail(
      `Role access to a page changed. If this is intended, review it as a security change and run UPDATE_ROUTE_SNAPSHOT=1 npm run test:auth.\n  now:  ${added.join(" | ") || "-"}\n  was:  ${removed.join(" | ") || "-"}`,
    );
  }
  assert.equal(createHash("sha256").update(expected).digest("hex").length, 64);
});

test("role isolation: administrator pages are administrator-only, with no exceptions", () => {
  const adminPaths = AUTHENTICATED_ROUTES.filter((r) => r.path === "/app/admin" || r.path.startsWith("/app/admin/"));
  assert.ok(adminPaths.length >= 40, "the admin console routes are present");
  for (const route of adminPaths) assert.deepEqual([...route.roles], ["admin"], `${route.path} must be admin only`);
});

test("role isolation: a client can never open a freelancer-only page and a freelancer can never open a client-only page", () => {
  for (const route of AUTHENTICATED_ROUTES) {
    const roles = new Set(route.roles);
    if (roles.has("client") && !roles.has("freelancer")) assert.equal(roles.has("freelancer"), false, route.path);
  }
  const clientOnly = ["/app/client", "/app/company", "/app/jobs/new", "/app/saved-talent", "/app/assistant", "/app/briefing"];
  const freelancerOnly = ["/app/freelancer", "/app/saved-jobs", "/app/sparks", "/app/timesheet", "/app/work-diary"];
  for (const path of clientOnly) assert.deepEqual([...matchRoute(path).roles], ["client"], `${path} is client only`);
  for (const path of freelancerOnly) assert.deepEqual([...matchRoute(path).roles], ["freelancer"], `${path} is freelancer only`);
});

test("role isolation: money pages are limited to the parties and administrators", () => {
  assert.deepEqual([...matchRoute("/app/payments").roles].sort(), ["admin", "client"]);
  assert.deepEqual([...matchRoute("/app/earnings").roles].sort(), ["admin", "freelancer"]);
});

test("every protected route names at least one known role and no route is both public and protected", () => {
  const publicPaths = new Set(PUBLIC_ROUTES.map((r) => r.path));
  for (const route of AUTHENTICATED_ROUTES) {
    assert.ok(route.roles.length > 0, `${route.path} names no role`);
    for (const role of route.roles) assert.ok(["client", "freelancer", "admin"].includes(role), `${route.path}: unknown role ${role}`);
    assert.equal(publicPaths.has(route.path), false, `${route.path} is listed as public and protected`);
  }
});

test("each completed role lands on its own dashboard and nobody lands on another role's", () => {
  assert.equal(dashboardPath("client"), "/app/client");
  assert.equal(dashboardPath("freelancer"), "/app/freelancer");
  assert.match(dashboardPath("admin"), /^\/app\/admin/);
  assert.notEqual(postAuthenticationPath("client", true), postAuthenticationPath("freelancer", true));
});

test("return paths cannot send a signed-in user off-site or to a page that does not exist", () => {
  for (const hostile of ["https://evil.example/app", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/app/does-not-exist", { not: "a string" }, null]) {
    assert.equal(safeReturnTo(hostile), "/app", `rejected: ${JSON.stringify(hostile)}`);
  }
  assert.equal(safeReturnTo("/app/messages"), "/app/messages");
  assert.equal(safeReturnTo(""), "/", "an empty path means the home page, which is same-site and public");
});

test("suspended, locked and unverified accounts are refused by the shipped access gate", () => {
  // Evaluate the real function from main.js, not a copy, so a change to it is tested.
  const source = main.match(/const profileHasVerifiedActiveAccess=\(profile=currentProfile,user=currentUser\)=>Boolean\([\s\S]*?\n\s*\);/)?.[0];
  assert.ok(source, "profileHasVerifiedActiveAccess is still defined in main.js");
  const gate = new Function(`let currentProfile=null,currentUser=null;${source};return profileHasVerifiedActiveAccess;`)();
  const user = { email_confirmed_at: "2026-01-01" };
  const good = { account_status: "active", access_locked: false, email_verified_at: "2026-01-01" };
  assert.equal(gate(good, user), true);
  assert.equal(gate({ ...good, account_status: "suspended" }, user), false, "suspended");
  assert.equal(gate({ ...good, account_status: "deactivated" }, user), false, "deactivated");
  assert.equal(gate({ ...good, account_status: "pending" }, user), false, "pending");
  assert.equal(gate({ ...good, access_locked: true }, user), false, "locked");
  assert.equal(gate({ ...good, email_verified_at: null }, user), false, "profile email unverified");
  assert.equal(gate(good, { email_confirmed_at: null }), false, "auth email unverified");
  assert.equal(gate(good, null), false, "no user");
  assert.equal(gate(null, user), false, "no profile");
});

test("the router sends restricted accounts to the restricted page and keeps them off protected pages", () => {
  assert.match(main, /if\(!profileHasVerifiedActiveAccess\(\)&&!accountStateSafe\)\{navigateCanonical\(\['suspended','deactivated'\]\.includes\(currentProfile\?\.account_status\)\|\|currentProfile\?\.access_locked\?'\/app\/restricted':'\/app\/access-denied',true\);return\}/);
});

test("administrator access: the router blocks non-admins from /app/admin and demands two-step for admins", () => {
  assert.match(main, /if\(match\.pathname\.startsWith\('\/app\/admin'\)&&role!=='admin'\)\{[\s\S]*?record_admin_access_attempt[\s\S]*?renderAccessDenied\(\);\s*return\s*\}/);
  assert.match(main, /if\(!snapshot\?\.hasAal2\)\{[\s\S]*?navigateCanonical\(adminSecurityDestination\(current\),true\);\s*return\s*\}/);
  assert.match(main, /if\(!accountStateSafe&&\(!role\|\|!match\.roles\.includes\(role\)\)\)\{renderAccessDenied\(\);return\}/);
});

test("MFA: only an authenticator (TOTP) session at level aal2 counts, and recent verification expires", () => {
  const now = Date.now();
  const factor = [{ id: "f1", factor_type: "totp", status: "verified" }];
  const sec = (ms) => Math.floor((now - ms) / 1000);
  const aal1 = adminMfaSnapshot({ currentLevel: "aal1", nextLevel: "aal2", currentAuthenticationMethods: [{ method: "otp", timestamp: sec(1000) }] }, factor, now);
  assert.equal(aal1.hasAal2, false, "an email code alone is never enough for an administrator");
  const emailOnly = adminMfaSnapshot({ currentLevel: "aal2", currentAuthenticationMethods: [{ method: "otp", timestamp: sec(1000) }] }, factor, now);
  assert.equal(emailOnly.hasAal2, false, "aal2 without a TOTP method is rejected");
  const fresh = adminMfaSnapshot({ currentLevel: "aal2", currentAuthenticationMethods: [{ method: "totp", timestamp: sec(60_000) }] }, factor, now);
  assert.equal(fresh.hasAal2, true);
  assert.equal(fresh.isRecent, true, "a TOTP check one minute ago is recent");
  const stale = adminMfaSnapshot({ currentLevel: "aal2", currentAuthenticationMethods: [{ method: "totp", timestamp: sec(30 * 60_000) }] }, factor, now);
  assert.equal(stale.hasAal2, true);
  assert.equal(stale.isRecent, false, "a TOTP check half an hour ago is not recent enough for risky actions");
  const future = adminMfaSnapshot({ currentLevel: "aal2", currentAuthenticationMethods: [{ method: "totp", timestamp: sec(-3600_000) }] }, factor, now);
  assert.equal(future.isRecent, false, "a timestamp in the future is not trusted");
});

test("administrator accounts can be created only by the server-side provisioning script, never from the browser", () => {
  const files = ["main.js", "features/auth/flow.js", "pages/account-pages.js"].map((f) => readFileSync(new URL(`../public/goworkora/${f}`, import.meta.url), "utf8")).join("\n");
  assert.doesNotMatch(files, /choose_account_role[^)]*admin|role\s*:\s*["']admin["']\s*}/i, "no browser path assigns the admin role");
  const script = readFileSync(new URL("../scripts/provision-admin.mjs", import.meta.url), "utf8");
  assert.match(script, /SUPABASE_SERVICE_ROLE_KEY|service[_-]?role/i, "provisioning uses the server-side key");
});

test("Edge Functions that skip login checks are exactly the known public set, so none becomes public by accident", () => {
  const config = readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8");
  const open = [...config.matchAll(/\[functions\.([a-z0-9-]+)\][^\[]*?verify_jwt\s*=\s*false/g)].map((m) => m[1]).sort();
  // Each of these authenticates another way: a Stripe signature, a worker secret, or an in-function check (see docs/security-rules.md).
  const expected = ["client-briefing", "merch-checkout", "milestone-auto-release", "notification-email-worker", "notification-push-worker", "public-page-actions", "stripe-webhook"];
  assert.deepEqual(open, expected, "A function was made public or removed from the public list. Review its authentication, then update this list on purpose.");
});
