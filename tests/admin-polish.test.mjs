import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { goSparksLabel, NON_WORK_QUEUES } from "../public/goworkora/features/admin-control/workflow.js";
import { renderTriageBoard } from "../public/goworkora/features/admin-control/operations.js";
import { reasonDialogMarkup } from "../public/goworkora/features/admin-control/reason-dialog.js";
import { notificationCategory } from "../public/goworkora/features/messaging/workflow.js";

const esc = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

async function source(path) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("N-1: the Today headline counts work items, delivery health is separate", () => {
  assert.ok(NON_WORK_QUEUES.has("delivery"));
  const html = renderTriageBoard({ queues: [
    { key: "approvals", count: 3, overdue: 1, items: [] },
    { key: "support", count: 2, overdue: 0, items: [] },
    { key: "delivery", count: 521, overdue: 1, stalled: true, waiting: 521, failed: 0, items: [] },
  ] }, esc);
  assert.match(html, /<strong>5<\/strong><span>work items need attention<\/span>/);
  assert.match(html, /1 overdue/);
  assert.match(html, /Email delivery stalled · 521 waiting/);
  const healthy = renderTriageBoard({ queues: [{ key: "delivery", count: 0, overdue: 0, items: [] }] }, esc);
  assert.match(healthy, /Email delivery healthy/);
});

test("N-2: the requester of a high-value credit cannot approve it", async () => {
  const experience = await source("../public/goworkora/features/admin-control/experience.js");
  assert.match(experience, /request\.requested_by_user_id === currentUserId \? '<small class="admin-waiting-note">Waiting for another administrator<\/small>'/);
  assert.match(experience, /renderCredits\(view\.payload, route, permissions, esc, context\.user_id\)/);
});

test("N-4: GoSparks are singular or plural and a lifted restriction is not a payment", () => {
  assert.equal(goSparksLabel(1), "1 GoSpark");
  assert.equal(goSparksLabel(10), "10 GoSparks");
  assert.equal(goSparksLabel(1200), "1,200 GoSparks");
  assert.equal(notificationCategory("account_restriction_lifted"), "GoWorkora");
  assert.equal(notificationCategory("account_restriction_released"), "Payments", "the old type name was the problem");
});

test("N-9: hiding a reported job can resolve the report in the same step", async () => {
  const markup = reasonDialogMarkup({ title: "Hide", checkbox: { label: "Also resolve this report", checked: true } });
  assert.match(markup, /<input type="checkbox" id="admin-reason-dialog-check" checked> Also resolve this report/);
  const reports = await source("../public/goworkora/features/admin-control/safety-reports.js");
  assert.match(reports, /checkbox: canResolve \? \{ label: 'Also resolve this report/);
  assert.match(reports, /p_status: 'triaged'[\s\S]*p_status: 'resolved'/);
});

test("the polish migration fixes wording and converts legacy deactivations", async () => {
  const migration = await source("../supabase/migrations/20261126250000_admin_polish.sql");
  assert.match(migration, /when new\.job_id is not null and new\.reported_user_id is not null then 'client'/);
  assert.match(migration, /'account_restriction_lifted'/);
  assert.match(migration, /' were' else ' was'/);
  assert.match(migration, /set account_status = 'deactivated'/);
  assert.match(migration, /request\.request_type in \('deactivation', 'deletion'\)/);
  assert.match(migration, /restriction\.scope = 'full_account'/);
  assert.match(migration.trim(), /select public\.attach_admin_view_session_guards\(\);$/);
});
