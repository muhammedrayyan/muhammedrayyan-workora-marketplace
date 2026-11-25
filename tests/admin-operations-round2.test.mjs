import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  adminSectionStepUpTier,
  collectReferenceIds,
  deliveryHealthState,
  diffProfileSnapshots,
  formatDateRange,
  formatMonthYear,
  hasReferenceIds,
  referenceDestination,
  referenceLabel,
  stepUpSatisfied,
} from "../public/goworkora/features/admin-control/workflow.js";
import { ADMIN_STANDARD_STEP_UP_WINDOW_MS, ADMIN_STEP_UP_WINDOW_MS, adminMfaSnapshot } from "../public/goworkora/features/admin-security/workflow.js";
import { reasonDialogMarkup, validateActionReason } from "../public/goworkora/features/admin-control/reason-dialog.js";
import { diffMarkup, experienceMarkup, portfolioMarkup, publicPreviewMarkup } from "../public/goworkora/features/admin-control/review-detail.js";
import { renderCompanies } from "../public/goworkora/features/admin-control/companies.js";
import { renderDelivery } from "../public/goworkora/features/admin-control/delivery.js";
import { myQueueMarkup } from "../public/goworkora/features/admin-control/operations.js";
import { REVIEW_CHANGE_REASONS, reviewReasonLabel } from "../public/goworkora/shared/profile-review.js";

const esc = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const A = "cad957bb-09c4-42be-8499-132b38a9b508";
const B = "0d1b9a52-6f0e-4c39-9a3e-2b8f7f0c1d11";
const C = "5f4c2a10-1111-4222-8333-944455556666";

async function source(path) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("lists collect the people and records they mention and render names", () => {
  const refs = collectReferenceIds([
    { id: C, client_user_id: A, freelancer_user_id: B, contract_id: C, job_id: A },
    { user_id: A, milestone_id: B, provider_reference_suffix: "1234" },
  ]);
  assert.deepEqual(refs, { users: [A, B], contracts: [C], jobs: [A], milestones: [B] });
  assert.equal(hasReferenceIds(refs), true);
  assert.equal(hasReferenceIds(collectReferenceIds([{ id: A, title: "x" }])), false, "a row's own id is not a reference");
  const labels = { people: { [A]: { name: "Sam Client", email: "sam@example.com" } }, contracts: { [C]: { title: "Logo", status: "pending_funding" } } };
  assert.deepEqual(referenceLabel("client_user_id", A, labels), { text: "Sam Client", secondary: "sam@example.com" });
  assert.deepEqual(referenceLabel("contract_id", C, labels), { text: "Logo", secondary: "pending funding" });
  assert.equal(referenceLabel("freelancer_user_id", B, labels), null);
  assert.equal(referenceDestination("freelancer_user_id", B), `/app/admin/users/${B}`);
  assert.equal(referenceDestination("contract_id", C), `/app/admin/contracts?q=${C}&selected=${C}`);
});

test("experience dates read as months and years without time zone shifts", () => {
  assert.equal(formatMonthYear("2021-03-01"), "Mar 2021");
  assert.equal(formatMonthYear("2021-12-31"), "Dec 2021");
  assert.equal(formatDateRange("2021-03-01", null, true), "Mar 2021 – Present");
  assert.equal(formatDateRange("2019-01-15", "2020-12-01"), "Jan 2019 – Dec 2020");
  assert.equal(formatDateRange(2015, 2019), "2015 – 2019");
  assert.equal(formatDateRange("2018-06-01", null), "Jun 2018 – Present");
  assert.equal(formatDateRange(null, null), "");
});

test("a resubmission shows what changed since the last decision", () => {
  const before = { title: "Designer", skills: ["Figma", "Sketch"], photo: "a.png", bio: "Old" };
  const after = { title: "Product designer", skills: ["Figma", "UX research"], photo: "b.png", bio: "Old", portfolio: ["Clinic app"] };
  const changes = diffProfileSnapshots(before, after);
  assert.deepEqual(changes.map((change) => change.key).sort(), ["photo", "portfolio", "skills", "title"]);
  assert.deepEqual(changes.find((change) => change.key === "skills"), { key: "skills", label: "Skills", kind: "list", added: ["UX research"], removed: ["Sketch"] });
  assert.deepEqual(changes.find((change) => change.key === "title"), { key: "title", label: "Professional title", kind: "value", before: "Designer", after: "Product designer" });
  assert.deepEqual(diffProfileSnapshots(null, after), []);

  const html = diffMarkup({ last_snapshot: { decision: "changes_requested", created_at: "2026-11-20T10:00:00Z", reviewer: "Ops", snapshot: before }, current_snapshot: after }, esc);
  assert.match(html, /<ins>\+ UX research<\/ins>/);
  assert.match(html, /<del>− Sketch<\/del>/);
  assert.match(html, /changes requested/);
  assert.match(diffMarkup({ last_snapshot: null }, esc), /Changes are shown after the first review decision/);
  assert.doesNotMatch(diffMarkup({ last_snapshot: null }, esc), /November 2026/);
});

