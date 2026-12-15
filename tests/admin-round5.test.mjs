import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { parseTrustAdminRoute } from "../public/goworkora/features/trust-admin/workflow.js";
import { ADMIN_SECTIONS, NAV_BADGE_QUEUES, TRIAGE_QUEUES } from "../public/goworkora/features/admin-control/workflow.js";
import { enquiryMailto, enquiryStatusActions, renderEnquiries } from "../public/goworkora/features/admin-control/enquiries.js";
import { renderSafetyReports, reportNextStatus } from "../public/goworkora/features/admin-control/safety-reports.js";
import { reasonDialogMarkup } from "../public/goworkora/features/admin-control/reason-dialog.js";
import { restrictedAccountCopy } from "../public/goworkora/pages/account-pages.js";
import { matchRoute } from "../public/goworkora/site-routes.js";

const esc = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const ID = "cad957bb-09c4-42be-8499-132b38a9b508";

async function source(path) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("F-1: the admin dispute queue never falls into the member disputes page", () => {
  assert.equal(parseTrustAdminRoute("#admin/disputes").section, "admin-disputes");
  assert.equal(parseTrustAdminRoute("#admin/disputes?status=opened").section, "admin-disputes");
  assert.equal(parseTrustAdminRoute(`#admin/disputes/${ID}`).section, "admin-disputes");
  assert.equal(parseTrustAdminRoute("#disputes").section, "disputes", "the member page is unchanged");
  assert.equal(parseTrustAdminRoute("#admin/security").section, "security");
  // No Control Centre section may share a name with a member page handled first.
  for (const section of ADMIN_SECTIONS) {
    assert.ok(!["disputes", "reviews", "dispute-detail"].includes(parseTrustAdminRoute(`#admin/${section.key}`).section), section.key);
  }
});

test("F-2: enquiries have a section, a route, a Today card, a badge and actions", () => {
  assert.ok(ADMIN_SECTIONS.some((section) => section.key === "enquiries" && section.permission === "support.read"));
  assert.equal(matchRoute("/app/admin/enquiries").access, "protected");
  assert.ok(TRIAGE_QUEUES.some((queue) => queue.key === "enquiries"));
  assert.equal(NAV_BADGE_QUEUES.enquiries, "enquiries");
  assert.deepEqual(enquiryStatusActions("received").map(([key]) => key), ["triaged", "closed", "spam"]);
  assert.match(enquiryMailto("a b@example.com", "Re: x", "Hello there"), /^mailto:a%20b%40example\.com\?subject=Re%3A%20x&body=Hello%20there$/);
  const html = renderEnquiries({ view: "open", can_manage: true, can_report: true, counts: { open: 1, safety: 1 }, rows: [{
    id: ID, reference: "CT-1", name: "Vera <V>", email: "v@example.com", account_type: "visitor", enquiry_type: "safety-report",
    subject: "Scam", message: "They asked for money", preferred_contact: "email", status: "received", created_at: "2026-11-26T09:00:00Z", replies: [], notes: [],
  }] }, { query: "", page: 1, params: {} }, ["users.notes"], esc);
  assert.match(html, /Vera &lt;V&gt;/);
  assert.match(html, /Record reply and open email/, "visitors are answered by email");
  assert.match(html, /Turn into a safety report/);
  assert.match(html, /admin-note-form/);
  assert.match(html, /1 open safety report/);
});

test("F-2: safety reports show the reported account or job with matching actions", () => {
  assert.deepEqual(reportNextStatus("submitted").map(([key]) => key), ["triaged", "dismissed"]);
  const html = renderSafetyReports({ view: "open", can_manage: true, can_notify: true, can_restrict: true, can_moderate: true, counts: { open: 1 }, rows: [{
    id: ID, category: "spam", description: "Spam job", status: "submitted", created_at: "2026-11-26T09:00:00Z",
    reporter: { id: ID, name: "Rita" }, reported: { id: ID, name: "Sam", email: "s@example.com", role: "client", account_status: "active", open_reports: 2 },
    job: { id: ID, title: "Too good to be true", status: "published", moderation_status: "visible" },
  }] }, { query: "", page: 1, params: {} }, esc);
  assert.match(html, /Reported account/);
  assert.match(html, /Too good to be true/);
  assert.match(html, /data-safety-warn=/);
  assert.match(html, /Restrict on their account page/);
  assert.match(html, /data-safety-hide-job=/);
  assert.match(html, /2 open reports/);
});

test("F-4/F-5: deactivated and locked members see a clear restricted page", () => {
  assert.equal(restrictedAccountCopy("deactivated").status, "Deactivated");
  assert.match(restrictedAccountCopy("deactivated").body, /asked us to close/);
  assert.match(restrictedAccountCopy("locked", "2026-11-28T10:00:00Z").status, /^Locked until /);
  assert.equal(restrictedAccountCopy("suspended").status, "Suspended");
});

test("F-4/F-5: the app treats deactivation and login locks as no access", async () => {
  const main = await source("../public/goworkora/main.js");
  assert.match(main, /&& !profile\.access_locked/);
  assert.match(main, /supabase\.rpc\('my_account_access'\)/);
  assert.match(main, /\['suspended','deactivated'\]\.includes\(currentProfile\.account_status\)\|\|currentProfile\.access_locked\?'\/app\/restricted'/);
});

test("F-5/F-7/F-10: the reason dialog can carry a message to the member", () => {
  const markup = reasonDialogMarkup({ title: "Release", withMemberMessage: true, memberMessageLabel: "Message to the company owner (optional)" });
  assert.match(markup, /<label for="admin-reason-dialog-message">Message to the company owner \(optional\)<\/label>/);
  assert.doesNotMatch(reasonDialogMarkup({ title: "Hide" }), /admin-reason-dialog-message/);
});

test("F-7: reversal and release open, explain, then confirm", async () => {
  const experience = await source("../public/goworkora/features/admin-control/experience.js");
  assert.match(experience, /<summary>Create reversal…<\/summary>.*data-credit-reverse=.*>Confirm reversal<\/button>/s);
  assert.match(experience, /<summary>Release this restriction…<\/summary>/);
  assert.match(experience, /admin_release_account_restriction/);
  assert.match(experience, /admin_restrict_account/);
  const companies = await source("../public/goworkora/features/admin-control/companies.js");
  assert.match(companies, /admin_set_company_verification/);
});

test("the round-5 migration is additive and closes every new function", async () => {
  const migration = await source("../supabase/migrations/20261126210000_admin_round5_fixes.sql");
  assert.match(migration, /check \(account_status = any \(array\['pending'::text, 'active'::text, 'suspended'::text, 'deactivated'::text\]\)\)/);
  for (const name of ["admin_restrict_account", "admin_release_account_restriction", "admin_set_company_verification", "admin_enquiries", "admin_reply_enquiry",
    "admin_convert_enquiry_to_report", "admin_safety_reports", "admin_support_attachment", "admin_review_demo_counts", "my_account_access"]) {
    assert.match(migration, new RegExp(`revoke all on function public\\.${name}\\(`), name);
  }
  assert.match(migration, /admin\.gosparks_approval_threshold/);
  assert.match(migration, /support_attachments_support_admin_select/);
  assert.match(migration.trim(), /select public\.attach_admin_view_session_guards\(\);$/);
});
