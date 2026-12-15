import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  BILLING_PATH,
  PLAN_CATALOGUE,
  aiSourceLabel,
  checkoutPayload,
  lockSourceFromCode,
  normalizePlans,
  oraLockCopy,
  oraUsage,
  planAction,
  planCardsMarkup,
  planPrice,
  planSectionMarkup,
  planStatus,
  trialNote,
  upgradeHintMarkup,
  yearlyMonthsFree,
} from "../public/goworkora/shared/plans.js";
import { isOraLimitCode, isOraLockCode, oraLockMarkup, oraTrialMarkup } from "../public/goworkora/features/ora/workflow.js";
import { assistantUpgradeMarkup, isAssistantLockCode } from "../public/goworkora/features/assistant/workflow.js";
import { rankingUpgradeMarkup } from "../public/goworkora/features/jobs/proposal-ranking.js";
import {
  aiSettingsArgs,
  clientAiAccessArgs,
  clientAiPlanPanel,
  renderAiPlansAdmin,
} from "../public/goworkora/features/admin-control/ai-plans.js";
import { ADMIN_SECTIONS, activityPhrase, canOpenAdminSection } from "../public/goworkora/features/admin-control/workflow.js";
import { matchRoute } from "../public/goworkora/routing/site-routes.js";
import { safeStripeNavigationUrl } from "../public/goworkora/shared/security.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const esc = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
const NOON = "2026-12-14T12:00:00Z";
const ATTACK = '<img src=x onerror=alert(1)>"';

const trial = { allowed: true, source: "trial", plan: "pro", trial_ends_at: NOON, trial_days_left: 9, subscription: null, ora_monthly_limit: 1000, ora_used_this_month: 120, override: null };
const free = { allowed: false, source: "free", plan: "free", trial_ends_at: "2026-11-01T12:00:00Z", trial_days_left: 0, subscription: null, ora_monthly_limit: 0, ora_used_this_month: 0, override: null };
const sub = (extra = {}) => ({ plan: "pro", status: "active", interval: "month", current_period_end: NOON, cancel_at_period_end: false, payer: true, past_due: false, ...extra });
const paid = (extra = {}, top = {}) => ({ allowed: true, source: "subscription", plan: extra.plan || "pro", trial_days_left: 0, subscription: sub(extra), ora_monthly_limit: 1000, ora_used_this_month: 3, override: null, ...top });

test("the catalogue matches the plans the owner set: Free, Pro $29/$290, Team $79/$790 for 5, Freelancer Pro $19/$190", () => {
  assert.deepEqual(PLAN_CATALOGUE.map((plan) => [plan.plan_code, plan.monthly_price_minor, plan.yearly_price_minor, plan.seats]), [
    ["free", 0, 0, 1], ["pro", 2900, 29000, 1], ["team", 7900, 79000, 5], ["freelancer_pro", 1900, 19000, 1],
  ]);
  // Clients see Free / Pro / Team; freelancers see Free / Freelancer Pro.
  assert.deepEqual(normalizePlans([]).map((plan) => plan.plan_code), ["free", "pro", "team"]);
  assert.deepEqual(normalizePlans([], "freelancer").map((plan) => plan.plan_code), ["free", "freelancer_pro"]);
  assert.equal(yearlyMonthsFree(PLAN_CATALOGUE[1]), 2);
  assert.deepEqual(planPrice(PLAN_CATALOGUE[1], "year"), { amount: "$290", per: "a year", note: "2 months free" });
  assert.deepEqual(planPrice(PLAN_CATALOGUE[2], "month"), { amount: "$79", per: "a month", note: "" });
  // Bad rows from the table never replace a good plan.
  assert.equal(normalizePlans([{ plan_code: "pro", monthly_price_minor: "nope", yearly_price_minor: 1 }, { plan_code: "gold", monthly_price_minor: 1, yearly_price_minor: 1 }]).length, 3);
  assert.equal(normalizePlans([{ plan_code: "pro", name: "Pro", monthly_price_minor: 3100, yearly_price_minor: 31000, seats: 1, sort_order: 2 }])[1].monthly_price_minor, 3100);
});

