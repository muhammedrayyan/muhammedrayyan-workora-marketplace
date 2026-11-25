import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { matchRoute, pathFromLegacyHash } from "../public/goworkora/routing/site-routes.js";
import { safeLegacyAppHash } from "../public/goworkora/shared/security.js";

const text = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("company teammates are invited, never added directly (QA H-4)", async () => {
  const pages = await text("../public/goworkora/pages/account-pages.js");
  assert.doesNotMatch(pages, /add_company_member_by_email/);
  assert.match(pages, /rpc\("invite_company_member"/);
  assert.match(pages, /rpc\("list_company_invitations"/);
  assert.match(pages, /rpc\("revoke_company_invitation"/);
  assert.match(pages, /rpc\("list_my_company_invitations"\)/);
  assert.match(pages, /rpc\("respond_company_invitation"/);
  // The success message is the same whatever the email belongs to.
  assert.match(pages, /Invitation sent to \$\{email\}\. They’ll join once they accept it\./);
  const migration = await text("../supabase/migrations/20261126120000_company_logo_policies_and_invitations.sql");
  assert.match(migration, /drop policy if exists company_members_insert_manager on public\.company_members;/);
  assert.match(migration, /\(storage\.foldername\(objects\.name\)\)\[1\]/);
  assert.match(migration, /select public\.attach_admin_view_session_guards\(\);\s*$/);
});

test("company invitation notifications open the team page", () => {
  assert.equal(safeLegacyAppHash("#company/members"), "#company/members");
  assert.equal(pathFromLegacyHash("#company/members", "client"), "/app/company/members");
});

test("client and freelancer dashboards count contracts in progress the same way (QA L-9)", async () => {
  const pages = await text("../public/goworkora/pages/account-pages.js");
  assert.match(pages, /const CONTRACTS_IN_PROGRESS = \["pending_funding", "active", "paused", "disputed"\];/);
  assert.equal(pages.match(/\.in\("status", CONTRACTS_IN_PROGRESS\)/g)?.length, 2);
  assert.doesNotMatch(pages, /"Active contracts"/);
});

test("payout settings have one clear entry point (QA L-10)", async () => {
  assert.equal(matchRoute("/app/settings/payouts")?.path, "/app/settings/payouts");
  const pages = await text("../public/goworkora/pages/account-pages.js");
  assert.match(pages, /path === "\/app\/settings\/billing" \|\| path === "\/app\/settings\/payouts"/);
  assert.match(pages, /Set up payouts with Stripe/);
  assert.match(pages, /Payout setup with Stripe isn’t available yet/);
  const freelancer = await text("../public/goworkora/features/freelancer/workspace.js");
  assert.doesNotMatch(freelancer, /\/app\/settings\/billing/);
});

test("account pages render inside the single route <main> (QA L-6)", async () => {
  const pages = await text("../public/goworkora/pages/account-pages.js");
  assert.doesNotMatch(pages, /<main/);
});
