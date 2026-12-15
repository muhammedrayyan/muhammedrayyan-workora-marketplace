// Client plans: Free, Pro and Team. The server decides who may use AI
// (client_ai_entitlement in 20261201130000_client_plans.sql); the web app
// reads my_ai_entitlement() only to choose what to show: the plan & billing
// page, the Ask Ora lock screen, the hiring assistant's upgrade card and the
// small "part of Pro" notes next to AI results. Prices are USD; the catalogue
// below mirrors the subscription_plans seed and is the fallback when the
// table can't be read (the public pricing page never queries data).

import { taskWording } from './server-text.js?v=fl-pages-20261129';

export const BILLING_PATH = '/app/settings/billing';
export const PLAN_CODES = Object.freeze(['free', 'pro', 'team', 'freelancer_pro']);
export const PAID_PLAN_CODES = Object.freeze(['pro', 'team', 'freelancer_pro']);
// Which plans each kind of account sees (Freelancer Pro: Ora for freelancers).
const AUDIENCE_PLANS = { client: ['free', 'pro', 'team'], freelancer: ['free', 'freelancer_pro'] };
export const BILLING_INTERVALS = Object.freeze(['month', 'year']);
// Error codes the AI-only functions answer with (HTTP 402).
export const AI_LOCK_CODES = Object.freeze(['ai_upgrade_required', 'ai_disabled_by_admin']);
export const ORA_LIMIT_CODE = 'ora_monthly_limit';
export const ACTIVE_SUBSCRIPTION_STATUSES = Object.freeze(['active', 'trialing', 'past_due']);

export const PLAN_CATALOGUE = Object.freeze([
  Object.freeze({ plan_code: 'free', name: 'Free', monthly_price_minor: 0, yearly_price_minor: 0, seats: 1, ora_monthly_messages: 0, ai_enabled: false, sort_order: 1 }),
  Object.freeze({ plan_code: 'pro', name: 'Pro', monthly_price_minor: 2900, yearly_price_minor: 29000, seats: 1, ora_monthly_messages: 1000, ai_enabled: true, sort_order: 2 }),
  Object.freeze({ plan_code: 'team', name: 'Team', monthly_price_minor: 7900, yearly_price_minor: 79000, seats: 5, ora_monthly_messages: 1000, ai_enabled: true, sort_order: 3 }),
  Object.freeze({ plan_code: 'freelancer_pro', name: 'Freelancer Pro', monthly_price_minor: 1900, yearly_price_minor: 19000, seats: 1, ora_monthly_messages: 1000, ai_enabled: true, sort_order: 4 }),
]);

// Every AI feature in plain words, with what a Free client does instead.
export const AI_FEATURES = Object.freeze([
  Object.freeze({ key: 'briefing', name: 'Monday briefing from Ora', pro: 'Every Monday, Ora tells you what matters this week, flags milestones at risk of slipping and lists the week ahead.', free: 'The weekly numbers and what’s waiting on you.' }),
  Object.freeze({ key: 'ora', name: 'Ask Ora', pro: 'Ask about your tasks, proposals, contracts and payments with ⌘K / Ctrl K, and have Ora prepare the next step for you to confirm.', free: 'Find everything yourself in your dashboard.' }),
  Object.freeze({ key: 'drafting', name: 'AI task drafting', pro: 'Describe the work in a few sentences and Hire with AI writes the whole task post, with milestones and screening questions.', free: 'Post tasks with the form.' }),
  Object.freeze({ key: 'ranking', name: 'AI applicant ranking', pro: 'Ora reads each proposal and tells you which ones were written for your task.', free: 'A rule-based match score for every proposal.' }),
  Object.freeze({ key: 'delivery', name: 'AI delivery checks', pro: 'Ora suggests a definition of done and reviews submitted work against it, flagging what to look at.', free: 'An automatic checklist you can edit, and your own review.' }),
  Object.freeze({ key: 'plans', name: 'AI contract plans', pro: 'Turn a contract into priced milestones, checklists and to-dos in about a minute.', free: 'Add milestones by hand.' }),
]);

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
const esc = escapeHtml;

