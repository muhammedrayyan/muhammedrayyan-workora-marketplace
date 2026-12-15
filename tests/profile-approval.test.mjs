import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  isProfileApprovalError,
  profileApprovalErrorMessage,
  profileReviewState,
  reviewBadgeMarkup,
  reviewBannerMarkup,
  submissionGapLabels,
} from "../public/goworkora/shared/profile-review.js";
import { safeContractError } from "../public/goworkora/features/contracts/workflow.js";
import { safeMarketplaceError } from "../public/goworkora/features/jobs/workflow.js";
import { safeMessagingError } from "../public/goworkora/features/messaging/workflow.js";
import { safePaymentError } from "../public/goworkora/features/payments/workflow.js";
import { safeTalentError } from "../public/goworkora/features/talent/workflow.js";
import { ADMIN_SECTIONS, canOpenAdminSection, parseAdminControlRoute } from "../public/goworkora/features/admin-control/workflow.js";
import { matchRoute } from "../public/goworkora/routing/site-routes.js";
import { readShellSource } from "./shell-source.mjs";

const esc = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const text = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("approval state is read from the review status, never from account status", () => {
  assert.deepEqual(profileReviewState({ role: "freelancer", account_status: "active", profile_review_status: "pending" }), { status: "pending", locked: true, badge: "Profile approval pending" });
  assert.equal(profileReviewState({ role: "client", profile_review_status: "approved" }).locked, false);
  assert.equal(profileReviewState({ role: "client", profile_review_status: "changes_requested" }).badge, "Changes requested");
  assert.equal(profileReviewState({ role: "client", profile_review_status: "rejected" }).badge, "Not approved");
  assert.equal(profileReviewState({ role: "admin", profile_review_status: "draft" }).locked, false, "administrators never need approval");
  assert.equal(profileReviewState({ role: "freelancer" }).badge, null, "an unreadable status shows no badge");
});

test("the workspace badge appears only while a profile is not approved", () => {
  assert.equal(reviewBadgeMarkup({ role: "freelancer", profile_review_status: "approved" }, esc), "");
  const pending = reviewBadgeMarkup({ role: "freelancer", profile_review_status: "pending" }, esc);
  assert.match(pending, /Profile approval pending/);
  assert.match(pending, /data-route="\/app\/freelancer"/);
  assert.match(reviewBadgeMarkup({ role: "client", profile_review_status: "changes_requested" }, esc), /data-route="\/app\/profile\/edit"/);
});

test("the dashboard banner explains each approval state in plain words", () => {
  const pending = reviewBannerMarkup({ role: "client", profile_review_status: "pending" }, esc);
  assert.match(pending, /usually reviewed within 2 working days/);
  assert.match(pending, /What you can do now/);
  assert.match(pending, /After approval/);
  assert.match(pending, /Publish tasks/);

  const changes = reviewBannerMarkup({ role: "freelancer", profile_review_status: "changes_requested", profile_review_reasons: ["photo", "contact_details"], profile_review_note: "Use a <clear> photo." }, esc);
  assert.match(changes, /Profile photo/);
  assert.match(changes, /Contact details in profile/);
  assert.match(changes, /Use a &lt;clear&gt; photo\./, "notes are escaped");
  assert.match(changes, /Fix and resubmit/);

  const rejected = reviewBannerMarkup({ role: "freelancer", profile_review_status: "rejected", profile_review_reasons: ["misleading"] }, esc);
  assert.match(rejected, /was not approved/);
  assert.match(rejected, /Contact support/);
  assert.doesNotMatch(rejected, /resubmit/i);

  assert.equal(reviewBannerMarkup({ role: "freelancer", profile_review_status: "approved" }, esc), "");
});

test("database approval locks reach members as friendly messages in every feature", () => {
  const error = { code: "42501", message: "Your profile needs to be approved before you can submit proposals. Profiles are usually reviewed within 2 working days.", hint: "profile_approval_required" };
  for (const mapper of [safeMarketplaceError, safeContractError, safeMessagingError, safePaymentError, safeTalentError]) {
    assert.equal(mapper(error), error.message, mapper.name);
  }
  assert.equal(isProfileApprovalError("Your profile was not approved, so you can't publish jobs."), true);
  assert.equal(profileApprovalErrorMessage({ message: "permission denied for table jobs" }), null);
  assert.deepEqual(submissionGapLabels("photo,bio_contact_details"), ["Profile photo", "Bio without contact details"]);
});

