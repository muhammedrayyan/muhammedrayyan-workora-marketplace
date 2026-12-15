import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  CARD_TYPES,
  ORA_MAX_MESSAGE,
  ORA_PRIVACY_NOTE,
  cardMarkup,
  cardsForReply,
  createSseParser,
  draftSendMessage,
  oraCountVisible,
  oraGreeting,
  oraStarters,
  plainOraText,
  relativeDate,
  renderMarkdown,
  cleanOraMessage,
  confirmCardState,
  escapeHtml,
  formatCountdown,
  formatOraText,
  formatUsd,
  historyDate,
  isMacPlatform,
  isOraShortcut,
  normalizeCards,
  oraContextFromPath,
  oraErrorFromBody,
  oraSuggestions,
  replyMessage,
  safeAppPath,
  safeRedirectUrl,
  shortcutLabel,
  statusFromErrorCode,
} from "../public/goworkora/features/ora/workflow.js";
import { sourceLabel } from "../public/goworkora/features/assistant/workflow.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const key = (init) => ({ key: "k", code: "KeyK", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, ...init });
const TASK_ID = "6f1c2b9e-1d2a-4c1b-9a77-2f9a5c8e1b10";
const CONTRACT_ID = "0b8d3c2a-77e1-4f0e-8a51-3c4d5e6f7a8b";

test("the shortcut is Cmd+K on a Mac and Ctrl+K everywhere else", () => {
  assert.equal(isOraShortcut(key({ metaKey: true }), true), true);
  assert.equal(isOraShortcut(key({ ctrlKey: true }), true), false);
  assert.equal(isOraShortcut(key({ ctrlKey: true }), false), true);
  assert.equal(isOraShortcut(key({ metaKey: true }), false), false);
  assert.equal(isOraShortcut(key({ key: "K", ctrlKey: true }), false), true, "caps lock still works");
  assert.equal(isOraShortcut(key({ key: "л", code: "KeyK", ctrlKey: true }), false), true, "other keyboard layouts use the physical key");
  assert.equal(isOraShortcut(key({ ctrlKey: true, shiftKey: true }), false), false);
  assert.equal(isOraShortcut(key({ metaKey: true, altKey: true }), true), false);
  assert.equal(isOraShortcut(key({ key: "j", code: "KeyJ", ctrlKey: true }), false), false);
  assert.equal(isOraShortcut(key({ metaKey: true, isComposing: true }), true), false);
  assert.equal(isOraShortcut(key({}), false), false);
  assert.equal(isOraShortcut(null, true), false);
});

test("the platform decides the shortcut hint", () => {
  assert.equal(isMacPlatform({ platform: "MacIntel" }), true);
  assert.equal(isMacPlatform({ userAgentData: { platform: "macOS" } }), true);
  assert.equal(isMacPlatform({ platform: "iPhone" }), true);
  assert.equal(isMacPlatform({ platform: "Win32" }), false);
  assert.equal(isMacPlatform({ platform: "Linux x86_64" }), false);
  assert.equal(isMacPlatform({}), false);
  assert.equal(shortcutLabel(true), "⌘K");
  assert.equal(shortcutLabel(false), "Ctrl K");
});

test("the page context names the task or contract being viewed", () => {
  assert.deepEqual(oraContextFromPath("/app/jobs/shopify-store-a1b2c3d4"), { path: "/app/jobs/shopify-store-a1b2c3d4", taskSlug: "shopify-store-a1b2c3d4" });
  assert.deepEqual(oraContextFromPath(`/app/jobs/${TASK_ID}/proposals?sort=new`), { path: `/app/jobs/${TASK_ID}/proposals`, taskId: TASK_ID });
  assert.deepEqual(oraContextFromPath("/app/tasks/logo-refresh/edit"), { path: "/app/tasks/logo-refresh/edit", taskSlug: "logo-refresh" });
  assert.deepEqual(oraContextFromPath(`/app/contracts/${CONTRACT_ID}`), { path: `/app/contracts/${CONTRACT_ID}`, contractId: CONTRACT_ID });
  assert.deepEqual(oraContextFromPath("/app/jobs/new"), { path: "/app/jobs/new" });
  assert.deepEqual(oraContextFromPath("/app/jobs"), { path: "/app/jobs" });
  assert.deepEqual(oraContextFromPath("/app/contracts/not-a-uuid"), { path: "/app/contracts/not-a-uuid" });
  assert.deepEqual(oraContextFromPath("/app/client/"), { path: "/app/client" });
  assert.deepEqual(oraContextFromPath(""), { path: "/" });
});

