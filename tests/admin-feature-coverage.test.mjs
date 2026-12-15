import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  adminRankingReason,
  certificationStatus,
  certificationsPanelMarkup,
  coverageRowMarkup,
  jobBudgetLabel,
  priceToMinor,
  reviewsPanelMarkup,
  sparksPacksPanelMarkup,
} from "../public/goworkora/features/admin-control/coverage.js";
import {
  activityArea,
  activityPhrase,
  adminSectionSingular,
  parseAdminControlRoute,
  SECTION_STATUS_OPTIONS,
} from "../public/goworkora/features/admin-control/workflow.js";
import { adminControlMarkup } from "../public/goworkora/features/admin-control/experience.js";

const esc = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const ID = "cad957bb-09c4-42be-8499-132b38a9b508";
const MIGRATION = "../supabase/migrations/20261129160000_admin_feature_coverage.sql";

async function source(path) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

function functionBodies(sql) {
  const bodies = {};
  for (const match of sql.matchAll(/create or replace function public\.([a-z_]+)\([\s\S]*?\nas \$\$([\s\S]*?)\n\$\$;/g)) bodies[match[1]] = match[0];
  return bodies;
}

test("coverage migration: every admin function is a locked-down, permission-checked security definer", async () => {
  const sql = await source(MIGRATION);
  const bodies = functionBodies(sql);
  const adminFunctions = Object.keys(bodies).filter((name) => name.startsWith("admin_"));
  assert.ok(adminFunctions.length >= 10, adminFunctions.join(","));
  for (const name of Object.keys(bodies)) {
    assert.match(bodies[name], /security definer/, `${name} is security definer`);
    assert.match(bodies[name], /set search_path = ''/, `${name} pins search_path`);
  }
  for (const name of adminFunctions) {
    assert.match(bodies[name], /public\.require_admin_permission\('[a-z_]+\.[a-z_]+', (true|false)\)/, `${name} checks a permission`);
    assert.match(sql, new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon, authenticated;`), `${name} revoked from anon`);
    assert.match(sql, new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated;`), `${name} granted to authenticated`);
  }
  // Writes need a recent authenticator code and an audit entry with the reason.
  for (const name of ["admin_set_timesheet_settings", "admin_open_tracker_snapshots", "admin_moderate_certification",
    "admin_release_certification_block", "admin_moderate_review", "admin_update_sparks_pack"]) {
    assert.match(bodies[name], /require_admin_permission\('[a-z_.]+', true\)/, `${name} needs recent MFA`);
    assert.match(bodies[name], /public\.append_admin_action\(/, `${name} is audited`);
  }
  assert.match(bodies.admin_moderate_review, /require_admin_permission\('trust\.manage', true\)/);
  assert.doesNotMatch(bodies.admin_moderate_review, /not public\.is_admin\(\)/, "no longer any-admin");
  assert.match(sql, /alter table public\.freelancer_certification_blocks force row level security;/);
  assert.match(sql, /revoke all on public\.freelancer_certification_blocks from public, anon, authenticated;/);
});

test("coverage migration: security events policy evaluates its checks once per query", async () => {
  const sql = await source(MIGRATION);
  const policy = sql.match(/create policy admin_security_events_select_recent_admin[\s\S]*?\);/)[0];
  assert.match(policy, /\(select public\.has_recent_admin_verification\(\)\)/);
  assert.match(policy, /\(select auth\.uid\(\)\)/);
  assert.match(policy, /\(select public\.admin_has_permission\('security\.read'\)\)/);
});

test("coverage migration: the admin ranking uses exactly the client's scoring", async () => {
  const [admin, client] = await Promise.all([source(MIGRATION), source("../supabase/migrations/20261129140000_proposal_ranking.sql")]);
  const adminBlock = admin.split("-- BEGIN scoring copied from rank_job_proposals (keep in step).\n")[1].split("  -- END scoring copied")[0];
  const clientBody = client.split("create or replace function public.rank_job_proposals")[1];
  const clientBlock = clientBody.slice(clientBody.indexOf("  select coalesce(array_agg(skill_id)"), clientBody.indexOf("  return result;"));
  assert.equal(adminBlock.trim(), clientBlock.trim(), "update admin_rank_job_proposals when rank_job_proposals changes");
});

