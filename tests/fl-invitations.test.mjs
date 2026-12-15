import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  defaultInvitationTab,
  invitationChip,
  invitationClosedReason,
  invitationExpiryLabel,
  invitationTab,
  invitationTabCounts,
} from "../public/goworkora/features/talent/experience.js";

const now = new Date("2026-11-29T12:00:00Z");
const future = "2026-12-02T12:00:00Z";
const past = "2026-11-28T12:00:00Z";
const text = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("invitations sort into Unopened, Active and Expired / declined tabs", () => {
  assert.equal(invitationTab({ status: "pending", expires_at: future }, now), "unopened");
  assert.equal(invitationTab({ status: "pending", expires_at: null }, now), "unopened");
  assert.equal(invitationTab({ status: "viewed", expires_at: future }, now), "active");
  assert.equal(invitationTab({ status: "accepted", expires_at: null }, now), "active");
  for (const status of ["declined", "withdrawn", "expired"]) {
    assert.equal(invitationTab({ status, expires_at: future }, now), "expired");
  }
});

test("an invitation past its expiry date is expired even before the database catches up", () => {
  assert.equal(invitationTab({ status: "pending", expires_at: past }, now), "expired");
  assert.equal(invitationTab({ status: "viewed", expires_at: past }, now), "expired");
  assert.equal(invitationTab({ status: "accepted", expires_at: past }, now), "expired");
  assert.equal(invitationTab({ status: "pending", expires_at: now.toISOString() }, now), "expired");
});

test("tab counts and the default tab", () => {
  const items = [
    { status: "pending", expires_at: future },
    { status: "pending", expires_at: past },
    { status: "viewed", expires_at: future },
    { status: "accepted", expires_at: null },
    { status: "declined", expires_at: null },
  ];
  assert.deepEqual(invitationTabCounts(items, now), { unopened: 1, active: 2, expired: 2 });
  assert.equal(defaultInvitationTab({ unopened: 1, active: 2, expired: 0 }), "unopened");
  assert.equal(defaultInvitationTab({ unopened: 0, active: 0, expired: 3 }), "active");
  assert.equal(defaultInvitationTab({ unopened: 2 }, "expired"), "expired");
  assert.equal(defaultInvitationTab({ unopened: 2 }, "bogus"), "unopened");
});

test("chips and reasons explain each card", () => {
  assert.equal(invitationChip({ status: "pending", expires_at: future }, now).label, "New");
  assert.equal(invitationChip({ status: "viewed", expires_at: future }, now).label, "Awaiting your reply");
  assert.equal(invitationChip({ status: "accepted", expires_at: future }, now).label, "You replied");
  assert.equal(invitationClosedReason({ status: "declined" }, now), "You declined");
  assert.equal(invitationClosedReason({ status: "withdrawn" }, now), "Withdrawn by the client");
  assert.match(invitationClosedReason({ status: "viewed", expires_at: past }, now), /^Expired on /);
  assert.match(invitationClosedReason({ status: "expired", expires_at: past }, now), /^Expired on /);
});

test("expiry labels count down", () => {
  assert.equal(invitationExpiryLabel(null, now), "No expiry date");
  assert.equal(invitationExpiryLabel("2026-12-02T12:00:00Z", now), "Expires in 3 days");
  assert.equal(invitationExpiryLabel("2026-11-30T12:00:00Z", now), "Expires in 1 day");
  assert.equal(invitationExpiryLabel("2026-11-29T17:00:00Z", now), "Expires in 5 hours");
  assert.equal(invitationExpiryLabel("2026-11-29T12:30:00Z", now), "Expires in under an hour");
  assert.match(invitationExpiryLabel(past, now), /^Expired on /);
});

test("the freelancer page uses tabs, a confirmed decline and marks invitations viewed on open", async () => {
  const source = await text("../public/goworkora/features/talent/experience.js");
  assert.match(source, /role="tablist"/);
  assert.match(source, /confirmDialog\(\{title:'Decline this invitation\?'/);
  assert.match(source, /p_new_status:'viewed'/);
  assert.doesNotMatch(source, />Mark viewed</);
  assert.match(source, /#proposals\/\$\{esc\(proposal\.id\)\}/);
  assert.match(source, /history\[push\?'pushState':'replaceState'\]/);
  // The client pipeline still uses the shared invitation card.
  assert.match(source, /invitationCard\(item,'client'/);
  const css = await text("../public/goworkora/styles/features/fl-invitations.css");
  assert.match(css, /body \.fli \.fli-tabs\{[^}]*overflow-x:auto/);
  assert.match(css, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});
