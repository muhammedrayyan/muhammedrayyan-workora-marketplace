import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  createDebouncer,
  liveIndicatorText,
  startAdminLive,
} from "../public/goworkora/features/admin-control/live.js";
import { accountRequestActions, renderAccountRequests } from "../public/goworkora/features/admin-control/account-requests.js";
import { supportReplyFormMarkup, supportRepliesMarkup, renderTriageBoard } from "../public/goworkora/features/admin-control/operations.js";
import { ADMIN_SECTIONS, NAV_BADGE_QUEUES, TRIAGE_QUEUES, navBadgeCounts } from "../public/goworkora/features/admin-control/workflow.js";
import { matchRoute } from "../public/goworkora/site-routes.js";

const esc = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

async function source(path) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

function fakeTimers() {
  let now = 0;
  const pending = new Map();
  let next = 1;
  return {
    setTimeout(callback, ms) { const id = next++; pending.set(id, { at: now + ms, callback, repeat: 0 }); return id; },
    clearTimeout(id) { pending.delete(id); },
    setInterval(callback, ms) { const id = next++; pending.set(id, { at: now + ms, callback, repeat: ms }); return id; },
    clearInterval(id) { pending.delete(id); },
    advance(ms) {
      now += ms;
      for (const [id, entry] of [...pending]) {
        if (entry.at <= now) {
          if (entry.repeat) entry.at = now + entry.repeat; else pending.delete(id);
          entry.callback();
        }
      }
    },
  };
}

test("live signals are debounced into one refresh with the areas that changed", () => {
  const timers = fakeTimers();
  const calls = [];
  const trigger = createDebouncer((areas) => calls.push(areas), 1000, timers);
  trigger("support");
  timers.advance(500);
  trigger("support");
  trigger("approvals");
  timers.advance(999);
  assert.equal(calls.length, 0);
  timers.advance(1);
  assert.deepEqual(calls, [["support", "approvals"]]);
});

test("the live connection subscribes once and falls back to polling", () => {
  const timers = fakeTimers();
  const handlers = {};
  let subscribeCallback = null;
  let removed = 0;
  const channel = {
    on(type, filter, handler) { handlers[filter.table] = { type, filter, handler }; return channel; },
    subscribe(callback) { subscribeCallback = callback; return channel; },
  };
  const supabase = { channel: (name) => { assert.match(name, /^goworkora-admin-live-/); return channel; }, removeChannel: () => { removed += 1; } };
  const statuses = [];
  const signals = [];
  const doc = { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
  const live = startAdminLive({ supabase, userId: "u1", onSignal: (area) => signals.push(area), onStatus: (status) => statuses.push(status), doc, timers });
  assert.equal(handlers.admin_live_events.filter.event, "INSERT");
  subscribeCallback("SUBSCRIBED");
  handlers.admin_live_events.handler({ new: { area: "support" } });
  assert.deepEqual(signals, ["support"]);
  assert.equal(live.status, "live");
  subscribeCallback("CHANNEL_ERROR");
  assert.equal(live.status, "polling");
  timers.advance(45000);
  assert.deepEqual(signals, ["support", "poll"]);
  live.stop();
  assert.equal(removed, 1);
  assert.deepEqual(statuses, ["live", "polling"]);
});

test("the live indicator says what is happening", () => {
  assert.equal(liveIndicatorText("connecting", null), "Connecting…");
  assert.match(liveIndicatorText("live", Date.UTC(2026, 10, 26, 9, 5)), /^Live · updated /);
  assert.match(liveIndicatorText("polling", Date.now()), /^Auto-refresh/);
  assert.equal(liveIndicatorText("live", Date.now(), true), "New updates");
});

test("account requests have a section, a route and safe decisions", () => {
  assert.ok(ADMIN_SECTIONS.some((section) => section.key === "account-requests" && section.permission === "users.read"));
  assert.equal(matchRoute("/app/admin/account-requests").access, "protected");
  assert.deepEqual(accountRequestActions({ status: "submitted", open_contracts: 0, request_type: "deletion" }).map(([key]) => key), ["review", "approve", "complete", "decline"]);
  assert.deepEqual(accountRequestActions({ status: "blocked_active_contract", open_contracts: 2 }).map(([key]) => key), ["review", "decline"]);
  assert.deepEqual(accountRequestActions({ status: "completed" }), []);
  const html = renderAccountRequests({ view: "open", can_manage: true, counts: { open: 1 }, rows: [{ id: "r1", user_id: "cad957bb-09c4-42be-8499-132b38a9b508", name: "Sam <x>", email: "s@example.com", request_type: "deletion", status: "submitted", reason: "Leaving", open_contracts: 0, created_at: "2026-11-26T09:00:00Z" }] }, { page: 1, params: {} }, esc);
  assert.match(html, /Sam &lt;x&gt;/);
  assert.match(html, /name="member_message"/);
  assert.match(html, /value="complete"[^>]*>Close account/);
});

test("Today and the nav badges cover every actionable queue", () => {
  for (const key of ["account-requests", "companies", "restrictions", "delivery", "admin-team"]) assert.ok(TRIAGE_QUEUES.some((queue) => queue.key === key), key);
  const badges = navBadgeCounts({ queues: [{ key: "support", count: 2, overdue: 1 }, { key: "approvals", count: 0 }, { key: "delivery", count: 3, overdue: 0 }] });
  assert.deepEqual(badges, { support: { count: 2, overdue: true }, system: { count: 3, overdue: false } });
  for (const section of Object.keys(NAV_BADGE_QUEUES)) assert.ok(ADMIN_SECTIONS.some((item) => item.key === section), section);
  const html = renderTriageBoard({ queues: [{ key: "approvals", count: 2, overdue: 0, resubmissions: 1, items: [] }, { key: "account-requests", count: 1, overdue: 0, blocked: 1, items: [] }] }, esc);
  assert.match(html, /1 resubmitted/);
  assert.match(html, /1 waiting on open contracts/);
});

test("support replies are shown and sent from the request", () => {
  assert.match(supportRepliesMarkup([], esc), /No replies sent/);
  assert.match(supportRepliesMarkup([{ body: "Try <b>again</b>", author_name: "Ops", created_at: "2026-11-26T09:00:00Z", status_after: "waiting_for_user" }], esc), /Try &lt;b&gt;again&lt;\/b&gt;.*waiting for user/s);
  const form = supportReplyFormMarkup("0f600000-0000-4000-8000-000000000001", esc);
  assert.match(form, /<label for="admin-support-reply-0f600000">Reply to the member<\/label>/);
  assert.match(form, /value="waiting_for_user"/);
});

test("the admin page refreshes live without wiping work in progress", async () => {
  const trust = await source("../public/goworkora/features/trust-admin/experience.js");
  assert.match(trust, /hasInProgressInput\(\)/);
  assert.match(trust, /captureViewState\(\)/);
  assert.match(trust, /restoreViewState\(view\)/);
  assert.match(trust, /livePending = true/);
  const migration = await source("../supabase/migrations/20261126200000_admin_live_operations.sql");
  assert.match(migration, /alter publication supabase_realtime add table public\.admin_live_events/);
  assert.match(migration, /using \(public\.admin_has_permission\(public\.admin_live_area_permission\(area\)\)\)/);
  assert.match(migration, /delete from public\.admin_live_events where created_at < now\(\) - interval '1 hour'/);
  assert.match(migration.trim(), /select public\.attach_admin_view_session_guards\(\);$/);
});
