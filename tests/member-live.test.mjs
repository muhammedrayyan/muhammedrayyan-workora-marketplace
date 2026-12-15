import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { canReplyToSupportRequest, supportRequestsMarkup, supportStatusLabel } from "../public/goworkora/pages/support-requests.js";

const text = (path) => readFile(new URL(path, import.meta.url), "utf8");
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c]);

test("F-3: support statuses are written for people", () => {
  assert.equal(supportStatusLabel("waiting_for_user"), "Waiting for your reply");
  assert.equal(supportStatusLabel("in_progress"), "In progress");
  assert.equal(supportStatusLabel("resolved"), "Resolved");
  assert.equal(supportStatusLabel("submitted"), "Received");
  assert.equal(supportStatusLabel("some_new_state"), "Some new state", "unknown values are made readable, never raw");
  assert.equal(canReplyToSupportRequest({ status: "closed" }), false);
  assert.equal(canReplyToSupportRequest({ status: "resolved" }), true, "replying reopens a resolved request");
});

test("F-3: the member sees the whole conversation and can reply", () => {
  const html = supportRequestsMarkup([{
    id: "r1", reference_code: "GW-1", subject: "Card <declined>", status: "waiting_for_user",
    created_at: "2026-11-26T10:00:00Z", updated_at: "2026-11-26T11:00:00Z", attachment_path: "u1/a.pdf",
    messages: [
      { kind: "member", author: "You", body: "My card failed.", created_at: "2026-11-26T10:00:00Z" },
      { kind: "team", author: "GoWorkora support", body: "Which card?", created_at: "2026-11-26T11:00:00Z" },
    ],
  }], { escapeHtml, links: new Map([["u1/a.pdf", "https://storage.test/signed"]]) });
  assert.match(html, /Waiting for your reply/);
  assert.doesNotMatch(html, />waiting_for_user</, "the raw status is not shown");
  assert.match(html, /Card &lt;declined&gt;/, "member text is escaped");
  assert.match(html, /class="from-member"[^]*My card failed\.[^]*class="from-team"[^]*Which card\?/);
  assert.match(html, /href="https:\/\/storage\.test\/signed"/, "attachments use signed links");
  assert.match(html, /data-support-reply="r1"/);
  assert.match(html, /<details class="pages-support-request" data-request-id="r1" open>/, "a request waiting on the member opens");
});