test("portfolio, experience and preview render safely", () => {
  const portfolio = portfolioMarkup([
    { title: "Clinic <app>", description: "Booking flow", project_url: "https://example.com/work", image_url: "https://signed.example/img" },
    { title: "Bad link", project_url: "javascript:alert(1)" },
  ], esc);
  assert.match(portfolio, /Clinic &lt;app&gt;/);
  assert.match(portfolio, /href="https:\/\/example\.com\/work"/);
  assert.doesNotMatch(portfolio, /href="javascript:/);
  assert.match(portfolio, /Link not shown/);
  const experience = experienceMarkup({ work_history: [{ title: "Lead", company: "Acme", start_date: "2021-03-01", current: true }], education: [{ qualification: "BDes", institution: "AUT", start_year: 2015, end_year: 2018 }] }, esc);
  assert.match(experience, /Mar 2021 – Present/);
  assert.match(experience, /2015 – 2018/);
  const preview = publicPreviewMarkup({ profile: { display_name: "Rae", review_status: "pending" }, freelancer: { professional_title: "Designer", skills: ["Figma"] } }, { public_slug: "rae-1", portfolio: [] }, esc);
  assert.match(preview, /\/find-talent\/rae-1/);
  assert.match(preview, /until the profile is approved/);
});

test("portfolio and work history can be requested as changes", () => {
  const keys = REVIEW_CHANGE_REASONS.map(([key]) => key);
  assert.ok(keys.includes("portfolio") && keys.includes("work_history"));
  assert.equal(reviewReasonLabel("work_history"), "Work history");
});

test("step-up tiers: 30 minutes for low-risk work, 10 for sensitive", () => {
  assert.equal(ADMIN_STEP_UP_WINDOW_MS, 10 * 60 * 1000);
  assert.equal(ADMIN_STANDARD_STEP_UP_WINDOW_MS, 30 * 60 * 1000);
  const now = Date.now();
  const snapshotAt = (minutesAgo) => adminMfaSnapshot({ currentLevel: "aal2", currentAuthenticationMethods: [{ method: "totp", timestamp: (now - minutesAgo * 60000) / 1000 }] }, [], now);
  const twenty = snapshotAt(20);
  assert.equal(twenty.isRecent, false);
  assert.equal(twenty.isRecentStandard, true);
  assert.equal(snapshotAt(31).isRecentStandard, false);
  assert.equal(stepUpSatisfied("standard", twenty), true);
  assert.equal(stepUpSatisfied("sensitive", twenty), false);
  assert.equal(stepUpSatisfied(null, {}), true);
  assert.equal(adminSectionStepUpTier("audit", {}), "standard");
  assert.equal(adminSectionStepUpTier("audit", { view: "raw" }), "sensitive");
  assert.equal(adminSectionStepUpTier("payments", {}), "sensitive");
  assert.equal(adminSectionStepUpTier("jobs", {}), null);
});

test("the reason is asked for in a dialog next to the action", async () => {
  assert.match(validateActionReason("short"), /at least 10/);
  assert.equal(validateActionReason("A proper reason here"), "");
  const markup = reasonDialogMarkup({ title: "Hide <job>", detail: "Logo", confirm: "Hide", danger: true });
  assert.match(markup, /Hide &lt;job&gt;/);
  assert.match(markup, /<label for="admin-reason-dialog-input">/);
  assert.match(markup, /class="admin-danger-button"/);
  const experience = await source("../public/goworkora/features/admin-control/experience.js");
  assert.doesNotMatch(experience, /admin-action-reason|assertReason/);
  assert.match(experience, /requestActionReason/);
  const access = await source("../public/goworkora/features/admin-control/access.js");
  assert.doesNotMatch(access, /const why = reason\(\)/);
  assert.equal((access.match(/const why = await reason\(\)/g) || []).length, 6);
});

test("companies show owner, members, duplicates and evidence", () => {
  const html = renderCompanies({
    view: "duplicates", total: 1, can_manage: true, counts: { active: 2, duplicates: 1 },
    rows: [{
      id: A, name: "Harbourline <Studio>", verification_status: "pending", website: "https://harbourline.example",
      owner: { id: B, name: "Daniel", email: "d@example.com" }, members: [{ user_id: B, name: "Daniel", email: "d@example.com", role: "owner", status: "active" }],
      invitations: [], duplicates: [{ id: C, name: "Harbourline Studio", reason: "same owner" }], evidence: {}, jobs: 0, contracts: 0, linked_clients: 0,
    }],
  }, { query: "", page: 1, params: {} }, esc);
  assert.match(html, /Harbourline &lt;Studio&gt;/);
  assert.match(html, new RegExp(`/app/admin/users/${B}`));
  assert.match(html, /Possible duplicate of/);
  assert.match(html, /data-company-archive=/);
  assert.match(html, /data-company-verify="verify"[^>]*disabled/, "verify waits for evidence");
  const inUse = renderCompanies({ view: "active", can_manage: true, rows: [{ id: A, name: "X", verification_status: "pending", owner: {}, members: [], duplicates: [{ id: C, name: "Y", reason: "same name" }], evidence: { website_checked: true }, jobs: 2 }] }, { query: "", page: 1, params: {} }, esc);
  assert.doesNotMatch(inUse, /data-company-archive=/);
  assert.match(inUse, /cannot be archived/);
  assert.doesNotMatch(inUse, /data-company-verify="verify"[^>]*disabled/);
});

test("the outbox flags stalled delivery and offers retry for failures", () => {
  assert.equal(deliveryHealthState({ stalled: true, pending: 230 }).label, "Stalled");
  assert.equal(deliveryHealthState({ failed: 2 }).label, "Failures");
  assert.equal(deliveryHealthState({}).label, "Healthy");
  const html = renderDelivery({
    channel: "email", status: "failed",
    health: { can_retry: true, email: { pending: 230, stalled: true }, push: {}, checked_at: "2026-11-26T10:00:00Z" },
    queue: { total: 1, rows: [{ id: A, user_id: B, recipient: "Sam", kind: "proposal_submitted", title: "New <proposal>", status: "failed", attempts: 3, last_error: "401 Unauthorized", created_at: "2026-11-26T09:00:00Z" }] },
  }, { page: 1, params: {} }, esc);
  assert.match(html, /role="alert"><strong>Delivery looks stalled/);
  assert.match(html, /New &lt;proposal&gt;/);
  assert.match(html, /name="retry" value="/);
  assert.match(html, /401 Unauthorized/);
  assert.equal(renderDelivery(null, {}, esc), "");
});

test("my queue lists what is assigned to me", () => {
  const html = myQueueMarkup({ support: [{ id: A, title: "Card declined", subtitle: "GW-1", since: "2026-11-25T10:00:00Z" }], disputes: [] }, esc, new Date("2026-11-25T12:00:00Z"));
  assert.match(html, /Assigned to me/);
  assert.match(html, /Card declined/);
  assert.match(myQueueMarkup({ support: [], disputes: [] }, esc), /Nothing is assigned to you/);
  assert.equal(myQueueMarkup(null, esc), "");
});

test("the round-2 migration keeps sensitive actions on the strict window", async () => {
  const migration = await source("../supabase/migrations/20261126140000_admin_operations_round2.sql");
  const tierFunction = migration.slice(migration.indexOf("create or replace function public.admin_action_step_up_tier"), migration.indexOf("revoke all on function public.admin_action_step_up_tier"));
  for (const sensitive of ["user.suspended", "user.active", "restriction.applied", "credit.requested", "admin.view_as_started", "admin.membership_updated", "platform_setting.updated"]) {
    assert.ok(!tierFunction.includes(`'${sensitive}'`), `${sensitive} stays sensitive`);
  }
  for (const standard of ["note.added", "profile.review_approved", "company.evidence_saved", "delivery.retried"]) assert.ok(tierFunction.includes(`'${standard}'`), standard);
  assert.match(migration, /interval '30 minutes' else interval '10 minutes'/);
  assert.match(migration, /perform public\.require_admin_permission\('companies\.manage', true\);\n  select \* into target/, "archiving a company stays sensitive");
  const functions = [...migration.matchAll(/create or replace function public\.(admin_[a-z0-9_]+)\(/g)].map((match) => match[1]);
  for (const name of new Set(functions)) {
    const body = migration.slice(migration.indexOf(`create or replace function public.${name}(`)).split("\n$$;")[0];
    assert.match(body, /set search_path = ''/, `${name} pins search_path`);
    assert.match(migration, new RegExp(`revoke all on function public\\.${name}\\(`), `${name} revoked from public`);
  }
  assert.match(migration, /alter table public\.company_admin_records force row level security;/);
  assert.match(migration, /alter table public\.profile_review_snapshots force row level security;/);
  assert.match(migration.trim(), /select public\.attach_admin_view_session_guards\(\);$/);
});