test("checkout sends only a paid plan and a billing period", () => {
  assert.deepEqual(checkoutPayload("pro", "month"), { plan: "pro", interval: "month" });
  assert.deepEqual(checkoutPayload("team", "year"), { plan: "team", interval: "year" });
  assert.deepEqual(checkoutPayload("freelancer_pro", "month"), { plan: "freelancer_pro", interval: "month" });
  for (const [plan, interval] of [["free", "month"], ["pro", "week"], ["team", ""], ["<x>", "year"], [undefined, undefined]]) {
    assert.equal(checkoutPayload(plan, interval), null, `${plan}/${interval}`);
  }
  const page = read("public/goworkora/pages/account-pages.js");
  return page.then((source) => {
    assert.match(source, /functions\.invoke\("stripe-subscription-checkout", \{ body \}\)/);
    assert.match(source, /const body = checkoutPayload\(plan, interval\);/);
    assert.match(source, /functions\.invoke\("stripe-billing-portal", \{ body: \{\} \}\)/);
    assert.match(source, /safeStripeNavigationUrl\(result\?\.data\?\.checkoutUrl\)/);
    assert.match(source, /safeStripeNavigationUrl\(result\?\.data\?\.portalUrl\)/);
    // After Stripe, poll every 2 seconds for about 20 seconds while the webhook writes the plan.
    assert.match(source, /attempt < 10[\s\S]{0,60}await wait\(2000\)/);
    assert.match(source, /Activating your plan…/);
    assert.match(source, /const withPlan = \(client \|\| role === "freelancer"\) && !isViewingAs\(\);/, "clients and freelancers, never in a view-as session");
  });
});

test("the Stripe billing portal is an allowed destination; look-alikes are not", () => {
  assert.equal(safeStripeNavigationUrl("https://billing.stripe.com/p/session/test_123"), "https://billing.stripe.com/p/session/test_123");
  assert.equal(safeStripeNavigationUrl("https://billing.stripe.com.evil.test/p"), null);
  assert.equal(safeStripeNavigationUrl("http://billing.stripe.com/p"), null);
});

test("plan status lines: trial, renews, cancels, past due and team members", () => {
  assert.match(planStatus(trial).line, /^9 days left · ends Dec 14, 2026\./);
  assert.equal(planStatus(trial).name, "Pro trial");
  assert.match(planStatus(paid()).line, /^Renews on Dec 14, 2026 \(monthly\)\.$/);
  assert.match(planStatus(paid({ cancel_at_period_end: true })).line, /^Cancels on Dec 14, 2026\. AI stays on until then\.$/);
  assert.equal(planStatus(paid({ status: "past_due", past_due: true })).tone, "danger");
  assert.match(planStatus(paid({ status: "past_due", past_due: true })).line, /Update your card in Manage billing/);
  const member = paid({ plan: "team", payer: false }, { source: "team_seat", plan: "team" });
  assert.equal(planStatus(member).line, "Covered by your team’s plan.");
  assert.equal(planStatus(free).name, "Free");
  assert.equal(planStatus({ ...free, source: "admin_off" }).tone, "danger");
  assert.match(planStatus({ ...free, source: "team_full" }).line, /all of its seats are in use/);
});

test("the plan section shows usage, the right buttons and escapes everything from the server", () => {
  const html = planSectionMarkup({ entitlement: trial, plans: [{ plan_code: "pro", name: `Pro ${ATTACK}`, monthly_price_minor: 2900, yearly_price_minor: 29000, seats: 1, sort_order: 2 }] });
  assert.doesNotMatch(html, /<img/);
  assert.ok(html.includes(esc(`Pro ${ATTACK}`)));
  assert.match(html, /Ora messages this month<\/span><strong>120 of 1,000<\/strong>/);
  assert.match(html, /role="meter"[^>]*aria-valuenow="120"/);
  assert.match(html, /data-plan-checkout="pro">Keep Pro after the trial</);
  assert.match(html, /data-plan-checkout="team">Choose Team</);
  assert.doesNotMatch(html, /Manage billing<\/button>/, "no portal button for someone who has never paid");

  const payer = planSectionMarkup({ entitlement: paid() });
  assert.match(payer, /data-plan-portal>Manage billing<\/button>/);
  assert.match(payer, /data-plan-card="pro"[\s\S]*?Your plan<\/span>/);
  assert.match(payer, /data-plan-portal>Switch in Manage billing<\/button>/);

  const member = planSectionMarkup({ entitlement: paid({ plan: "team", payer: false }, { source: "team_seat", plan: "team" }) });
  assert.doesNotMatch(member, /data-plan-portal|data-plan-checkout/);
  assert.match(member, /Covered by your team/);

  const locked = planSectionMarkup({ entitlement: free });
  assert.doesNotMatch(locked, /Ora messages this month/);
  assert.match(locked, /data-plan-card="free"[\s\S]*?Current</);
  assert.equal(planAction("free", trial).label, "Always free");

  const error = planSectionMarkup({ entitlement: null, error: `Oops ${ATTACK}` });
  assert.match(error, /role="alert">Oops &lt;img/);
});

