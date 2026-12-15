import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { isSystemMessage, messageAuthorLabel, searchLoadedMessages } from "../public/goworkora/features/messaging/workflow.js";
import { milestoneBudget, safeContractError } from "../public/goworkora/features/contracts/workflow.js";
import { actionLabel, emailMarkup } from "../supabase/functions/notification-email-worker/email-template.ts";

const text = (path) => readFile(new URL(path, import.meta.url), "utf8");
const VERSION = "messaging-fixes-20261126";

test("L-8: system notes are not attributed to a participant", () => {
  const me = "user-1";
  assert.equal(messageAuthorLabel({ message_type: "system", sender_user_id: me }, me), "GoWorkora update");
  assert.equal(messageAuthorLabel({ message_type: "text", sender_user_id: me }, me), "You");
  assert.equal(messageAuthorLabel({ message_type: "text", sender_user_id: "u2", sender_display_name: "Daniel" }, me), "Daniel");
  assert.ok(isSystemMessage({ message_type: "system" }));
  assert.equal(searchLoadedMessages([{ message_id: "m", body: "Offer accepted", message_type: "system" }], "offer")[0].message_type, "system");
});

test("L-8: the conversation view renders system messages as neutral notes", async () => {
  const experience = await text("../public/goworkora/features/messaging/experience.js");
  assert.match(experience, /if \(isSystemMessage\(message\)\) return `\$\{dayDivider\}<div class="message-system-note" role="note"/);
  assert.match(experience, /messageAuthorLabel\(item, state\.user\.id\)/);
  const css = await text("../public/goworkora/styles/features/messaging.css");
  assert.match(css, /\.message-system-note \{/);
});

test("M-5: old links to a merged conversation open the thread that holds its messages", async () => {
  const experience = await text("../public/goworkora/features/messaging/experience.js");
  assert.match(experience, /rpc\('resolve_conversation_id'/);
});

test("M-1: running milestone total against the contract value", () => {
  const contract = { contract_type: "fixed", total_value_minor: 100000 };
  const milestones = [
    { id: "a", status: "draft", amount_minor: 60000 },
    { id: "b", status: "cancelled", amount_minor: 90000 },
  ];
  assert.deepEqual(milestoneBudget(contract, milestones), { plannedMinor: 60000, valueMinor: 100000, remainingMinor: 40000, over: false });
  assert.equal(milestoneBudget(contract, milestones, { amountMinor: 50000 }).over, true, "a new milestone may not push the total over");
  assert.equal(milestoneBudget(contract, milestones, { editingId: "a", amountMinor: 100000 }).over, false, "editing replaces the old amount");
  assert.equal(milestoneBudget(contract, [{ id: "a", status: "draft", amount_minor: 150000 }], { editingId: "a", amountMinor: 120000 }).over, false,
    "lowering an amount is always allowed");
  assert.equal(milestoneBudget({ contract_type: "hourly", total_value_minor: null }, milestones, { amountMinor: 9e9 }).over, false);
});

test("M-1: the server's over-budget message reaches the client", () => {
  const message = "Milestones would total USD 1,100.00, more than the contract value of USD 1,000.00. Lower the amount or cancel another draft milestone.";
  assert.equal(safeContractError({ message }), message);
});

test("M-1: the editor shows the running total and blocks saving when over", async () => {
  const experience = await text("../public/goworkora/features/contracts/experience.js");
  assert.match(experience, /id="wc-budget" aria-live="polite"/);
  assert.match(experience, /save\.disabled = budget\.over/);
  assert.match(experience, /querySelector\('#wc-amount'\)\?\.addEventListener\('input'/);
});

test("M-8: the support list refreshes after a request is submitted", async () => {
  const pages = await text("../public/goworkora/pages/account-pages.js");
  assert.match(pages, /id="support-requests"/);
  assert.match(pages, /const refreshed = await loadRequests\(\);/);
});

test("M-9: emails say what happened and link with a specific button", () => {
  const message = emailMarkup({
    notification_type: "new_message",
    template_data: { title: "New message from Daniel", body: "Daniel sent you a message about “Dispatch redesign”.", action_url: "#messages/abc", action_label: "Open conversation" },
  }, "https://goworkora.com");
  assert.match(message.html, /Daniel sent you a message about “Dispatch redesign”\. Sign in to read and reply\./);
  assert.match(message.html, />Open conversation<\/a>/);
  assert.match(message.html, /href="https:\/\/goworkora\.com\/#messages\/abc"/);
  assert.equal(actionLabel("<script>"), "Open GoWorkora", "unexpected labels fall back");
});

test("M-9: the notification copy and batching live in one migration", async () => {
  const sql = await text("../supabase/migrations/20261126130100_notification_copy_and_email_batching.sql");
  assert.match(sql, /new\.title := 'New message from ' \|\| who;/);
  assert.match(sql, /if auth\.uid\(\) is not null and new\.user_id = auth\.uid\(\) then return new; end if;/);
  assert.match(sql, /interval '5 minutes'/);
});

test("changed modules carry the messaging-fixes cache key", async () => {
  const [main, index, messaging, contracts] = await Promise.all([
    text("../public/goworkora/main.js"),
    text("../public/goworkora/index.html"),
    text("../public/goworkora/features/messaging/experience.js"),
    text("../public/goworkora/features/contracts/experience.js"),
  ]);
  // Later fixes bump this key again, so require a dated key rather than this one.
  for (const path of ["features/contracts/experience.js"]) {
    assert.match(main, new RegExp(`${path.replaceAll(".", "\\.")}\\?v=[a-z0-9-]+-\\d{8}`), path);
  }
  // account-pages.js was also changed by the profile fixes, so it carries the combined key.
  // account-pages.js was changed by several merges, so it carries the combined key.
  assert.match(main, /pages\/account-pages\.js\?v=[a-z0-9-]+-\d{8}/);
  // Later fixes re-key this stylesheet too, so any dated key will do.
  assert.match(index, /styles\/features\/messaging\.css\?v=[a-z0-9-]+-\d{8}/);
  assert.match(index, /styles\/features\/contracts\.css\?v=[a-z0-9-]+-\d{8}/);
  assert.match(messaging, /\.\/workflow\.js\?v=[a-z0-9-]+-\d{8}/);
  assert.match(contracts, /from '\.\/workflow\.js\?v=[a-z0-9-]+-\d{8}'/);
});

test("round 2: every unread counter uses get_unread_counts and stays in sync", async () => {
  const [badges, experience, main, sql] = await Promise.all([
    text("../public/goworkora/shared/unread-badges.js"),
    text("../public/goworkora/features/messaging/experience.js"),
    text("../public/goworkora/main.js"),
    text("../supabase/migrations/20261126190000_unread_count_definition.sql"),
  ]);
  assert.match(badges, /window\.dispatchEvent\(new CustomEvent\(UNREAD_COUNTS_EVENT/);
  assert.match(experience, /rpc\('get_unread_counts'\)/);
  assert.match(experience, /window\.addEventListener\(UNREAD_COUNTS_EVENT, unreadCountsListener\)/);
  assert.doesNotMatch(experience, /state\.notifications\.filter\(\(item\) => !item\.read_at\)\.length/,
    "no counter is derived from the first page of loaded notifications");
  // Both importers resolve to the same module instance.
  assert.ok(main.includes("./shared/unread-badges.js?v=member-live-20261126b"));
  assert.ok(experience.includes("../../shared/unread-badges.js?v=member-live-20261126b"));
  assert.match(sql, /message\.message_type <> 'system'/);
  assert.match(sql, /conversation\.merged_into_conversation_id is null/);
  assert.match(sql, /unread\.message_type <> 'system'/);
});