test("F-3: the support page reads and replies through permission-checked RPCs", async () => {
  const [pages, sql] = await Promise.all([
    text("../public/goworkora/pages/account-pages.js"),
    text("../supabase/migrations/20261126230000_member_support_conversation.sql"),
  ]);
  assert.match(pages, /rpc\("my_support_requests"/);
  assert.match(pages, /rpc\("reply_to_support_request"/);
  assert.match(pages, /createSignedUrl\(row\.attachment_path, 600/);
  assert.match(sql, /if not found or request\.user_id <> caller_id then/);
  assert.match(sql, /admin_notify_admins\('support\.read', 'admin_support_member_reply'/);
});

test("F-8: admin decisions offer a refresh on member pages, never losing typing", async () => {
  const live = await import("../public/goworkora/shared/member-live.js");
  assert.equal(live.memberUpdateScope("profile_approval_approved"), "profile");
  assert.equal(live.memberUpdateScope("company_verification_verified"), "company");
  assert.equal(live.memberUpdateScope("support_request_reply"), "support");
  assert.equal(live.memberUpdateScope("new_message"), null);
  assert.equal(live.memberRouteAffected("/app/client", new Set(["profile"])), true, "dashboard banner");
  assert.equal(live.memberRouteAffected("/app/company", new Set(["company"])), true);
  assert.equal(live.memberRouteAffected("/app/support", new Set(["support"])), true);
  assert.equal(live.memberRouteAffected("/app/jobs", new Set(["support"])), false);
  const [main, badges, source] = await Promise.all([
    text("../public/goworkora/main.js"),
    text("../public/goworkora/shared/unread-badges.js"),
    text("../public/goworkora/shared/member-live.js"),
  ]);
  assert.match(badges, /new CustomEvent\(NOTIFICATION_RECEIVED_EVENT, \{ detail: payload\.new \}\)/);
  assert.match(main, /startMemberLive\(\{onUpdate:/);
  // Never refreshed under the member: the notice always offers the refresh (typing or not).
  assert.match(main, /showMemberUpdatedNotice\(refresh,memberFormIsDirty\(\)\?undefined:'There is new activity on this page\. Refresh when you are ready\.'\);/);
  assert.doesNotMatch(main, /await refresh\(\);\s*\}\}\);/, "no automatic refresh");
  assert.match(source, /element\.value !== element\.defaultValue/);
});

test("member-live modules carry the member-live cache key", async () => {
  const [main, index, pages] = await Promise.all([
    text("../public/goworkora/main.js"),
    text("../public/goworkora/index.html"),
    text("../public/goworkora/pages/account-pages.js"),
  ]);
  // member-live.js changed again later, so require a dated key rather than this one.
  assert.match(main, /\.\/shared\/member-live\.js\?v=[a-z0-9-]+-\d{8}/);
  // account-pages.js changed again later, so require a dated key rather than this one.
  assert.match(main, /\.\/pages\/account-pages\.js\?v=[a-z0-9-]+-\d{8}/);
  // main.js was also changed by other merges, so it carries a combined key.
  assert.match(index, /main\.js\?v=[a-z0-9-]+-\d{8}/);
  assert.ok(index.includes("account-pages.css?v=member-live-20261126b"));
  assert.ok(pages.includes("./support-requests.js?v=member-live-20261126b"));
});

test("N-3: support attachments keep their original file name", async () => {
  const support = await import("../public/goworkora/pages/support-requests.js");
  assert.equal(support.attachmentDisplayName({ attachment_path: "u/65c8ab59-x.txt", attachment_name: "Invoice March.txt" }), "Invoice March.txt");
  assert.equal(support.attachmentDisplayName({ attachment_path: "u/65c8ab59-1d2e-4f00-9a1b-0c3d4e5f6a7b.TXT" }), "attachment.txt", "older requests never show the random name");
  assert.equal(support.safeSupportFileName("../a/b.pdf"), ".. a b.pdf", "folder separators are removed");
  const html = support.supportRequestsMarkup([{ id: "r", reference_code: "GW", subject: "S", status: "submitted", created_at: "2026-11-26T00:00:00Z",
    attachment_path: "u/65c8.txt", attachment_name: "notes.txt", messages: [] }], { escapeHtml: (v) => String(v), links: new Map([["u/65c8.txt", "https://x/signed"]]) });
  assert.match(html, /download="notes\.txt">notes\.txt<\/a>/);
  assert.doesNotMatch(html, /65c8\.txt</);
  const [pages, admin, sql] = await Promise.all([
    text("../public/goworkora/pages/account-pages.js"),
    text("../public/goworkora/features/admin-control/operations.js"),
    text("../supabase/migrations/20261126260000_support_attachment_names.sql"),
  ]);
  assert.match(pages, /attachment_name: attachmentPath \? safeSupportFileName\(file\.name\) : null/);
  assert.match(pages, /createSignedUrl\(row\.attachment_path, 600, \{ download: attachmentDisplayName\(row\) \}\)/);
  assert.match(admin, /Download \$\{esc\(attachmentName \|\| 'the attachment'\)\}/);
  assert.match(sql, /add column if not exists attachment_name text/);
});

test("N-5: GoSparks credits refresh the top-bar balance at once", async () => {
  const live = await import("../public/goworkora/shared/member-live.js");
  assert.equal(live.memberUpdateScope("credit_added"), "gosparks");
  assert.equal(live.memberUpdateScope("credit_adjusted"), "gosparks");
  assert.equal(live.memberUpdateScope("admin_credit_approval"), null, "admin queue notices are not member balance changes");
  const [source, main] = await Promise.all([text("../public/goworkora/shared/member-live.js"), text("../public/goworkora/main.js")]);
  assert.match(source, /if \(scope === "gosparks"\) window\.dispatchEvent\(new CustomEvent\(GOSPARKS_CHANGED_EVENT\)\)/);
  assert.match(main, /addEventListener\('goworkora:gosparks-changed'/);
});

test("N-6: the approval banner changes in place before the page re-renders", async () => {
  const main = await text("../public/goworkora/main.js");
  assert.match(main, /if\(scopes\.has\('profile'\)\)\{if\(reviewBannerMarkup\(currentProfile,escapeHtml\)\)injectReviewBanner\(\);else publicRoute\.querySelectorAll\('\.profile-review-banner'\)\.forEach\(el=>el\.remove\(\)\)\}/);
});

test("N-7: account requests re-verify in place instead of asking to sign out", async () => {
  const pages = await text("../public/goworkora/pages/account-pages.js");
  assert.doesNotMatch(pages, /Log out and sign back in before submitting/);
  assert.match(pages, /supabase\.auth\.signInWithPassword\(\{ email, password \}\)/);
  assert.match(pages, /supabase\.auth\.signInWithOtp\(\{ email, options: \{ shouldCreateUser: false \} \}\)/);
  assert.match(pages, /supabase\.auth\.verifyOtp\(\{ email, token, type: "email" \}\)/);
  assert.match(pages, /if \(outcome === "needs_verification"\) openReverify\(requestType, reason\);/);
});

test("F-1: marketplace activity refreshes the job, proposal and contract pages", async () => {
  const live = await import("../public/goworkora/shared/member-live.js");
  for (const type of ["proposal_submitted", "proposal_shortlisted", "proposal_interview_scheduled", "proposal_offer_received", "proposal_rejected", "new_invitation"]) {
    assert.equal(live.memberUpdateScope(type), "hiring", type);
  }
  for (const type of ["contract_created", "milestone_created", "milestone_funded", "review_submitted", "dispute_update"]) {
    assert.equal(live.memberUpdateScope(type), "contracts", type);
  }
  assert.equal(live.memberUpdateScope("company_invitation"), "company", "company invites stay with the company page");
  const hiring = new Set(["hiring"]), contracts = new Set(["contracts"]);
  assert.equal(live.memberRouteAffected("/app/jobs/wharf-signage-1/proposals", hiring), true, "client sees new proposals");
  assert.equal(live.memberRouteAffected("/app/proposals/p1", hiring), true, "freelancer sees shortlist, interview, offer");
  assert.equal(live.memberRouteAffected("/app/invitations", hiring), true);
  assert.equal(live.memberRouteAffected("/app/freelancer", hiring), true);
  assert.equal(live.memberRouteAffected("/app/jobs/new", hiring), false, "the job editor is never redrawn");
  assert.equal(live.memberRouteAffected("/app/jobs/wharf-signage-1/edit", hiring), false);
  assert.equal(live.memberRouteAffected("/app/contracts/c1", contracts), true);
  assert.equal(live.memberRouteAffected("/app/messages", contracts), false, "messages have their own live thread");
});