test("the Monthly / Yearly switch shows yearly prices and the two free months", () => {
  const yearly = planCardsMarkup([], { interval: "year", entitlement: free });
  assert.match(yearly, /data-plan-interval="year" aria-pressed="true">Yearly <small>2 months free<\/small>/);
  assert.match(yearly, /<strong>\$290<\/strong><span>a year<\/span><em>2 months free<\/em>/);
  assert.match(yearly, /<strong>\$790<\/strong>/);
  const monthly = planCardsMarkup([], { interval: "month", entitlement: free });
  assert.match(monthly, /<strong>\$29<\/strong><span>a month<\/span><\/p>/);
  assert.equal(oraUsage(free), null);
  assert.deepEqual(oraUsage(trial), { used: 120, limit: 1000, percent: 12 });
});

test("Ask Ora picks its lock screen by why AI is off", () => {
  const ended = oraLockMarkup("free");
  assert.match(ended, /<h3 id="ora-lock-title">Ask Ora is part of GoWorkora Pro<\/h3>/);
  assert.match(ended, /free Pro trial has ended/);
  assert.match(ended, new RegExp(`href="${BILLING_PATH}" data-ora-leave="${BILLING_PATH}">See plans</a>`));
  assert.match(ended, /data-ora-not-now>Not now</);
  const off = oraLockMarkup("admin_off");
  assert.match(off, /turned off for your account/);
  assert.match(off, /data-ora-leave="\/app\/support">Contact support/);
  assert.doesNotMatch(off, /See plans/);
  assert.match(oraLockMarkup("team_full"), /part of your team’s plan[\s\S]*seats are in use/);
  assert.match(oraLockMarkup('"><script>'), /data-ora-lock="&quot;&gt;&lt;script&gt;"/);
  assert.equal(oraLockCopy("unknown").heading, "Ask Ora is part of GoWorkora Pro");
  // A 402 locks the panel; the code says why when the entitlement isn't known yet.
  assert.equal(isOraLockCode("ai_upgrade_required"), true);
  assert.equal(isOraLockCode("ai_disabled_by_admin"), true);
  assert.equal(isOraLockCode("ora_monthly_limit"), false);
  assert.equal(isOraLimitCode("ora_monthly_limit"), true);
  assert.equal(lockSourceFromCode("ai_disabled_by_admin", trial), "admin_off");
  assert.equal(lockSourceFromCode("ai_upgrade_required", { allowed: false, source: "team_full" }), "team_full");
  assert.equal(lockSourceFromCode("ai_upgrade_required", null), "free");
});

test("the trial shows a quiet line in Ora's greeting", () => {
  assert.equal(oraTrialMarkup(trial), '<p class="ora-trial">Pro trial · 9 days left</p>');
  assert.equal(trialNote({ ...trial, trial_days_left: 1 }), "Pro trial · 1 day left");
  assert.equal(oraTrialMarkup(paid()), "");
  assert.equal(oraTrialMarkup(free), "");
});

