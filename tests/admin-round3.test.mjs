import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { normalizeAuthenticatorCode, stepUpDialogMarkup } from "../public/goworkora/features/admin-control/step-up-dialog.js";
import { TRIAGE_QUEUES } from "../public/goworkora/features/admin-control/workflow.js";
import { renderTriageBoard, renderUser360 } from "../public/goworkora/features/admin-control/operations.js";

const esc = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

async function source(path) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("an interrupted action asks for the code in place instead of leaving the page", async () => {
  assert.equal(normalizeAuthenticatorCode("123 456"), "123456");
  assert.equal(normalizeAuthenticatorCode("12345"), "");
  const markup = stepUpDialogMarkup({ windowMinutes: 30 });
  assert.match(markup, /<label for="admin-step-up-code">Authenticator code<\/label>/);
  assert.match(markup, /autocomplete="one-time-code"/);
  assert.match(markup, /30 minutes/);
  assert.match(markup, /Your work on this page is kept/);
  const trust = await source("../public/goworkora/features/trust-admin/experience.js");
  const runner = trust.slice(trust.indexOf("async function runHighRiskAdminAction"), trust.indexOf("function bindDisputeDetail"));
  assert.match(runner, /verifyAdminInPlace\(needed\)/);
  assert.ok(runner.indexOf("verifyAdminInPlace") < runner.indexOf("pendingHighRiskAction = {"), "in-place verification comes before the security-page fallback");
  assert.match(runner, /if \(verified === false\) return;/, "cancelling keeps the page and its form as they are");
  assert.match(trust, /challengeAndVerify\(\{ factorId, code \}\)/);
  assert.match(trust, /record_admin_mfa_verification/);
  assert.match(trust, /error: pendingAdminError/, "an error survives the remount after a fresh code");
  assert.doesNotMatch(trust, /sessionStorage\.setItem\([^)]*code/i, "codes are never stored");
});

test("the Today board labels disputes and payment problems precisely", () => {
  const disputes = TRIAGE_QUEUES.find((queue) => queue.key === "disputes");
  assert.equal(disputes.label, "Disputes awaiting a decision");
  const html = renderTriageBoard({ queues: [{ key: "payments", count: 3, overdue: 3, stuck: 2, failed: 1, items: [] }] }, esc);
  assert.match(html, /2 stuck in processing/);
  assert.match(html, /1 failed/);
  assert.match(html, /3 failed or stuck over 1 hour/);
});

test("overview and Today use different words for different dispute counts", async () => {
  const experience = await source("../public/goworkora/features/admin-control/experience.js");
  assert.match(experience, /open_disputes: 'Disputes not yet closed \(incl\. resolved\)'/);
});

test("suspend and reinstate say the member is told, with an optional message", () => {
  const html = renderUser360({
    profile: { id: "cad957bb-09c4-42be-8499-132b38a9b508", name: "Sam", email: "s@example.com", role: "client", account_status: "active", review_status: "approved" },
    counts: {}, capabilities: { restrict: true },
  }, [], esc);
  assert.match(html, /name="member_message"/);
  assert.match(html, /the internal reason is not shared/);
});

test("the resubmission panel explains itself without a confusing date", async () => {
  const review = await source("../public/goworkora/features/admin-control/review-detail.js");
  assert.match(review, /Changes are shown after the first review decision\./);
  assert.doesNotMatch(review, /26 November 2026/);
});

test("the outbox fits a phone screen and its table scrolls on its own", async () => {
  const css = await source("../public/goworkora/styles/features/admin-control.css");
  assert.match(css, /\.admin-delivery \{ grid-template-columns: minmax\(0, 1fr\); min-width: 0;/);
  assert.match(css, /\.admin-delivery \.admin-approval-tabs \{ display: flex; flex-wrap: wrap;/);
  const delivery = await source("../public/goworkora/features/admin-control/delivery.js");
  assert.match(delivery, /class="admin-table-wrap" tabindex="0" role="region"/);
});

test("the round-3 migration keeps the strict window for suspension", async () => {
  const migration = await source("../supabase/migrations/20261126160000_admin_round3_followups.sql");
  assert.match(migration, /perform public\.require_admin_permission\('users\.restrict', true\);/);
  assert.match(migration, /interval '1 hour'/);
  assert.match(migration, /The internal reason is never included|internal reason is never/i);
  assert.match(migration.trim(), /select public\.attach_admin_view_session_guards\(\);$/);
  assert.doesNotMatch(migration, /drop function/i, "the original signature is kept, not dropped");
});