const PLAN_NAMES = { free: 'Free', pro: 'Pro', team: 'Team', freelancer_pro: 'Freelancer Pro' };
export const planName = (code) => PLAN_NAMES[code] || 'Free';

/** The plans to show, in order: table rows when they look right, else the catalogue. */
export function normalizePlans(rows, audience = 'client') {
  const byCode = new Map(PLAN_CATALOGUE.map((plan) => [plan.plan_code, plan]));
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !PLAN_CODES.includes(row.plan_code)) continue;
    const monthly = Number(row.monthly_price_minor);
    const yearly = Number(row.yearly_price_minor);
    if (!Number.isFinite(monthly) || !Number.isFinite(yearly) || monthly < 0 || yearly < 0) continue;
    byCode.set(row.plan_code, { ...byCode.get(row.plan_code), ...row, monthly_price_minor: monthly, yearly_price_minor: yearly, seats: Number(row.seats) || 1, ora_monthly_messages: Number(row.ora_monthly_messages) || 0 });
  }
  const shown = AUDIENCE_PLANS[audience] || AUDIENCE_PLANS.client;
  return [...byCode.values()].filter((plan) => shown.includes(plan.plan_code)).sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
}

/** "$29" for whole dollars, "$29.50" otherwise. */
export function formatPlanUsd(minor) {
  const value = Math.max(0, Number(minor) || 0) / 100;
  const whole = Number.isInteger(value);
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(value);
}

/** Whole months saved by paying yearly (2 for $29 / $290). */
export function yearlyMonthsFree(plan) {
  const monthly = Number(plan?.monthly_price_minor) || 0;
  const yearly = Number(plan?.yearly_price_minor) || 0;
  if (!monthly || !yearly) return 0;
  return Math.max(0, Math.round((monthly * 12 - yearly) / monthly));
}

export function planPrice(plan, interval = 'month') {
  const yearly = interval === 'year';
  const minor = yearly ? plan?.yearly_price_minor : plan?.monthly_price_minor;
  if (!Number(minor)) return { amount: '$0', per: 'forever', note: '' };
  const months = yearly ? yearlyMonthsFree(plan) : 0;
  return { amount: formatPlanUsd(minor), per: yearly ? 'a year' : 'a month', note: months ? `${months} months free` : '' };
}

/** The body for stripe-subscription-checkout, or null for anything else. */
export function checkoutPayload(plan, interval) {
  if (!PAID_PLAN_CODES.includes(plan) || !BILLING_INTERVALS.includes(interval)) return null;
  return { plan, interval };
}

/** The server's message and code from a failed function call (FunctionsHttpError). */
export async function functionError(error, fallback) {
  let body = null;
  try { body = await error?.context?.clone?.().json(); } catch {
    try { body = await error?.context?.json?.(); } catch { /* not JSON */ }
  }
  const message = typeof body?.message === 'string' && body.message.trim() && body.message.length < 300 ? taskWording(body.message) : fallback;
  return { message, code: typeof body?.error === 'string' ? body.error : '', status: Number(error?.context?.status) || 0 };
}

export const isAiLocked = (entitlement) => Boolean(entitlement && entitlement.allowed === false);
export const hasActiveSubscription = (entitlement) => Boolean(entitlement?.subscription && ACTIVE_SUBSCRIPTION_STATUSES.includes(entitlement.subscription.status));

