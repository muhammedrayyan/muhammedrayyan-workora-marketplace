import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { clientTransactionFilter, summarizeClientSpend } from "../public/goworkora/features/client/workspace.js";
import { workBoard } from "../public/goworkora/features/contracts/workflow.js";
import { lastWeekStart, timesheetFileName } from "../public/goworkora/shared/timesheet.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("completing a contract or publishing a review can refresh the other party's profile completeness", async () => {
  const sql = await read("supabase/migrations/20261129150000_cross_user_profile_refresh.sql");
  assert.match(sql, /create or replace function public\.profile_submission_gaps\(p_user_id uuid\)/);
  assert.match(sql, /security definer\s+set search_path = ''/);
  // The refresh trigger sets this transaction-local flag; a direct call for somebody else is still refused.
  assert.match(sql, /if auth\.uid\(\) is not null and auth\.uid\(\) <> p_user_id\s+and coalesce\(current_setting\('workora\.allow_profile_completeness', true\), ''\) <> 'on'\s+and not public\.admin_has_permission\('users\.read'\) then\s+raise exception 'Not authorized to read this profile'/);
  assert.match(sql, /revoke all on function public\.profile_submission_gaps\(uuid\) from public, anon;/);
  assert.match(sql, /grant execute on function public\.profile_submission_gaps\(uuid\) to authenticated, service_role;/);
  const trigger = await read("supabase/migrations/20261121203809_profile_review_signup_flow.sql");
  assert.match(trigger, /perform set_config\('workora\.allow_profile_completeness', 'on', true\);/);
});

test("contract state changes notify the other party, not the person who made the change", async () => {
  const sql = await read("supabase/migrations/20261129150100_contract_state_skip_actor_notification.sql");
  assert.match(sql, /create or replace function public\.change_contract_state\(p_contract_id uuid, p_new_status text, p_reason text DEFAULT NULL::text\)/);
  assert.match(sql, /from \(values \(contract_record\.client_user_id\), \(contract_record\.freelancer_user_id\)\) as parties\(participant\)\s+where participant is distinct from caller_id;/);
  // The transition rules are unchanged.
  assert.match(sql, /previous_status = 'active' and p_new_status in \('completed', 'cancelled'\) and \(caller_is_admin or caller_id = contract_record\.client_user_id\)/);
  assert.match(sql, /grant execute on function public\.change_contract_state\(uuid, text, text\) to authenticated, service_role;/);
});

test("client reports include refunds paid back to the client, so spend is net of refunds", async () => {
  const client = "13d197fa-014d-425b-b51c-40e5586fcf14";
  assert.equal(clientTransactionFilter(client), `payer_user_id.eq.${client},and(payee_user_id.eq.${client},transaction_type.eq.refund)`);
  const source = await read("public/goworkora/features/client/workspace.js");
  assert.equal(source.match(/\.or\(clientTransactionFilter\(userId\)\)/g)?.length, 2, "dashboard and reports both read refunds");
  assert.doesNotMatch(source, /\.eq\("payer_user_id", userId\)/);
  assert.deepEqual(summarizeClientSpend([
    { transaction_type: "funding", status: "succeeded", amount_minor: 240000, currency: "AUD" },
    { transaction_type: "funding", status: "succeeded", amount_minor: 150000, currency: "AUD" },
    { transaction_type: "release", status: "succeeded", amount_minor: 150000, currency: "AUD" },
    { transaction_type: "refund", status: "succeeded", amount_minor: 240000, currency: "AUD" },
  ]), [{ currency: "AUD", amountMinor: 150000 }]);
});

test("the freelancer timesheet keeps week totals right on every page and exports every entry", async () => {
  assert.equal(lastWeekStart(new Date("2026-11-29T10:00:00")), "2026-11-16");
  assert.equal(lastWeekStart(new Date("2026-11-23T10:00:00")), "2026-11-16");
  assert.equal(timesheetFileName("Design support retainer (hourly)"), "goworkora-timesheet-design-support-retainer-hourly.csv");
  assert.equal(timesheetFileName(""), "goworkora-timesheet.csv");
  const page = await read("public/goworkora/features/freelancer/workspace.js");
  assert.match(page, /const totals = timesheetTotals\(recent\);/);
  assert.match(page, /\.gte\("work_date", lastWeekStart\(\)\)/);
  assert.match(page, /const rows = await loadAllTimesheetEntries\(context\.supabase, context\.user\.id, contractId\);/);
  assert.doesNotMatch(page, /goworkora-timesheet-page-/);
  assert.match(page, /if \(error\?\.code === "PGRST103"\) return \{ rows: \[\], count: 0 \};/);
  assert.doesNotMatch(page, /toLocaleDateString\(\)\)/, "statements use the same medium date as the rest of the reports");
  const contract = await read("public/goworkora/features/contracts/experience.js");
  assert.match(contract, /download: timesheetFileName\(contract\.title\)/);
});

test("webcam consent copy only says the client asked for photos when the client's setting takes them", async () => {
  const contract = await read("public/goworkora/features/contracts/experience.js");
  assert.match(contract, /\$\{rules\.capture_mode === 'all_displays_webcam' \? 'The client asked for a webcam photo with each screenshot\./);
  assert.match(contract, /You allowed webcam photos earlier\. The client’s current setting takes no webcam photos; turn this off to withdraw your consent\./);
});

test("tasks left open on an approved milestone count as done on the work board", () => {
  const board = workBoard({
    milestones: [
      { id: "m1", status: "released", amount_minor: 150000, due_at: null },
      { id: "m2", status: "cancelled", amount_minor: 200000, due_at: null },
    ],
    tasks: [
      { id: "t1", milestone_id: "m1", status: "in_progress", estimate_hours: 6, sequence: 1 },
      { id: "t2", milestone_id: "m1", status: "todo", estimate_hours: 4, sequence: 2 },
    ],
  });
  assert.equal(board.percent, 100);
  assert.equal(board.tasksDone, 2);
  assert.equal(board.tasksTotal, 2);
  assert.equal(board.tasksInProgress, 0);
  assert.equal(board.estimateHours, 10);
  assert.equal(board.remainingHours, 0);
  assert.equal(board.health, "complete");
});

test("PDF attachments open in a new tab instead of a frame the CSP blocks", async () => {
  const source = await read("public/goworkora/features/messaging/experience.js");
  assert.doesNotMatch(source, /<iframe src="\$\{esc\(preview\.url\)\}"/);
  assert.match(source, /<a class="message-preview-open" href="\$\{esc\(preview\.url\)\}" target="_blank" rel="noopener noreferrer">Open PDF in a new tab<\/a>/);
  const css = await read("public/goworkora/styles/features/qa-flow-fixes.css");
  assert.match(css, /\.message-preview-state \.message-preview-open\{/);
});