test("suggestion chips add page-specific prompts first", () => {
  const base = oraSuggestions({ path: "/app/client" });
  assert.deepEqual(base, ["What needs my attention?", "Top applicant for my latest task", "How much did I spend this month?", "Create a task", "Show my open tasks", "Unread messages"]);
  assert.equal(oraSuggestions({ taskSlug: "x" })[0], "Top applicant for this task");
  assert.equal(oraSuggestions({ contractId: CONTRACT_ID })[0], "Status of this contract");
  assert.ok(base.every((chip) => !/\bjobs?\b/i.test(chip)), "new wording: tasks, not jobs");
});

test("assistant text is escaped before simple bold, line breaks and bullets", () => {
  assert.equal(escapeHtml(`<img src=x onerror="a">&'`), "&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#039;");
  const html = formatOraText("Hi **there** <script>alert(1)</script>\nsecond line\n\n- one **1**\n- two\n\n1. first\n2. second");
  assert.equal(html, "<p>Hi <strong>there</strong> &lt;script&gt;alert(1)&lt;/script&gt;<br>second line</p><ul><li>one <strong>1</strong></li><li>two</li></ul><ol><li>first</li><li>second</li></ol>");
  assert.equal(formatOraText("**<b>x</b>**"), "<p><strong>&lt;b&gt;x&lt;/b&gt;</strong></p>");
  assert.equal(formatOraText(""), "");
  assert.equal(cleanOraMessage("  hello  "), "hello");
  assert.equal(cleanOraMessage("x".repeat(ORA_MAX_MESSAGE + 50)).length, 2000);
});

test("links stay in the app and redirects only go to Stripe or this site", () => {
  assert.equal(safeAppPath("/app/jobs/a"), "/app/jobs/a");
  for (const bad of ["https://evil.test/", "//evil.test", "javascript:alert(1)", "app/jobs", "/\\evil", "/a\nb", "", null]) assert.equal(safeAppPath(bad), "", String(bad));
  assert.equal(safeRedirectUrl("https://checkout.stripe.com/c/pay/cs_test_1", "https://www.goworkora.com"), "https://checkout.stripe.com/c/pay/cs_test_1");
  assert.equal(safeRedirectUrl("/app/contracts/x", "https://www.goworkora.com"), "https://www.goworkora.com/app/contracts/x");
  assert.equal(safeRedirectUrl("http://checkout.stripe.com/x", "https://www.goworkora.com"), "");
  assert.equal(safeRedirectUrl("https://stripe.com.evil.test/x", "https://www.goworkora.com"), "");
  assert.equal(safeRedirectUrl("javascript:alert(1)", "https://www.goworkora.com"), "");
});

test("money, countdowns and history dates read plainly", () => {
  assert.equal(formatUsd(1250.5), "$1,250.50");
  assert.equal(formatUsd(2000), "$2,000");
  assert.equal(formatUsd(null), "");
  assert.equal(formatCountdown(14 * 60_000 + 5_000), "14:05");
  assert.equal(formatCountdown(-5), "0:00");
  const now = new Date("2026-11-30T15:00:00");
  assert.equal(historyDate("2026-11-30T09:00:00", now), "Today");
  assert.equal(historyDate("2026-11-29T23:00:00", now), "Yesterday");
  assert.equal(historyDate("not a date", now), "");
});