export function formatPlanDate(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

const dayWord = (count) => `${count} day${Number(count) === 1 ? '' : 's'}`;

/** "Pro trial · 9 days left" during the free trial, otherwise ''. */
export function trialNote(entitlement) {
  if (entitlement?.source !== 'trial' || !entitlement.allowed) return '';
  const days = Math.max(0, Number(entitlement.trial_days_left) || 0);
  const name = entitlement.plan === 'freelancer_pro' ? 'Freelancer Pro' : 'Pro';
  return days ? `${name} trial · ${dayWord(days)} left` : `${name} trial · ends today`;
}

/** Why AI is (or isn't) on, in plain words, for administrators. */
export function aiSourceLabel(source) {
  return ({
    not_enforced: 'AI is free for everyone (plans not enforced)',
    not_client: 'Not a client account',
    admin_off: 'Turned off by an administrator',
    admin_on: 'Turned on by an administrator',
    subscription: 'Paid plan',
    team_seat: "A seat on the company's Team plan",
    trial: 'Free Pro trial',
    free: 'Free plan (trial ended)',
    team_full: "Team plan is full (no seat left)",
    unavailable: 'Plan could not be read',
  })[source] || 'Unknown';
}

/**
 * The plan headline and status line for the plan & billing page.
 * tone: 'ok' | 'warning' | 'danger' | 'neutral'.
 */
export function planStatus(entitlement) {
  const e = entitlement || {};
  const sub = hasActiveSubscription(e) ? e.subscription : null;
  const until = formatPlanDate(sub?.current_period_end);
  if (e.source === 'admin_off') return { name: planName(e.plan), line: 'AI features are turned off for your account. Contact GoWorkora support if you think this is a mistake.', tone: 'danger' };
  if (sub && sub.past_due) return { name: planName(sub.plan), line: sub.payer ? 'Your last payment didn’t go through. Update your card in Manage billing to keep your plan.' : 'Your team’s last payment didn’t go through. Ask your team’s billing admin to update the card.', tone: 'danger' };
  if (sub && !sub.payer && sub.plan === 'team') return { name: 'Team', line: 'Covered by your team’s plan.', tone: 'ok' };
  if (sub && sub.cancel_at_period_end) return { name: planName(sub.plan), line: until ? `Cancels on ${until}. AI stays on until then.` : 'Cancels at the end of this billing period.', tone: 'warning' };
  if (sub) return { name: planName(sub.plan), line: until ? `Renews on ${until}${sub.interval === 'year' ? ' (yearly)' : sub.interval === 'month' ? ' (monthly)' : ''}.` : 'Active.', tone: 'ok' };
  if (e.source === 'trial') {
    const ends = formatPlanDate(e.trial_ends_at);
    const days = Math.max(0, Number(e.trial_days_left) || 0);
    const freelancer = e.plan === 'freelancer_pro';
    return { name: freelancer ? 'Freelancer Pro trial' : 'Pro trial', line: `${days ? `${dayWord(days)} left` : 'Ends today'}${ends ? ` · ends ${ends}` : ''}. After that, ${freelancer ? 'Ask Ora needs Freelancer Pro' : 'AI features need Pro or Team'}; everything else stays free.`, tone: days <= 3 ? 'warning' : 'ok' };
  }
  if (e.source === 'admin_on') return { name: planName(e.plan), line: 'GoWorkora has turned on AI features for your account.', tone: 'ok' };
  if (e.source === 'team_full') return { name: 'Free', line: 'Your company has a Team plan, but all of its seats are in use. Ask your team’s billing admin to free a seat, or choose Pro for yourself.', tone: 'warning' };
  if (e.source === 'not_enforced') return { name: planName(e.plan), line: 'AI features are free for every client right now.', tone: 'ok' };
  return { name: 'Free', line: 'Everything works by hand, end to end. Upgrade to add every AI feature.', tone: 'neutral' };
}

/** Ora messages used this month, when there is a limit to show. */
export function oraUsage(entitlement) {
  const limit = Number(entitlement?.ora_monthly_limit) || 0;
  if (!limit || !entitlement?.allowed) return null;
  const used = Math.max(0, Number(entitlement.ora_used_this_month) || 0);
  return { used, limit, percent: Math.min(100, Math.round((used / limit) * 100)) };
}

/** What a plan card's button does for this client. */
export function planAction(code, entitlement) {
  if (code === 'free') {
    const onFree = !hasActiveSubscription(entitlement) && ['free', 'team_full'].includes(entitlement?.source);
    return onFree ? { kind: 'current', label: 'Your plan' } : { kind: 'none', label: 'Always free' };
  }
  const sub = hasActiveSubscription(entitlement) ? entitlement.subscription : null;
  if (sub?.plan === code) return { kind: 'current', label: 'Your plan' };
  if (sub && sub.payer) return { kind: 'portal', label: 'Switch in Manage billing' };
  if (sub) return { kind: 'covered', label: 'Covered by your team' };
  const name = planName(code);
  return { kind: 'checkout', label: code === 'team' ? 'Choose Team' : entitlement?.source === 'trial' ? `Keep ${name} after the trial` : `Upgrade to ${name}` };
}

const PLAN_POINTS = {
  free: ['Post tasks and invite freelancers', 'Hire, message and sign agreements', 'Fund milestones into escrow', 'Approve work and leave reviews'],
  pro: ['Everything in Free', 'Ask Ora (about 1,000 messages a month)', 'Monday briefing with at-risk alerts', 'AI task drafting with Hire with AI', 'AI applicant ranking', 'AI delivery checks and contract plans'],
  team: ['Everything in Pro', 'For up to 5 people in your company', 'One bill for the whole team', 'Seats go to active company members'],
  freelancer_pro: ['Everything in Free', 'Ask Ora (about 1,000 messages a month)', 'Find and apply to work by asking', 'Hours, earnings and payouts in one question', 'Profile, proposals and contracts handled for you to confirm'],
  free_freelancer: ['Find work and send proposals', 'Contracts, messages and timesheets', 'Get paid through escrow', 'Your profile and portfolio'],
};

function planCardMarkup(plan, interval, entitlement, audience = 'client') {
  const price = planPrice(plan, interval);
  const action = planAction(plan.plan_code, entitlement);
  const current = action.kind === 'current';
  const button = action.kind === 'checkout'
    ? `<button type="button" class="gw-plan-button is-primary" data-plan-checkout="${esc(plan.plan_code)}">${esc(action.label)}</button>`
    : action.kind === 'portal'
      ? `<button type="button" class="gw-plan-button" data-plan-portal>${esc(action.label)}</button>`
      : `<span class="gw-plan-button is-static">${esc(action.label)}</span>`;
  const points = (PLAN_POINTS[audience === 'freelancer' && plan.plan_code === 'free' ? 'free_freelancer' : plan.plan_code] || []).map((item) => `<li>${esc(item)}</li>`).join('');
  return `<article class="gw-plan-card${current ? ' is-current' : ''}${['pro', 'freelancer_pro'].includes(plan.plan_code) ? ' is-accent' : ''}" data-plan-card="${esc(plan.plan_code)}">
    <header><h3>${esc(plan.name || planName(plan.plan_code))}</h3>${current ? '<span class="gw-plan-chip">Current</span>' : ''}</header>
    <p class="gw-plan-price"><strong>${esc(price.amount)}</strong><span>${esc(price.per)}</span>${price.note ? `<em>${esc(price.note)}</em>` : ''}</p>
    <ul>${points}</ul>
    ${button}
  </article>`;
}

/** The plan cards with the Monthly / Yearly switch. */
export function planCardsMarkup(plans, { interval = 'month', entitlement = null, audience = 'client' } = {}) {
  const list = normalizePlans(plans, audience);
  const pro = list.find((plan) => plan.plan_code === 'pro' || plan.plan_code === 'freelancer_pro');
  const months = yearlyMonthsFree(pro);
  const toggle = `<div class="gw-plan-interval" role="group" aria-label="Billing period"><button type="button" data-plan-interval="month" aria-pressed="${interval === 'month'}">Monthly</button><button type="button" data-plan-interval="year" aria-pressed="${interval === 'year'}">Yearly${months ? ` <small>${esc(`${months} months free`)}</small>` : ''}</button></div>`;
  return `${toggle}<div class="gw-plan-cards">${list.map((plan) => planCardMarkup(plan, interval === 'year' ? 'year' : 'month', entitlement, audience)).join('')}</div>`;
}

/** The whole plan section at the top of the client's plan & billing page. */
export function planSectionMarkup({ entitlement = null, plans = [], interval = 'month', error = '', audience = 'client' } = {}) {
  const status = planStatus(entitlement);
  const usage = oraUsage(entitlement);
  const payer = hasActiveSubscription(entitlement) && entitlement.subscription.payer;
  const usageMarkup = usage
    ? `<div class="gw-plan-usage"><div><span>Ora messages this month</span><strong>${esc(usage.used.toLocaleString('en-US'))} of ${esc(usage.limit.toLocaleString('en-US'))}</strong></div><div class="gw-plan-meter" role="meter" aria-label="Ora messages used this month" aria-valuemin="0" aria-valuemax="${esc(usage.limit)}" aria-valuenow="${esc(Math.min(usage.used, usage.limit))}"><i style="width:${usage.percent}%"></i></div><small>The count resets on the 1st of each month.</small></div>`
    : '';
  return `<section class="pages-account-panel gw-plan" id="plan-section" aria-labelledby="plan-heading">
    <span>Your plan</span>
    <div class="gw-plan-current" data-tone="${esc(status.tone)}"><h2 id="plan-heading">${esc(status.name)}</h2><p>${esc(status.line)}</p>${payer ? '<button type="button" class="gw-plan-button" data-plan-portal>Manage billing</button>' : ''}</div>
    ${usageMarkup}
    <div id="plan-message" aria-live="polite">${error ? `<p class="gw-plan-alert" role="alert">${esc(error)}</p>` : ''}</div>
    <h3 class="gw-plan-subhead">Compare plans</h3>
    <p class="gw-plan-intro">${audience === 'freelancer' ? 'Free covers finding work, contracts and getting paid. Freelancer Pro adds Ask Ora.' : 'Free covers everything by hand, end to end. Pro and Team add every AI feature.'} Prices are in US dollars; Stripe is in test mode, so no real card is charged.</p>
    <div id="plan-cards">${planCardsMarkup(plans, { interval, entitlement, audience })}</div>
  </section>`;
}

/** Ask Ora's lock screen copy, by why AI is off. */
export function oraLockCopy(source) {
  if (source === 'admin_off') return { heading: 'Ask Ora is turned off for your account', body: 'GoWorkora has turned off AI features for your account. Everything else keeps working by hand. Contact support if you think this is a mistake.', action: 'support' };
  if (source === 'team_full') return { heading: 'Ask Ora is part of your team’s plan', body: 'Your company has a Team plan, but all of its seats are in use. Ask your team’s billing admin to free a seat, or choose Pro for yourself.', action: 'plans' };
  if (source === 'unavailable') return { heading: 'Ask Ora isn’t available right now', body: 'Your plan couldn’t be checked. You can carry on by hand in the meantime, or see your plan.', action: 'plans' };
  return { heading: 'Ask Ora is part of GoWorkora Pro', body: 'Your free Pro trial has ended. Upgrade to keep asking Ora about your tasks, proposals, contracts and payments, or carry on by hand on the Free plan.', action: 'plans' };
}

/** The source to lock on after a 402 (the error code is all the send knows). */
export function lockSourceFromCode(code, entitlement = null) {
  if (code === 'ai_disabled_by_admin') return 'admin_off';
  if (entitlement && entitlement.allowed === false && entitlement.source) return entitlement.source;
  return 'free';
}

/**
 * A small, non-blocking note next to a result made without AI because of the
 * plan ("AI ranking is part of Pro — Upgrade"). `upgrade` is the object the
 * functions add; nothing is shown without it. The link is an in-app route
 * (routeAttr picks the page's own router attribute).
 */
export function upgradeHintMarkup(upgrade, feature = 'AI', { routeAttr = 'data-route' } = {}) {
  if (!upgrade || typeof upgrade !== 'object') return '';
  const attr = /^data-[a-z-]+$/.test(routeAttr) ? routeAttr : 'data-route';
  const text = upgrade.source === 'admin_off'
    ? `${feature} is turned off for your account.`
    : upgrade.source === 'team_full'
      ? `${feature} is part of your team’s plan, but every seat is in use.`
      : `${feature} is part of Pro.`;
  return `<p class="gw-upgrade-hint"><span>${esc(text)}</span>${upgrade.source === 'admin_off' ? '' : ` <a href="${BILLING_PATH}" ${attr}="${BILLING_PATH}">Upgrade</a>`}</p>`;
}