test("the Ora panel swaps the chat for the lock screen and keeps history deletion", async () => {
  const panel = await read("public/goworkora/features/ora/experience.js");
  assert.match(panel, /supabase\.rpc\('my_ai_entitlement'\)/);
  assert.match(panel, /body\.innerHTML = state\.view === 'history' \? historyMarkup\(\) : locked \? oraLockMarkup\(state\.locked, MARK\) : chatMarkup\(\);/);
  assert.match(panel, /form\.hidden = locked;/);
  assert.match(panel, /isOraLockCode\(error\.code\)[\s\S]{0,400}state\.locked = lockSourceFromCode/);
  assert.match(panel, /state\.error = \{ text: error\.message, notice: true \}/);
  assert.match(panel, /class="ora-inline-notice" role="status"/);
  // History (and its delete buttons) stays reachable from the header while locked.
  assert.match(panel, /historyButton\.addEventListener\('click'/);
  assert.match(panel, /invoke\(\{ action: 'delete_conversation'/);
});

test("the hiring assistant shows an upgrade card with the free form as the way forward", async () => {
  const card = assistantUpgradeMarkup("free");
  assert.match(card, /<h2 id="aia-upgrade-title">The AI hiring assistant is part of GoWorkora Pro<\/h2>/);
  assert.match(card, /data-aia-route="\/app\/settings\/billing">See plans</);
  assert.match(card, /data-aia-route="\/app\/jobs\/new">Post a task with the form instead</);
  assert.doesNotMatch(assistantUpgradeMarkup("admin_off"), /See plans/);
  assert.match(assistantUpgradeMarkup('<b>'), /data-aia-upgrade="&lt;b&gt;"/);
  assert.equal(isAssistantLockCode("ai_upgrade_required"), true);
  const page = await read("public/goworkora/features/assistant/experience.js");
  assert.match(page, /\$\{state\.locked \? assistantUpgradeMarkup\(state\.locked\) : `<form class="aia-composer"/);
  assert.match(page, /throw Object\.assign\(new Error\(message\), \{ code \}\);/);
});

test("upgrade notes appear only with an upgrade object, link to billing and escape the source", async () => {
  assert.equal(upgradeHintMarkup(null, "AI ranking"), "");
  assert.equal(rankingUpgradeMarkup(undefined), "");
  const hint = rankingUpgradeMarkup({ plan: "free", source: "free", href: "javascript:alert(1)" });
  assert.equal(hint, '<p class="gw-upgrade-hint"><span>AI ranking is part of Pro.</span> <a href="/app/settings/billing" data-route="/app/settings/billing">Upgrade</a></p>');
  assert.doesNotMatch(hint, /javascript/, "the server's href is never used");
  assert.doesNotMatch(upgradeHintMarkup({ source: "admin_off" }, "AI ranking"), /<a /);
  assert.match(upgradeHintMarkup({ source: "free" }, `<x>`, { routeAttr: 'onclick="x"' }), /&lt;x&gt; is part of Pro\.<\/span> <a href="\/app\/settings\/billing" data-route=/);

  const jobs = await read("public/goworkora/features/jobs/experience.js");
  assert.equal((jobs.match(/upgrade=loaded\.upgrade/g) || []).length, 2);
  const contracts = await read("public/goworkora/features/contracts/experience.js");
  assert.match(contracts, /upgradeHintMarkup\(draft\.upgrade, 'Drafting a plan with AI'\)/);
  assert.match(contracts, /upgradeHintMarkup\(upgrade, 'Suggesting a checklist with AI'\)/);
  assert.match(contracts, /upgradeHintMarkup\(check\.data\.upgrade, 'The AI delivery check'\)/);
  assert.match(contracts, /AI_LOCK_CODES\.includes\(\(await functionError\(result\.error, ''\)\)\.code\)/);
});

test("admin AI & plan panel: plain words, escaped reason, actions only with finance.adjust", () => {
  const status = {
    ...paid({ cancel_at_period_end: true }), override: "on", access_reason: `Goodwill ${ATTACK}`,
    trial_ends_at: "2026-11-20T12:00:00Z", trial_days_left: 0,
    usage: { requests_30d: 42, input_tokens_30d: 120000, output_tokens_30d: 9000, cache_read_tokens_30d: 50000, cost_usd_30d: 1.234 },
  };
  const html = clientAiPlanPanel(status, ["users.read", "finance.adjust"], esc, new Date("2026-12-01T12:00:00Z"));
  assert.doesNotMatch(html, /<img/);
  assert.ok(html.includes(esc(`Goodwill ${ATTACK}`)));
  assert.match(html, /<dt>Why<\/dt><dd>Paid plan<\/dd>/);
  assert.match(html, /Pro · monthly · active · cancels Dec 14, 2026 · paid by this client/);
  assert.match(html, /<strong>\$1\.23<\/strong><span>AI cost, 30 days<\/span>/);
  assert.match(html, /data-ai-access="on" disabled>Turn AI on/);
  assert.match(html, /data-ai-access="off" class="admin-danger-button" >Turn AI off/);
  assert.match(html, /data-ai-access="plan" >Follow plan/);
  assert.match(html, /data-ai-override="on"/);
  assert.match(html, /min="2026-12-02" max="2027-12-01"/);
  const readOnly = clientAiPlanPanel(status, ["users.read"], esc);
  assert.doesNotMatch(readOnly, /data-ai-access|admin-ai-trial-form/);
  assert.equal(clientAiPlanPanel(null, [], esc), "");
  assert.match(clientAiPlanPanel({ unavailable: true }, [], esc), /could not be loaded/);
  assert.equal(aiSourceLabel("team_full"), "Team plan is full (no seat left)");
});

test("admin AI access and settings calls send exactly what the database functions take", () => {
  assert.deepEqual(clientAiAccessArgs("u1", "off", "  Abuse report  "), { p_user_id: "u1", p_mode: "off", p_trial_ends_at: null, p_reason: "Abuse report" });
  const extended = clientAiAccessArgs("u1", "plan", "Extend for onboarding", "2027-01-15");
  assert.equal(extended.p_mode, "plan");
  assert.equal(new Date(extended.p_trial_ends_at).getDate(), 15);
  assert.equal(clientAiAccessArgs("u1", "maybe", "x"), null);
  assert.equal(clientAiAccessArgs("u1", "on", "x", "not-a-date"), null);
  assert.deepEqual(aiSettingsArgs("claude-opus-5-5", "21", "Try Opus"), { args: { p_ora_model: "claude-opus-5-5", p_trial_days: 21, p_reason: "Try Opus" } });
  assert.match(aiSettingsArgs("gpt", 14, "x").error, /Sonnet 5\.5 or Claude Opus 5\.5/);
  assert.match(aiSettingsArgs("claude-sonnet-5-5", 91, "x").error, /0 to 90/);
  assert.match(aiSettingsArgs("claude-sonnet-5-5", 1.5, "x").error, /0 to 90/);
});

test("admin AI plans & cost: totals, cost by feature, top clients linked, settings gated", () => {
  const payload = {
    days: 30,
    settings: { enabled: true, ora_model: "claude-opus-5-5", trial_days: 14 },
    plans: [{ plan: "pro", active: 3 }, { plan: "team", active: 1 }],
    total_cost_usd: 12.5,
    by_feature: [{ feature: "ask_ora", requests: 1200, cost_usd: 10 }, { feature: "proposal_review", requests: 30, cost_usd: 2.5 }],
    clients: [{ user_id: "11111111-1111-4111-8111-111111111111", display_name: `Ada ${ATTACK}`, requests: 900, cost_usd: 9, plan: "pro", source: "trial" }],
  };
  const html = renderAiPlansAdmin(payload, ["finance.read", "settings.manage"], esc);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /<span>AI cost<\/span><strong>\$12\.50<\/strong>/);
  assert.match(html, /<span>Active Pro plans<\/span><strong>3<\/strong>/);
  assert.match(html, /<span>Active Team plans<\/span><strong>1<\/strong>/);
  assert.match(html, /<td>Ask Ora<\/td><td>1,200<\/td><td>\$10\.00<\/td>/);
  assert.match(html, /<td>AI applicant ranking<\/td>/);
  assert.match(html, /href="\/app\/admin\/users\/11111111-1111-4111-8111-111111111111" data-admin-route=/);
  assert.match(html, /<td>Pro \(trial\)<\/td><td>Free Pro trial<\/td>/);
  assert.match(html, /<option value="claude-opus-5-5" selected>Claude Opus 5\.5<\/option>/);
  assert.match(html, /name="trial_days" min="0" max="90" step="1" value="14"/);
  assert.doesNotMatch(renderAiPlansAdmin(payload, ["finance.read"], esc), /admin-ai-settings-form/);
  assert.match(renderAiPlansAdmin({ days: 7, settings: { enabled: false } }, ["finance.read"], esc), /not enforced: AI is free for everyone[\s\S]*No AI requests in this period/);
});

test("the admin section, route and audit labels exist with finance.read gating", () => {
  const section = ADMIN_SECTIONS.find((item) => item.key === "ai-plans");
  assert.equal(section?.permission, "finance.read");
  assert.equal(canOpenAdminSection("ai-plans", ["marketplace.read"]), false);
  assert.equal(canOpenAdminSection("ai-plans", ["finance.read"]), true);
  assert.deepEqual(matchRoute("/app/admin/ai-plans")?.roles, ["admin"]);
  assert.equal(activityPhrase("client.ai_access_updated"), "changed the AI access of");
  assert.match(activityPhrase("ai_settings.updated"), /^changed the AI plan settings/);
});

test("the plan section and admin AI controls are wired into their pages", async () => {
  const [account, admin, index, css] = await Promise.all([
    read("public/goworkora/pages/account-pages.js"),
    read("public/goworkora/features/admin-control/experience.js"),
    read("public/goworkora/index.html"),
    read("public/goworkora/styles/features/plans.css"),
  ]);
  assert.match(account, /if \(showPlan\) bindPlanSection\(context, planData\);/);
  assert.match(account, /planData\.entitlement\?\.source !== "not_client"/);
  assert.match(admin, /payload\.aiPlan = await loadClientAiStatus\(/);
  assert.match(admin, /bindClientAiPlan\(\{ route, supabase, onReload, onHighRisk, onNotice, onError \}\)/);
  assert.match(admin, /else if \(route\.section === 'ai-plans'\) content = renderAiPlansAdmin\(view\.payload, permissions, esc\);/);
  assert.match(index, /styles\/features\/plans\.css\?v=/);
  // Phone widths: the cards stack and nothing is wider than the screen.
  assert.match(css, /@media \(max-width: 900px\) \{\n {2}\.gw-plan-cards \{ grid-template-columns: 1fr; \}/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,6}\b/i, "colours come from the design tokens");
});