test("coverage migration: a blocked credential can never be stored as verified", async () => {
  const sql = await source(MIGRATION);
  assert.match(sql, /create trigger enforce_certification_blocks before insert or update on public\.freelancer_certifications/);
  assert.match(sql, /new\.verification_status = 'verified' and exists \(\s*select 1 from public\.freelancer_certification_blocks/);
  assert.match(sql, /set description = replace\(description, 'GoSparks', 'Sparks'\)/);
});

test("jobs show their display options, budget and responses", () => {
  const html = coverageRowMarkup("jobs", { id: ID }, {
    show_engagement: false, show_budget: false, engagement_type: "hourly", experience_level: "expert",
    hourly_min_minor: 4000, hourly_max_minor: 6000, currency: "USD", proposals: 3, invitations: 1, offers: 1, signals: 2,
  }, [], esc);
  assert.match(html, /Hides engagement type and budget/);
  assert.match(html, /\$40\.00 – \$60\.00\/hr/);
  assert.match(html, /3 proposals · 1 invitations · 1 offers/);
  assert.match(html, new RegExp(`/app/admin/proposals\\?q=${ID}`));
  assert.equal(jobBudgetLabel({ engagement_type: "fixed", budget_min_minor: 150000, budget_max_minor: 150000, currency: "USD" }), "$1,500.00");
});

test("proposals show the match score, writing signal and latest offer in admin wording", () => {
  const html = coverageRowMarkup("proposals", { id: ID }, {
    score: 70, rank: 1, ranked: 2, signal: "templated", tailoring_score: 30, signal_source: "rules",
    reasons: ["1 of 2 skills you asked for", "Bid within your budget"], signal_reasons: ["Doesn’t refer to your job post"],
    offer: { status: "pending", offered_budget_minor: 220000, currency: "USD" }, offers: 1,
  }, [], esc);
  assert.match(html, /<strong>70<\/strong>\/100 · #1 of 2/);
  assert.match(html, /Looks templated/);
  assert.match(html, /\$2,200\.00/);
  assert.match(html, /skills the task asks for/);
  assert.doesNotMatch(html, /your budget|you asked/);
  assert.equal(adminRankingReason("Less experienced than you asked for"), "Less experienced than the task asks for");
  assert.equal(coverageRowMarkup("proposals", { id: ID }, { offers: 0 }, [], esc), "", "drafts without signals add nothing");
});

test("hourly contracts show timesheet rules; only moderators get the controls", () => {
  const extra = { timesheet: { edits_locked: true, capture_mode: "all_displays_webcam", effective_capture_mode: "all_displays", webcam_consent: false, minutes: 95, entries: 2, tracked_entries: 1, edited_entries: 1, snapshots: 4 } };
  const readOnly = coverageRowMarkup("contracts", { id: ID }, extra, ["marketplace.read"], esc);
  assert.match(readOnly, /Manual time locked/);
  assert.match(readOnly, /freelancer has not agreed/);
  assert.match(readOnly, /1h 35m in 2 entries · 1 tracked · 1 edited/);
  assert.doesNotMatch(readOnly, /data-timesheet-lock|data-tracker-snapshots|data-capture-form/);
  const moderator = coverageRowMarkup("contracts", { id: ID }, extra, ["marketplace.moderate"], esc);
  assert.match(moderator, /data-timesheet-lock="false"[^>]*>Unlock manual time/);
  assert.match(moderator, /data-tracker-snapshots=/);
  assert.match(moderator, /data-capture-form=/);
  assert.equal(coverageRowMarkup("contracts", { id: ID }, { timesheet: null }, ["marketplace.moderate"], esc), "", "fixed contracts have no timesheet");
});

test("timesheet entries show source, edits with the original time, and the memo", () => {
  const html = coverageRowMarkup("work-diaries", { id: ID, contract_id: ID, minutes: 90 }, {
    source: "manual", edited_at: "2026-11-29T10:00:00Z", original_minutes: 60, memo: "<b>Kick-off</b>", edits_locked: false, capture_mode: "active_screen",
  }, [], esc);
  assert.match(html, /originally 1h 0m, now 1h 30m/);
  assert.match(html, /Manual entry/);
  assert.match(html, /&lt;b&gt;Kick-off/);
  assert.equal(adminSectionSingular("work-diaries"), "Timesheet entry", "no more “Work diarie”");
  assert.deepEqual(SECTION_STATUS_OPTIONS["work-diaries"], ["recorded", "locked", "void"]);
  assert.ok(SECTION_STATUS_OPTIONS.proposals.includes("draft"));
});

test("certifications panel: status, issuer link, actions only for reviewers", () => {
  const data = { can_manage: true, rows: [
    { id: ID, provider: "credly", title: "AWS <SA>", issuer: "AWS", credential_url: "https://www.credly.com/badges/x", verification_status: "verified", earner_name: "Someone Else", matched_by: "name", blocked: false },
    { id: ID, provider: "other", title: "Bad", credential_url: "javascript:alert(1)", verification_status: "failed", blocked: true },
  ], blocks: [{ id: ID, credential_url: "https://www.credly.com/badges/y", title: "Old", reason: "Faked badge", created_at: "2026-11-29T10:00:00Z" }] };
  const html = certificationsPanelMarkup(data, esc);
  assert.match(html, /AWS &lt;SA&gt;/);
  assert.match(html, /Issued to: Someone Else \(matched by name\)/);
  assert.match(html, /href="https:\/\/www\.credly\.com\/badges\/x"/);
  assert.doesNotMatch(html, /javascript:/);
  assert.match(html, /data-cert-action="invalidate"/);
  assert.match(html, /data-cert-unblock=/);
  assert.equal(certificationStatus({ blocked: true, verification_status: "failed" }).label, "Invalidated by GoWorkora");
  assert.doesNotMatch(certificationsPanelMarkup({ ...data, can_manage: false }, esc), /data-cert-action|data-cert-unblock/);
});

test("reviews panel offers hide for published and restore for hidden reviews", () => {
  const html = reviewsPanelMarkup({ can_manage: true, received: [
    { id: ID, rating: 4, title: "Good", body: "Fine work", status: "published", other_user_id: ID, other_name: "Ann" },
    { id: ID, rating: 1, title: "Rude", body: "x", status: "hidden", hidden_reason: "Contact details" },
  ], given: [] }, esc);
  assert.match(html, /★★★★☆/);
  assert.match(html, /data-review-action="hide"/);
  assert.match(html, /data-review-action="restore"/);
  assert.match(html, /Hidden: Contact details/);
  assert.doesNotMatch(reviewsPanelMarkup({ can_manage: false, received: [{ id: ID, rating: 5, status: "published" }], given: [] }, esc), /data-review-action/);
});

test("Sparks packs: listed with sales, editable by finance, prices parsed exactly", () => {
  const html = sparksPacksPanelMarkup({ can_manage: true, rows: [{ id: ID, code: "spark-20", name: "Starter Sparks", credits: 20, amount_minor: 400, currency: "USD", is_active: true, is_test_mode: true, purchases: 3, revenue_minor: 1200 }] }, esc);
  assert.match(html, /20 Sparks for \$4\.00/);
  assert.match(html, /3 sold · \$12\.00 total/);
  assert.match(html, /data-pack-form=/);
  assert.doesNotMatch(html, /GoSpark/);
  assert.equal(priceToMinor("4.5"), 450);
  assert.equal(priceToMinor("13"), 1300);
  assert.equal(priceToMinor("0.1"), 10);
  assert.equal(priceToMinor("4.555"), null);
  assert.equal(priceToMinor("-1"), null);
});

test("audit history names the new actions", () => {
  assert.equal(activityPhrase("certification.invalidated"), "invalidated a certification of");
  assert.equal(activityPhrase("timesheet.unlocked"), "unlocked manual time for");
  assert.equal(activityPhrase("review.hide"), "hid a review about");
  assert.equal(activityArea("sparks_pack.updated"), "Sparks packs");
  assert.equal(activityArea("timesheet.locked"), "Timesheet rules");
});

test("global search has no dead status filter", () => {
  const route = parseAdminControlRoute("#admin/search?q=priya");
  const html = adminControlMarkup({ route, view: { context: { permissions: ["search.use"], role: "super_admin", aal: "aal2", recent_mfa: true }, payload: [], triage: null }, esc });
  assert.match(html, /id="admin-filter-form"/);
  assert.doesNotMatch(html, /name="status"/);
});

test("a live refresh never swaps the page out from under an open dialog", async () => {
  const js = await source("../public/goworkora/features/trust-admin/experience.js");
  assert.match(js, /liveRenderInFlight = true;\s*const rendered = await renderCurrent\(\);/);
  assert.match(js, /if \(liveRenderInFlight && hasInProgressInput\(\)\) \{ livePending = true; return 'deferred'; \}/);
});

test("phone layout: page columns cannot be widened by long rows, search keeps its width", async () => {
  const css = await source("../public/goworkora/styles/features/qa-admin-fixes.css");
  assert.match(css, /\.admin-detail-stack \{\s*grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(css, /@media \(max-width: 600px\) \{[\s\S]*\.admin-commandbar form \{\s*flex: 1 1 100%;/);
});
