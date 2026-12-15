import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  REVIEW_SLA_WORKING_DAYS,
  SECTION_STATUS_OPTIONS,
  TRIAGE_QUEUES,
  activityArea,
  activityChanges,
  activityPhrase,
  groupActivityByDay,
  orderTriageQueues,
  reviewSlaState,
  rowIdentity,
  validateAdminNote,
  validateAdminNotice,
  waitingLabel,
  workingDaysBetween,
} from "../public/goworkora/features/admin-control/workflow.js";
import {
  activityRouteParams,
  renderActivityFeed,
  renderReviewStats,
  renderTriageBoard,
  renderUser360,
  reviewSlaBadge,
} from "../public/goworkora/features/admin-control/operations.js";

const esc = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const USER = "cad957bb-09c4-42be-8499-132b38a9b508";
const OTHER = "0d1b9a52-6f0e-4c39-9a3e-2b8f7f0c1d11";
const migrationPath = "../supabase/migrations/20261126100000_admin_operations_console.sql";

async function source(path) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("working days skip weekends and match the database helper", () => {
  // 2026-11-23 is a Monday.
  assert.equal(workingDaysBetween("2026-11-23T09:00:00Z", "2026-11-23T17:00:00Z"), 0);
  assert.equal(workingDaysBetween("2026-11-23T09:00:00Z", "2026-11-25T08:00:00Z"), 2);
  assert.equal(workingDaysBetween("2026-11-27T09:00:00Z", "2026-11-30T09:00:00Z"), 1, "Friday to Monday is one working day");
  assert.equal(workingDaysBetween("2026-11-28T09:00:00Z", "2026-11-29T09:00:00Z"), 0, "a weekend adds nothing");
  assert.equal(workingDaysBetween("2026-11-25T09:00:00Z", "2026-11-23T09:00:00Z"), 0, "the future never counts");
  assert.equal(workingDaysBetween(null), 0);
});

test("profile review SLA turns due on day two and overdue after two working days", () => {
  assert.equal(REVIEW_SLA_WORKING_DAYS, 2);
  const monday = "2026-11-23T10:00:00Z";
  assert.equal(reviewSlaState(monday, new Date("2026-11-24T10:00:00Z")), "on_time");
  assert.equal(reviewSlaState(monday, new Date("2026-11-25T10:00:00Z")), "due_today");
  assert.equal(reviewSlaState(monday, new Date("2026-11-26T10:00:00Z")), "overdue");
  // Submitted Friday: Monday and Tuesday are the two working days.
  assert.equal(reviewSlaState("2026-11-27T16:00:00Z", new Date("2026-12-01T10:00:00Z")), "due_today");
  assert.equal(reviewSlaState(null), "on_time");

  const badge = reviewSlaBadge({ status: "pending", submitted_at: monday }, esc, new Date("2026-11-27T10:00:00Z"));
  assert.match(badge, /admin-status negative[^>]*>Overdue/);
  assert.match(badge, /Waiting 4 days/);
  assert.equal(reviewSlaBadge({ status: "approved", submitted_at: monday }, esc), "");
});

test("waiting labels stay short and readable", () => {
  const now = new Date("2026-11-25T12:00:00Z");
  assert.equal(waitingLabel("2026-11-25T11:59:50Z", now), "1 min");
  assert.equal(waitingLabel("2026-11-25T11:15:00Z", now), "45 min");
  assert.equal(waitingLabel("2026-11-25T07:00:00Z", now), "5 h");
  assert.equal(waitingLabel("2026-11-22T12:00:00Z", now), "3 days");
  assert.equal(waitingLabel(null, now), "—");
});