test("cards follow the backend vocabulary, escape every value and link in-app only", async () => {
  const backend = await read("supabase/functions/_shared/ora.ts").catch(() => "");
  if (backend) {
    const documented = [...backend.matchAll(/\{type:'([a-z]+)'/g)].map((match) => match[1]);
    assert.ok(documented.length > 10);
    for (const type of documented) assert.ok(CARD_TYPES.includes(type), `the panel renders "${type}" cards`);
  }
  assert.deepEqual(normalizeCards([{ type: "tasks", items: [] }, { type: "evil" }, null, "x"]).map((card) => card.type), ["tasks"]);
  const tasks = cardMarkup({ type: "tasks", items: [{ id: "1", title: "<b>Logo</b>", status: "published", proposals: 3, href: "/app/jobs/logo", updatedAt: "2026-11-28T10:00:00Z" }, { title: "Bad link", href: "https://evil.test" }] });
  assert.match(tasks, /&lt;b&gt;Logo&lt;\/b&gt;/);
  assert.match(tasks, /data-ora-route="\/app\/jobs\/logo"/);
  assert.match(tasks, /3 proposals/);
  assert.doesNotMatch(tasks, /evil\.test/);
  const applicants = cardMarkup({ type: "applicants", task: { id: "t", title: "Logo", href: "/app/jobs/logo" }, mode: "value", modeLabel: "Best value for money", items: [{ proposalId: "p", name: "Ana", headline: "Designer", amount: 450, rating: 4.8, contracts: 12, onTime: 0.95, score: 88, reason: "$450 bid · 4.8★", href: "/app/proposals/p", profileHref: "/find-talent/ana" }] });
  for (const piece of ["Applicants for Logo", "Best value for money", "\\$450 bid", "4\\.8★ · 12 contracts", "95% on time", "View proposal", "/find-talent/ana", "/app/jobs/logo/proposals"]) assert.match(applicants, new RegExp(piece));
  const spending = cardMarkup({ type: "spending", period: { key: "this_month", label: "This month" }, currency: "USD", totals: { funded: 1200, released: 800, refunded: 0, fees: 36.5, net: 1236.5 } });
  assert.match(spending, /\$1,236\.50/);
  assert.match(spending, /This month/);
  assert.doesNotMatch(spending, /Refunded/);
  const breakdown = cardMarkup({ type: "breakdown", title: "Spending by freelancer", period: { label: "this year" }, dates: "1 Jan – 30 Nov 2026", total: 300, rows: [{ label: "<b>Ana</b>", amount: 200, href: "/app/contracts/x" }, { label: "Ben", amount: 100, href: "javascript:alert(1)" }] });
  assert.match(breakdown, /width:100%/);
  assert.match(breakdown, /width:50%/);
  assert.match(breakdown, /&lt;b&gt;Ana&lt;\/b&gt;/);
  assert.doesNotMatch(breakdown, /javascript:/);
  assert.match(breakdown, /1 Jan – 30 Nov 2026/);
  const stats = cardMarkup({ type: "stats", title: "Activity this month", compareLabel: "last month", items: [{ label: "Proposals received", value: 6, before: 2, href: "/app/jobs" }, { label: "Hires", value: 0, before: 1 }] });
  assert.match(stats, /▲ 4/);
  assert.match(stats, /▼ 1/);
  assert.match(stats, /Arrows compare with last month/);
  const choices = cardMarkup({ type: "choices", prompt: "Which task?", options: [{ label: "Logo \"refresh\"", message: "Top applicant for Logo refresh" }] });
  assert.match(choices, /data-ora-send="Top applicant for Logo refresh"/);
  assert.match(choices, /Logo &quot;refresh&quot;/);
  assert.match(cardMarkup({ type: "notice", tone: "error", text: "<x>" }), /role="alert">&lt;x&gt;/);
  assert.equal(cardMarkup({ type: "link", label: "x", href: "javascript:alert(1)" }), "");
  for (const type of CARD_TYPES) assert.equal(typeof cardMarkup({ type, items: [] }), "string");
});

test("a confirm card shows the exact USD amount and only acts while pending", () => {
  const now = Date.parse("2026-11-30T12:00:00Z");
  const card = { type: "confirm", actionId: "act-1", kind: "fund_milestone", title: "Fund milestone “Design”", lines: [{ label: "Contract", value: "<Logo>" }], amount: 1250.5, currency: "USD", confirmLabel: "Continue to payment", finance: true, expiresAt: "2026-11-30T12:14:30Z" };
  const html = cardMarkup(card, { now });
  assert.match(html, /\$1,250\.50 USD/);
  assert.match(html, />Continue to payment</, "the button matches the label the reply tells the client to press");
  assert.match(cardMarkup({ ...card, confirmLabel: "" }, { now }), />Confirm and pay</);
  assert.match(html, /Stripe’s secure checkout/);
  assert.match(html, /data-ora-confirm="act-1"/);
  assert.match(html, /data-ora-cancel="act-1"/);
  assert.match(html, /&lt;Logo&gt;/);
  assert.match(html, /data-ora-countdown="act-1">14:30</);
  assert.match(cardMarkup({ ...card, kind: "close_task", confirmLabel: undefined, finance: false, amount: null }, { now }), />Confirm</);
  const busy = cardMarkup(card, { now, local: { busy: true } });
  assert.equal((busy.match(/disabled/g) || []).length >= 2, true, "both buttons are disabled while the request runs");
  for (const status of ["done", "cancelled", "expired", "failed"]) {
    const settled = cardMarkup(card, { now, local: { status } });
    assert.doesNotMatch(settled, /data-ora-confirm=|data-ora-cancel=/, status);
    assert.match(settled, new RegExp(`data-status="${status}"`));
  }
  const expired = cardMarkup(card, { now: Date.parse("2026-11-30T12:20:00Z") });
  assert.match(expired, /data-status="expired"/);
  assert.doesNotMatch(expired, /data-ora-confirm=/);
  assert.deepEqual(confirmCardState(card, {}, now), { status: "pending", remainingMs: 870_000 });
  assert.equal(confirmCardState({ ...card, status: "done" }, {}, now).status, "done");
});

test("a pending action becomes a confirm card once", () => {
  const pending = { actionId: "a2", title: "Release payment", amount: 300, finance: true, expiresAt: "2030-01-01T00:00:00Z" };
  assert.deepEqual(cardsForReply({ cards: [] }, pending).map((card) => [card.type, card.actionId]), [["confirm", "a2"]]);
  assert.equal(cardsForReply({ cards: [{ type: "confirm", actionId: "a2" }] }, pending).length, 1);
  assert.equal(cardsForReply({ cards: [{ type: "tasks", items: [] }] }, null).length, 1);
});

test("server replies and refusals map onto the panel", () => {
  assert.deepEqual(oraErrorFromBody({ error: "action_expired", message: "This confirmation expired." }), { message: "This confirmation expired.", code: "action_expired" });
  assert.equal(oraErrorFromBody(null).message, "Ora could not answer right now. Try again.");
  assert.equal(oraErrorFromBody({ message: "x".repeat(400) }, "fallback").message, "fallback");
  assert.equal(statusFromErrorCode("action_expired"), "expired");
  assert.equal(statusFromErrorCode("action_not_pending"), "settled");
  assert.equal(statusFromErrorCode("rate_limited"), "");
  const stored = { status: "done", message: { id: "m1", role: "assistant", content: "Milestone released.", cards: [{ type: "notice", tone: "success", text: "Paid" }], source: "rules" }, cards: [] };
  assert.deepEqual(replyMessage(stored), { id: "m1", role: "assistant", content: "Milestone released.", cards: [{ type: "notice", tone: "success", text: "Paid" }], source: "rules" });
  assert.equal(replyMessage({ message: "Plain", cards: [{ type: "link", label: "Open", href: "/app" }] }).cards.length, 1);
  assert.equal(replyMessage({}).content, "");
});

test("the launcher is wired for clients, freelancers and admins in the console, lazy-loads the panel and owns ⌘K / Ctrl K", async () => {
  const [main, launcher, panel, index, css, assistant] = await Promise.all([
    read("public/goworkora/main.js"),
    read("public/goworkora/features/ora/launcher.js"),
    read("public/goworkora/features/ora/experience.js"),
    read("public/goworkora/index.html"),
    read("public/goworkora/styles/features/ora.css"),
    read("public/goworkora/features/assistant/experience.js"),
  ]);
  assert.match(main, /import \{ syncOraLauncher \} from '\.\/features\/ora\/launcher\.js\?v=[\w-]+';/);
  assert.match(main, /const adminConsole=Boolean\(authReady&&currentUser&&currentRole\(\)==='admin'&&String\(locationRoute\(\)\)\.startsWith\('\/app\/admin'\)\)/);
  assert.match(main, /enabled:\(\(isWorkspaceMember\(\)&&\['client','freelancer'\]\.includes\(currentRole\(\)\)\)\|\|adminConsole\)&&!isViewingAs\(\)/, "never in a view-as session");
  assert.match(main, /isViewingAs \} from '\.\/features\/admin-view-as\/session\.js/);
  assert.ok((main.match(/syncOra\(\)/g) || []).length >= 3, "synced on header updates and every route render");
  assert.match(index, /styles\/features\/ora\.css\?v=[\w-]+/);
  assert.match(launcher, /import\(PANEL_MODULE\)/);
  assert.doesNotMatch(launcher, /^import .*experience\.js/m, "the panel is not loaded until first open");
  assert.match(launcher, /addEventListener\('keydown', onKeydown, true\)/);
  assert.match(launcher, /event\.preventDefault\(\);/);
  assert.match(launcher, /if \(!launcher\.enabled\) return;\n\s+\/\/ Keep the browser/);
  assert.match(launcher, /ORA_FLAG = 'ask_ora'/);
  assert.match(launcher, /launcher\.userId !== userId\)\) teardownPanel\(\)/, "another account never sees the previous chat");
  assert.match(panel, /role="dialog" aria-modal="true" aria-label="Ask Ora"/);
  assert.match(panel, /aria-live="polite"/);
  assert.match(panel, /functions\.invoke\('ask-ora'/);
  assert.match(panel, /action: 'confirm', actionId: id, idempotencyKey: local\.key/);
  assert.match(panel, /from\('ora_conversations'\)\.select\('id,title,updated_at'\)/);
  assert.match(panel, /from\('ora_messages'\)/);
  assert.match(panel, /action: 'clear_history'/);
  assert.match(panel, /action: 'delete_conversation'/);
  assert.ok(panel.includes(ORA_PRIVACY_NOTE.split(".")[0]) || panel.includes("ORA_PRIVACY_NOTE"));
  assert.match(css, /@media \(max-width: 720px\)/);
  assert.match(css, /\.ora-panel \{[^}]*width: 480px;/);
  for (const source of [launcher, panel, main]) assert.doesNotMatch(source, /addEventListener\('keydown'[^)]*\)\s*;?\s*\/\/.*ctrl\+k/i);
  assert.match(assistant, /Ask Ora anything about your account \(⌘K \/ Ctrl K\)/);
  assert.doesNotMatch(assistant, /ora\/launcher\.js/, "pages open Ora by event, never by a second import of the launcher");
  assert.match(assistant, /new CustomEvent\('gw:open-ora'/);
  assert.match(launcher, /addEventListener\('gw:open-ora'/);
});

test("AI-written content is labelled Ora; rule-based results keep their label", async () => {
  assert.equal(sourceLabel("ai"), "Ora");
  assert.equal(sourceLabel("rules"), "Automatic check");
  const files = ["features/assistant/experience.js", "features/assistant/workflow.js", "features/contracts/experience.js", "features/contracts/change-requests.js", "features/contracts/verified-delivery.js", "features/trust-admin/dispute-evidence.js", "features/admin-control/ai-assistant.js", "features/admin-control/ai-trust.js", "features/jobs/proposal-ranking.js", "features/messaging/experience.js"];
  for (const file of files) assert.doesNotMatch(await read(`public/goworkora/${file}`), /GoWorkora AI/, file);
});


test("markdown: headings, emphasis, lists, code, tables and in-app links; everything else is escaped", () => {
  const html = renderMarkdown("## Fees\n**Bold** and *italic* and _also_ with `code <b>` and snake_case_name\n\n| Item | Amount |\n|---|---:|\n| <x> | **$5** |\n\n```js\n<script>alert(1)</script>\n```\n\n1. one\n2. two");
  assert.match(html, /<h4 class="ora-h">Fees<\/h4>/);
  assert.match(html, /<strong>Bold<\/strong> and <em>italic<\/em> and <em>also<\/em>/);
  assert.match(html, /<code>code &lt;b&gt;<\/code>/);
  assert.match(html, /snake_case_name/, "underscores inside words are left alone");
  assert.match(html, /<table class="ora-table"><thead><tr><th>Item<\/th><th>Amount<\/th><\/tr><\/thead><tbody><tr><td>&lt;x&gt;<\/td><td><strong>\$5<\/strong><\/td><\/tr><\/tbody><\/table>/);
  assert.match(html, /<pre class="ora-code"><code>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/code><\/pre>/);
  assert.match(html, /<ol><li>one<\/li><li>two<\/li><\/ol>/);
  // XSS attempts never become markup.
  for (const attack of ["<img src=x onerror=alert(1)>", "<svg onload=alert(1)>", "\"><script>alert(1)</script>", "<a href=\"javascript:alert(1)\">x</a>", "**<iframe src=//evil>**", "`</code><img onerror=x>`", "| <img onerror=x> | b |\n|---|---|\n| c | d |"]) {
    const out = renderMarkdown(attack);
    assert.doesNotMatch(out, /<(img|svg|script|iframe|a\s)[^>]*?(onerror|onload|src=|href="javascript)/i, attack);
    assert.doesNotMatch(out, /<(img|svg|script|iframe)\b/i, attack);
  }
  // Links: only in-app paths become anchors.
  assert.match(renderMarkdown("[Open](/app/jobs/logo)"), /<a class="ora-link" href="\/app\/jobs\/logo" data-ora-route="\/app\/jobs\/logo">Open<\/a>/);
  for (const href of ["javascript:alert(1)", "https://evil.test", "//evil.test", "data:text/html,x", "/\\evil"]) {
    const out = renderMarkdown(`[click](${href})`);
    assert.doesNotMatch(out, /<a /, href);
    assert.match(out, /click/, href);
  }
  assert.equal(plainOraText("**Bold** `x` [Open](/app) ## no"), "Bold x Open ## no");
});

test("the SSE parser handles split chunks, several events, CRLF, comments and bad data", () => {
  const seen = [];
  const parser = createSseParser((name, data) => seen.push([name, data]));
  parser.push('event: meta\ndata: {"conversationId":"c1"}\n\nevent: del');
  parser.push('ta\ndata: {"text":"Hel"}\n');
  parser.push('\nevent: delta\r\ndata: {"text":"lo"}\r\n\r\n: keep-alive\n\n');
  parser.push('event: delta\ndata: not json\n\nevent: cards\ndata: {"cards":[{"type":"notice","text":"<x>"}]}\n\n');
  parser.push('event: done\ndata: {"message":{"id":"m1","content":"Hello"}}');
  parser.flush();
  assert.deepEqual(seen.map(([name]) => name), ["meta", "delta", "delta", "cards", "done"]);
  assert.equal(seen.filter(([name]) => name === "delta").map(([, data]) => data.text).join(""), "Hello");
  assert.equal(seen[3][1].cards[0].text, "<x>", "data is passed through as data, rendered escaped later");
  assert.equal(seen[4][1].message.id, "m1");
});

test("greeting, starters, counter and sidebar dates", () => {
  assert.equal(oraGreeting("Rayyan Muhammed", new Date(2026, 10, 30, 8)), "Good morning, Rayyan");
  assert.equal(oraGreeting("Rayyan", new Date(2026, 10, 30, 14)), "Good afternoon, Rayyan");
  assert.equal(oraGreeting("", new Date(2026, 10, 30, 21)), "Good evening");
  assert.equal(oraGreeting("someone@example.com", new Date(2026, 10, 30, 21)), "Good evening", "never greets an email address");
  assert.equal(oraStarters({}).length, 4);
  assert.equal(oraStarters({ taskSlug: "logo" })[1].label, "Top applicants for this task");
  assert.equal(oraStarters({ contractId: CONTRACT_ID })[0].label, "Status of this contract");
  assert.ok(oraStarters({}).every((item) => item.label && item.hint && !/\bjobs?\b/i.test(item.label)));
  assert.equal(oraCountVisible(0), false);
  assert.equal(oraCountVisible(1500), false);
  assert.equal(oraCountVisible(1850), true);
  const now = new Date("2026-11-30T15:00:00");
  assert.equal(relativeDate("2026-11-30T09:00:00", now), "Today");
  assert.equal(relativeDate("2026-11-29T09:00:00", now), "Yesterday");
  assert.equal(relativeDate("2026-11-27T09:00:00", now), "Fri");
  assert.match(relativeDate("2026-10-02T09:00:00", now), /Oct 2/);
});

test("choice chips carry a short display label and the precise message separately", () => {
  const html = cardMarkup({ type: "choices", prompt: "Which milestone?", options: [{ label: "Component library ($1,500)", message: "Fund Component library and specs on Product designer for a dispatch dashboard redesign" }, { label: "Same", message: "Same" }] });
  assert.match(html, /data-ora-send="Fund Component library and specs on Product designer for a dispatch dashboard redesign" data-ora-display="Component library \(\$1,500\)">Component library \(\$1,500\)</);
  assert.doesNotMatch(html.split("Same")[0].slice(-60), /data-ora-display="Same"/, "no display attribute when the label is the message");
});

test("estimate and message-draft cards escape everything; Send issues an explicit send command", () => {
  const estimate = cardMarkup({ type: "estimate", label: "<Logo>", engagement: "fixed", level: "intermediate", low: 250, high: 800, levels: [{ level: "entry", low: 150, high: 550 }, { level: "intermediate", low: 250, high: 800 }, { level: "expert", low: 400, high: 1300 }], reason: "<b>x</b>" });
  assert.match(estimate, /Typical price · &lt;Logo&gt;/);
  assert.match(estimate, /\$250–\$800/);
  assert.match(estimate, /is-current/);
  assert.match(estimate, /&lt;b&gt;x&lt;\/b&gt;/);
  const draft = cardMarkup({ type: "message_draft", to: "Priya <Raman>", body: "Hi Priya,\n\n</textarea><script>x</script>", canSend: true, purpose: "decline" });
  assert.match(draft, /data-ora-draft data-to="Priya &lt;Raman&gt;"/);
  assert.match(draft, /&lt;\/textarea&gt;&lt;script&gt;x&lt;\/script&gt;<\/textarea>/);
  assert.match(draft, /data-ora-draft-send/);
  assert.match(draft, /data-ora-draft-copy/);
  const noSend = cardMarkup({ type: "message_draft", to: "Ben", body: "Hi", canSend: false });
  assert.doesNotMatch(noSend, /data-ora-draft-send/);
  assert.match(noSend, /copy it into your first message/);
  assert.equal(draftSendMessage("Priya Raman", " Hi Priya,\n\nThanks. "), "Send Priya Raman: Hi Priya,\n\nThanks.");
});

test("a confirm card shows the amount once even when an older reply also listed it", () => {
  const html = cardMarkup({ type: "confirm", actionId: "a", kind: "fund_milestone", title: "Fund X", lines: [{ label: "Contract", value: "C" }, { label: "Amount", value: "$600 USD" }], amount: 600, finance: true, confirmLabel: "Continue to payment", expiresAt: "2099-01-01T00:00:00Z" });
  assert.equal((html.match(/>Amount</g) || []).length, 1);
  assert.match(html, /\$600 USD/);
});

test("the panel streams with fetch and the user's token, can stop, and keeps the drawer / full-screen choice safely", async () => {
  const [panel, launcher, css] = await Promise.all([
    read("public/goworkora/features/ora/experience.js"),
    read("public/goworkora/features/ora/launcher.js"),
    read("public/goworkora/styles/features/ora.css"),
  ]);
  assert.match(panel, /body: JSON\.stringify\(\{ \.\.\.payload, stream: true \}\)/);
  assert.match(panel, /headers: \{ 'Content-Type': 'application\/json', apikey: key, Authorization: `Bearer \$\{data\?\.session\?\.access_token \|\| key\}` \}/);
  assert.match(panel, /supabase\.auth\.getSession\(\)/);
  assert.match(panel, /new AbortController\(\)/);
  assert.match(panel, /data-ora-stop/);
  assert.match(panel, /createSseParser\(onEvent\)/);
  assert.match(panel, /function readLayout\(\) \{\n\s+try \{ return globalThis\.localStorage\?\.getItem\(LAYOUT_KEY\)/, "localStorage reads are wrapped");
  assert.match(panel, /function saveLayout\(value\) \{\n\s+try \{ globalThis\.localStorage\?\.setItem/, "localStorage writes are wrapped");
  assert.match(panel, /const isFull = \(\) => state\.layout === 'full' && !isPhone\(\);/, "phones stay full screen without the sidebar");
  assert.match(panel, /replaceLast: true/);
  assert.match(panel, /data-ora-regenerate/);
  assert.match(panel, /data-ora-copy/);
  assert.match(panel, /data-ora-edit/);
  assert.match(panel, /display: target\.dataset\.oraDisplay/);
  assert.match(panel, /renderMarkdown\(/);
  assert.doesNotMatch(panel, /innerHTML = [^;]*message\.content/, "reply text only reaches the page through the renderer");
  assert.match(launcher, /userId: launcher\.userId/);
  assert.match(css, /\.ora-panel\[data-layout="full"\] \.ora-side \{/);
  assert.match(css, /@keyframes ora-blink/);
  assert.match(css, /@media \(max-width: 720px\)[\s\S]*?\.ora-panel \.ora-side \{ display: none !important; \}/);
});

test("Markdown links may carry brackets in the label and stay escaped and in-app only", () => {
  assert.equal(renderMarkdown("[Fund [Phase A]](/app/contracts/x)"), '<p><a class="ora-link" href="/app/contracts/x" data-ora-route="/app/contracts/x">Fund [Phase A]</a></p>');
  assert.equal(renderMarkdown("Next: [Release [M2] <b>](/app/contracts/x) now"), '<p>Next: <a class="ora-link" href="/app/contracts/x" data-ora-route="/app/contracts/x">Release [M2] &lt;b&gt;</a> now</p>');
  assert.equal(renderMarkdown("[Fund [Phase A]](https://evil.test)"), "<p>Fund [Phase A]</p>");
  assert.doesNotMatch(renderMarkdown("[x [<img src=x onerror=alert(1)>]](/app/a)"), /<img/);
  assert.equal(renderMarkdown("a [b] c [d](/app/e)"), '<p>a [b] c <a class="ora-link" href="/app/e" data-ora-route="/app/e">d</a></p>');
  assert.equal(plainOraText("[Fund [Phase A]](/app/x) ok"), "Fund [Phase A] ok");
});
