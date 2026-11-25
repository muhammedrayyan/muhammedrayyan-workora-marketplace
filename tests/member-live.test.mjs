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
  assert.match(pages, /createSignedUrls\(paths, 600\)/);
  assert.match(sql, /if not found or request\.user_id <> caller_id then/);
  assert.match(sql, /admin_notify_admins\('support\.read', 'admin_support_member_reply'/);
});

test("F-8: admin decisions refresh member pages without losing typing", async () => {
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
  assert.match(main, /if\(memberFormIsDirty\(\)\)\{showMemberUpdatedNotice\(refresh\);return\}/);
  assert.match(source, /element\.value !== element\.defaultValue/);
});

test("member-live modules carry the member-live cache key", async () => {
  const [main, index, pages] = await Promise.all([
    text("../public/goworkora/main.js"),
    text("../public/goworkora/index.html"),
    text("../public/goworkora/pages/account-pages.js"),
  ]);
  assert.ok(main.includes("./shared/member-live.js?v=member-live-20261126"));
  assert.ok(main.includes("./pages/account-pages.js?v=live-batch-20261126b"));
  // main.js was also changed by other merges, so it carries a combined key.
  assert.match(index, /main\.js\?v=[a-z0-9-]+-20261126/);
  assert.ok(index.includes("account-pages.css?v=member-live-20261126"));
  assert.ok(pages.includes("./support-requests.js?v=member-live-20261126"));
});