test("today queues put overdue work first and hide queues the role cannot see", () => {
  const ordered = orderTriageQueues([
    { key: "support", count: 0, overdue: 0 },
    { key: "contracts", count: 2, overdue: 0 },
    { key: "approvals", count: 3, overdue: 1 },
    { key: "unknown-queue", count: 9, overdue: 9 },
  ]);
  assert.deepEqual(ordered.map((entry) => entry.definition.key), ["approvals", "contracts", "support"]);
  assert.equal(new Set(TRIAGE_QUEUES.map((queue) => queue.key)).size, TRIAGE_QUEUES.length);
  for (const queue of TRIAGE_QUEUES) assert.match(queue.link({ id: USER, ref: "TR-1", title: "x" }), /^\/app\/admin\//);
});

test("the today board links each item to its record and escapes member text", () => {
  const html = renderTriageBoard({
    new_today: 2,
    new_week: 5,
    queues: [
      { key: "approvals", count: 1, overdue: 1, oldest_at: "2026-11-20T10:00:00Z", items: [{ id: USER, title: "<b>Ada</b>", subtitle: "Freelancer", since: "2026-11-20T10:00:00Z", overdue: true }] },
      { key: "disputes", count: 0, overdue: 0, items: [] },
    ],
  }, esc, new Date("2026-11-25T10:00:00Z"));
  assert.match(html, new RegExp(`/app/admin/approvals/${USER}`));
  assert.match(html, /&lt;b&gt;Ada&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>Ada<\/b>/);
  assert.match(html, /1 over 2 working days/);
  // Empty queues share one "All clear" row instead of a card each.
  assert.match(html, /<div class="admin-clear-row"[^>]*><span class="admin-clear-label">All clear<\/span><a class="admin-clear-chip" href="\/app\/admin\/disputes"[^>]*>Disputes awaiting a decision<\/a>/);
  assert.doesNotMatch(html, /aria-labelledby="triage-disputes"/);
  assert.match(html, /id="admin-user-finder"/);
  assert.match(html, /<label for="admin-user-finder-input">Find a user<\/label>/);
  assert.match(html, /1 overdue/);
});

test("each queue card previews three items and says how many more wait in the queue", () => {
  const items = Array.from({ length: 5 }, (_, index) => ({ id: USER, title: `Person ${index}`, subtitle: "Client", since: "2026-11-20T10:00:00Z" }));
  const html = renderTriageBoard({ queues: [{ key: "approvals", count: 9, overdue: 0, items }] }, esc, new Date("2026-11-25T10:00:00Z"));
  assert.equal((html.match(/<li>/g) || []).length, 3);
  assert.match(html, /6 more in the queue/);
});

test("approvals stats summarise the queue", () => {
  const html = renderReviewStats({ pending: 4, overdue: 2, due_today: 1, oldest_at: "2026-11-20T10:00:00Z" }, esc, new Date("2026-11-25T10:00:00Z"));
  assert.match(html, /is-overdue/);
  assert.match(html, /over 2 working days/);
  assert.match(html, /5 days/);
  assert.equal(renderReviewStats(null, esc), "");
});

const baseDetail = {
  profile: {
    id: USER, name: "Sam Client", email: "sam@example.com", role: "client", account_status: "active",
    review_status: "pending", review_submitted_at: "2026-11-20T10:00:00Z", created_at: "2026-11-01T10:00:00Z",
  },
  counts: { contracts: 1, active_contracts: 1, jobs: 1 },
  contracts: [{ id: OTHER, title: "Logo", status: "active", side: "client", counterpart_id: OTHER, counterpart_name: "Fran", contract_type: "fixed" }],
  jobs: [{ id: OTHER, title: "Need a logo", status: "published", created_at: "2026-11-02T10:00:00Z" }],
  payments: null,
  support: null,
  disputes: null,
  notes: [{ id: OTHER, body: "Called <them>", author_name: "Ops", created_at: "2026-11-24T10:00:00Z" }],
  audit: null,
  audit_locked: false,
  capabilities: {},
};

test("user 360 shows only the blocks and actions the role allows", () => {
  const readOnly = renderUser360(baseDetail, ["users.read"], esc);
  assert.match(readOnly, /Recent contracts/);
  assert.match(readOnly, /Recent tasks/);
  assert.match(readOnly, new RegExp(`/app/admin/users/${OTHER}`), "the counterpart links to their own 360");
  assert.match(readOnly, /Called &lt;them&gt;/);
  assert.doesNotMatch(readOnly, /Recent payments|Support requests|Disputes and reports/);
  assert.doesNotMatch(readOnly, /admin-360-access|admin-360-notice|admin-360-sparks|admin-note-form/);

  const full = renderUser360({
    ...baseDetail,
    payments: [], support: [], disputes: [], reports: [], audit: [],
    capabilities: { review: true, restrict: true, view_as: true, notes: true, notify: true, credits: true, audit: true },
  }, ["users.read"], esc);
  assert.match(full, /id="admin-360-access" data-access-status="suspended"/);
  assert.match(full, /id="admin-360-notice"/);
  assert.doesNotMatch(full, /admin-360-sparks/, "Sparks are only offered for freelancers");
  assert.match(full, /admin-note-form/);
  assert.match(full, /Review profile now/);
  assert.match(full, /\/app\/admin\/view-as\?role=client&amp;q=sam%40example\.com/);
  assert.match(full, new RegExp(`/app/admin/audit\\?user=${USER}`));
  assert.match(full, /Recent payments/);

  const suspendedFreelancer = renderUser360({
    ...baseDetail,
    profile: { ...baseDetail.profile, role: "freelancer", account_status: "suspended" },
    gosparks: { balance: 12 },
    capabilities: { restrict: true, credits: true },
  }, [], esc);
  assert.match(suspendedFreelancer, /data-access-status="active"/);
  assert.match(suspendedFreelancer, /id="admin-360-sparks"/);
  assert.match(suspendedFreelancer, /<strong>12<\/strong><span>Sparks<\/span>/);

  const locked = renderUser360({ ...baseDetail, audit_locked: true }, [], esc);
  assert.match(locked, /id="admin-360-unlock-audit"/);
  assert.match(renderUser360({}, [], esc), /User unavailable/);
});

test("activity phrases and changes read as plain English", () => {
  assert.equal(activityPhrase("user.suspended"), "suspended the account of");
  assert.equal(activityPhrase("note.added"), "added an internal note about");
  assert.equal(activityPhrase("support.assigned"), "assigned · support");
  assert.equal(activityArea("profile.review_approved"), "Approvals");
  assert.deepEqual(activityChanges({ account_status: "active", updated_at: 1 }, { account_status: "suspended", updated_at: 2 }),
    [{ key: "account_status", before: "active", after: "suspended" }]);
  assert.deepEqual(activityChanges(null, null), []);
  const groups = groupActivityByDay([
    { created_at: "2026-11-25T09:00:00" },
    { created_at: "2026-11-25T08:00:00" },
    { created_at: "2026-11-24T08:00:00" },
    { created_at: "2026-11-20T08:00:00" },
  ], new Date("2026-11-25T12:00:00"));
  assert.deepEqual(groups.map((group) => [group.label, group.rows.length]).slice(0, 2), [["Today", 2], ["Yesterday", 1]]);
  assert.equal(groups.length, 3);
});

test("the activity feed renders names, reasons and safe filters", () => {
  const route = { query: "", page: 1, params: { area: "user", user: USER } };
  assert.deepEqual(activityRouteParams(route), { area: "user", user: USER });
  assert.deepEqual(activityRouteParams({ params: { area: "drop table", user: "not-a-uuid" } }), { area: null, user: null });
  const html = renderActivityFeed({
    total: 1,
    areas: [{ area: "user", count: 1 }],
    rows: [{
      id: OTHER, created_at: "2026-11-25T09:00:00Z", action_type: "user.suspended", actor_user_id: OTHER, actor_name: "Ops Admin",
      target_user_id: USER, target_name: "Sam <Client>", reason: "Repeated off-platform payment requests",
      correlation_id: OTHER, before_values: { account_status: "active" }, after_values: { account_status: "suspended" },
    }],
  }, route, esc, new Date("2026-11-25T12:00:00Z"));
  assert.match(html, /Ops Admin<\/strong><\/a> suspended the account of/);
  assert.match(html, /Sam &lt;Client&gt;/);
  assert.match(html, /Repeated off-platform payment requests/);
  assert.match(html, /<del>active<\/del> → <ins>suspended<\/ins>/);
  assert.match(html, /option value="user" selected/);
  assert.match(html, /view=raw/);
});

test("support actions target the request, not the member who sent it", () => {
  assert.equal(rowIdentity({ id: OTHER, user_id: USER, reference_code: "GW-1" }), OTHER);
  assert.equal(rowIdentity({ user_id: USER }), USER);
  assert.equal(rowIdentity({ flag_key: "beta" }), "beta");
});

test("notes and notices are validated before they are sent", () => {
  assert.equal(validateAdminNote(" "), "Write a note before saving.");
  assert.equal(validateAdminNote("x".repeat(4001)), "Keep the note under 4,000 characters.");
  assert.equal(validateAdminNote("Called the member"), "");
  assert.match(validateAdminNotice({ title: "Hi", body: "Long enough body", reason: "A good reason here" }), /title/);
  assert.match(validateAdminNotice({ title: "Hello", body: "short", reason: "A good reason here" }), /message/);
  assert.match(validateAdminNotice({ title: "Hello", body: "Long enough body", reason: "short" }), /reason/);
  assert.equal(validateAdminNotice({ title: "Hello", body: "Long enough body", reason: "A good reason here" }), "");
  assert.ok(SECTION_STATUS_OPTIONS.contracts.includes("pending_funding"));
  assert.ok(SECTION_STATUS_OPTIONS.jobs.includes("hidden"));
});

test("the operations migration keeps every admin function locked down", async () => {
  const migration = await source(migrationPath);
  const functions = [...migration.matchAll(/create or replace function public\.(admin_[a-z0-9_]+)\(([^)]*)\)/g)];
  assert.ok(functions.length >= 10);
  for (const [, name] of functions) {
    const body = migration.slice(migration.indexOf(`create or replace function public.${name}(`)).split("\n$$;")[0];
    assert.match(body, /set search_path = ''/, `${name} pins search_path`);
    assert.match(migration, new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon`), `${name} is revoked from public and anon`);
    if (!["admin_working_days_between", "admin_display_name"].includes(name)) {
      assert.match(body, /security definer/, `${name} is security definer`);
      assert.match(body, /require_admin_permission\('/, `${name} checks a permission`);
    }
  }
  assert.match(migration, /revoke all on function public\.admin_display_name\(uuid\) from public, anon, authenticated;/);
  assert.match(migration, /alter table public\.admin_notes enable row level security;/);
  assert.match(migration, /alter table public\.admin_notes force row level security;/);
  assert.match(migration, /revoke all on public\.admin_notes from public, anon, authenticated;/);
  assert.match(migration, /prevent_append_only_mutation/);
  assert.match(migration, /require_admin_permission\('users\.notes', true\)/);
  assert.match(migration, /require_admin_permission\('users\.notify', true\)/);
  assert.match(migration, /require_admin_permission\('users\.restrict', true\)/);
  assert.match(migration, /require_admin_permission\('audit\.read', true\)/);
  for (const action of ["note.added", "user.notice_sent", "'user.' || p_status"]) assert.ok(migration.includes(action), action);
  assert.match(migration.trim(), /select public\.attach_admin_view_session_guards\(\);$/);
});

test("admin pages share one polish layer: compact rows, folded details, calm buttons", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
  const [index, polish, experience, companies] = await Promise.all([
    read("public/goworkora/index.html"), read("public/goworkora/styles/features/admin-polish.css"),
    read("public/goworkora/features/admin-control/experience.js"), read("public/goworkora/features/admin-control/companies.js"),
  ]);
  assert.ok(index.indexOf("styles/features/admin-polish.css") > index.indexOf("styles/features/qa-admin-fixes.css"), "the polish layer loads after the older admin styles");
  // Long detail blocks fold behind a one-line summary.
  assert.match(experience, /rowMore\('Done-means, delivery check and automatic payout', milestoneDeliveryMarkup\(/);
  assert.match(experience, /const ROW_MORE_LABELS = \{ proposals: 'Ranking details', contracts: 'Timesheet and tracker', 'work-diaries': 'Source, edits and contract rules' \};/);
  // The company evidence form no longer opens on every card.
  assert.match(companies, /<details class="admin-company-evidence"><summary>/);
  // Buttons read in sentence case; monospace capitals are kept for small labels.
  assert.match(polish, /\.admin-row-actions button[^{]*\{[^}]*text-transform: none;/);
});