test("administrators review profiles in a permission-gated Approvals section", () => {
  const section = ADMIN_SECTIONS.find((item) => item.key === "approvals");
  assert.deepEqual({ group: section.group, permission: section.permission, label: section.label }, { group: "people", permission: "users.review", label: "Approvals" });
  assert.equal(canOpenAdminSection("approvals", ["users.read"]), false);
  assert.equal(canOpenAdminSection("approvals", ["users.review"]), true);
  const route = parseAdminControlRoute("#admin/approvals?status=changes_requested&role=client");
  assert.equal(route.section, "approvals");
  assert.equal(route.status, "changes_requested");
  assert.equal(route.role, "client");
  assert.equal(parseAdminControlRoute("#admin/approvals?role=admin").role, null);
  assert.ok(matchRoute("/app/admin/approvals"));
  assert.ok(matchRoute("/app/admin/approvals/0f0f0f0f-0000-4000-8000-000000000001"));
});

test("the admin queue calls the review RPCs and offers every decision", async () => {
  const source = await text("../public/goworkora/features/admin-control/experience.js");
  for (const rpc of ["admin_profile_review_queue", "admin_profile_review_detail", "admin_review_profile"]) assert.match(source, new RegExp(rpc));
  assert.match(source, /'approve'/);
  assert.match(source, /'request_changes'/);
  assert.match(source, /'reject'/);
  assert.match(source, /onHighRisk\(async \(\) => \{\s*resultData\(await supabase\.rpc\('admin_review_profile'/);
  assert.match(source, /Contact details in profile text/);
  assert.match(source, /pending_approvals/);
});

test("sign-up has one email entry and the role is chosen only after verification", async () => {
  const shell = await readShellSource();
  assert.match(shell, /Continue with email/);
  for (const retired of ["role-form", "details-form", "profile-form", "create-account-from-login", "restart-signup", "buildSignupMetadata"]) {
    assert.doesNotMatch(shell, new RegExp(retired), retired);
  }
  assert.match(shell, /supabase\.rpc\('choose_account_role',\{p_role:role\}\)/);
  assert.match(shell, /needsRoleChoice\(\)/);
  const roleChoice = await text("../public/goworkora/features/profile/role-choice.js");
  assert.doesNotMatch(roleChoice, /value="admin"/);
});

test("review status is guarded and enforced in the database, not only in the browser", async () => {
  const [schema, flow, locks, admin] = await Promise.all([
    text("../supabase/migrations/20261121203726_profile_review_schema.sql"),
    text("../supabase/migrations/20261121203809_profile_review_signup_flow.sql"),
    text("../supabase/migrations/20261121204028_profile_approval_locks.sql"),
    text("../supabase/migrations/20261121204549_admin_profile_review.sql"),
  ]);
  assert.match(schema, /coalesce\(current_setting\('workora\.allow_profile_review', true\), ''\) = 'on'/);
  assert.match(schema, /'users\.review'/);
  assert.match(schema, /onboarding_completed\)\)/);
  assert.match(flow, /requested_role not in \('client', 'freelancer'\)/);
  assert.match(flow, /email_confirmed_at is null/);
  for (const table of ["jobs", "proposals", "job_invitations", "proposal_offers", "contracts", "payment_transactions"]) {
    assert.match(locks, new RegExp(`'${table}'`));
  }
  assert.match(locks, /profile\.profile_review_status = 'approved'/);
  assert.match(admin, /require_admin_permission\('users\.review', true\)/);
  assert.match(admin, /append_admin_action/);
  assert.match(admin, /insert into public\.notifications/);
  for (const sql of [schema, flow, locks, admin]) assert.doesNotMatch(sql, /security definer\s*\n(?!set search_path = '')/i);
});
