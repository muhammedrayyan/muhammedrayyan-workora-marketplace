// Verified delivery on a milestone: the agreed "definition of done", the
// advisory delivery check on each submission, and the automatic payout that
// protects freelancers when a client does not review checked work in time.
// Pure helpers are exported for tests; markup escapes every value.
import { taskWording } from '../../shared/server-text.js?v=fl-pages-20261129';

export const CHECK_STATUS_LABELS = { met: 'Met', partly_met: 'Partly met', not_met: 'Not met', unclear: 'Can’t tell' };
export const CHECK_STATUS_TONE = { met: 'met', partly_met: 'partly', not_met: 'missing', unclear: 'unclear' };
// Shown on every check: helpful notes, not an inspection, guarantee or approval.
export const CHECK_ADVISORY = 'These notes are here to help you review. They can miss things and aren’t an inspection or guarantee of the work — whether to approve is your decision.';
const OPEN_FOR_AGREEMENT = new Set(['draft', 'awaiting_funding', 'funded', 'in_progress', 'revision_requested', 'submitted']);
const CHECKED_STATUSES = new Set(['submitted', 'revision_requested', 'approved', 'released']);
export const DEFAULT_AUTO_RELEASE_DAYS = 7;

/** One checklist item per line; bullets and numbering are dropped, at most ten. */
export function parseCriteriaText(text) {
  const seen = new Set();
  const items = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const item = line.replace(/^\s*([-*•]|\d+[.)])\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (item.length < 3 || seen.has(item.toLowerCase())) continue;
    seen.add(item.toLowerCase());
    items.push(item);
  }
  return items.slice(0, 10);
}

export function criteriaText(list) {
  return (Array.isArray(list) ? list : []).join('\n');
}

export function sameCriteria(a = [], b = []) {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/** Who has agreed to the checklist. */
export function criteriaAgreement(milestone = {}) {
  const items = Array.isArray(milestone.acceptance_criteria) ? milestone.acceptance_criteria : [];
  const client = Boolean(milestone.criteria_client_agreed_at);
  const freelancer = Boolean(milestone.criteria_freelancer_agreed_at);
  return { items, hasCriteria: items.length > 0, client, freelancer, both: items.length > 0 && client && freelancer };
}

/**
 * Funding gate for the client. A checklist must be agreed before funding is
 * requested (the database enforces it); funding without any checklist is
 * allowed after a clear prompt, because there is nothing to check against.
 */
export function fundingGate(milestone = {}) {
  const agreement = criteriaAgreement(milestone);
  if (agreement.hasCriteria && !agreement.freelancer) {
    return milestone.status === 'draft'
      ? { blocked: true, reason: 'Waiting for the freelancer to agree to the definition of done. You can request funding once they agree.' }
      : { blocked: false, prompt: 'The freelancer has not agreed to the definition of done yet. Without their agreement the delivery check is advisory only and automatic payout stays off.' };
  }
  if (!agreement.hasCriteria) {
    return { blocked: false, prompt: 'This milestone has no definition of done. Without one, the work can’t be checked against an agreed list and automatic payout stays off. You can add one while it is a draft.' };
  }
  return { blocked: false, prompt: null };
}

export function canAgreeCriteria(milestone, role, contract) {
  const agreement = criteriaAgreement(milestone);
  return role === 'freelancer' && agreement.hasCriteria && !agreement.freelancer
    && OPEN_FOR_AGREEMENT.has(milestone?.status) && ['pending_funding', 'active', 'paused'].includes(contract?.status);
}

export function latestCheck(checks = [], deliverables = []) {
  const latest = [...deliverables].sort((a, b) => (b.version_number ?? 0) - (a.version_number ?? 0))[0];
  const sorted = [...checks].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const current = latest ? sorted.find((check) => check.deliverable_id === latest.id) || null : sorted[0] || null;
  return { current, stale: Boolean(latest && !current && sorted.length), history: sorted };
}

const shortDate = (value) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(new Date(value));

/** The countdown / payout line for one side, or null. */
export function autoReleaseNote(plan, role, milestone, now = Date.now()) {
  if (!plan || !milestone) return null;
  if (plan.status === 'released' && milestone.status === 'released') {
    return { tone: 'done', text: role === 'client' ? 'Paid automatically after the review window ended.' : 'Paid to you automatically after the review window ended.' };
  }
  if (plan.status === 'approved') return { tone: 'done', text: 'Approved automatically. The payment is being sent.' };
  if (milestone.status !== 'submitted') return null;
  if (plan.paused_at) return { tone: 'paused', text: 'Automatic payout is paused by GoWorkora while it takes a look.' };
  if (plan.status === 'scheduled' && plan.release_due_at) {
    const due = new Date(plan.release_due_at).getTime();
    const days = Math.max(0, Math.ceil((due - now) / 86_400_000));
    const when = shortDate(plan.release_due_at);
    const waiting = plan.last_error === 'stripe_not_ready';
    if (role === 'client') return { tone: days <= 2 ? 'soon' : 'info', text: `Pays out automatically on ${when} unless you review it.`, detail: days <= 0 ? 'Due now.' : `${days} day${days === 1 ? '' : 's'} left to approve, ask for a revision or open a dispute.` };
    return { tone: waiting ? 'soon' : 'info', text: `If the client doesn’t review it, this pays out automatically on ${when}.`, detail: waiting ? 'Finish your Stripe payout setup in Earnings so it can be paid.' : null };
  }
  if (plan.status === 'awaiting_check') return { tone: 'info', text: 'The delivery check is running. Automatic payout is planned if every agreed point looks met.' };
  if (plan.status === 'not_eligible') {
    const reasons = {
      check_needs_attention: role === 'freelancer' ? 'Automatic payout is off for this version because the check found points to review. You can submit a new version, or the client reviews it.' : 'Automatic payout is off for this version because the check found points to review.',
      criteria_not_agreed: 'Automatic payout needs a definition of done agreed by both sides.',
      no_criteria: 'Automatic payout needs an agreed definition of done.',
      auto_release_off: 'Automatic payout is switched off on GoWorkora right now.',
      contract_not_active: 'Automatic payout waits until the contract is active.',
      not_funded: 'Automatic payout needs verified funding.',
    };
    return { tone: 'muted', text: reasons[plan.blocked_reason] || 'Automatic payout does not apply to this submission.' };
  }
  return null;
}

function chip(text, tone, esc) {
  return `<span class="vd-chip vd-chip--${tone}">${esc(text)}</span>`;
}

const dateLabel = (value) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value)) : '';

export function criteriaSectionMarkup({ milestone, role, contract, esc }) {
  const agreement = criteriaAgreement(milestone);
  const sourceLabel = { ai: 'Suggested by Ora', rules: 'Suggested automatically', plan: 'From the delivery plan', manual: 'Written by the client' }[milestone.criteria_source] || '';
  if (!agreement.hasCriteria) {
    if (milestone.status !== 'draft') return '';
    return `<div class="milestone-criteria vd-criteria vd-criteria--empty"><span>Definition of done</span><p>${esc(role === 'client' ? 'No checklist yet. Add one with “Edit draft” so both sides agree what “done” means, the work can be checked and payout can be automatic.' : 'The client has not set a checklist for this milestone yet.')}</p></div>`;
  }
  const state = (side, done, at) => `<li class="${done ? 'is-agreed' : ''}">${done ? '✓' : '○'} ${esc(side)} ${done ? `agreed${at ? ` · ${esc(dateLabel(at))}` : ''}` : 'hasn’t agreed yet'}</li>`;
  const agree = canAgreeCriteria(milestone, role, contract)
    ? `<div class="vd-agree"><button type="button" class="primary" data-agree-criteria="${esc(milestone.id)}">Agree to this checklist</button><small>Want a change? Message the client before you agree. ${milestone.status === 'draft' ? 'They can fund it once you agree.' : ''}</small></div>`
    : '';
  return `<div class="milestone-criteria vd-criteria"><header><span>Definition of done</span>${sourceLabel ? `<small>${esc(sourceLabel)}</small>` : ''}</header><ul>${agreement.items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul><ul class="vd-agreement" aria-label="Agreement">${state('Client', agreement.client, milestone.criteria_client_agreed_at)}${state('Freelancer', agreement.freelancer, milestone.criteria_freelancer_agreed_at)}</ul>${agree}</div>`;
}

const SITE_TONE = { pass: 'met', warn: 'partly', fail: 'missing', skip: 'unclear' };
const SITE_LABEL = { pass: 'Pass', warn: 'Look', fail: 'Problem', skip: 'Skipped' };
const SCREENSHOT = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** An http(s) link to open the tested site, or ''. */
export function safeSiteHref(value) {
  try {
    const url = new URL(String(value || ''));
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.toString() : '';
  } catch {
    return '';
  }
}

/** The website test of a live link: headline, screenshots, scores and each test. */
export function siteTestMarkup(site, esc) {
  if (!site || typeof site !== 'object' || !Array.isArray(site.tests) || !site.tests.length) return '';
  const href = safeSiteHref(site.final_url || site.url);
  const host = href ? new URL(href).hostname : '';
  const count = (status) => site.tests.filter((test) => test.status === status).length;
  const failed = count('fail');
  const look = count('warn');
  const headline = failed ? `${plural(failed, 'problem')} found${look ? `, ${look} more to look at` : ''}` : look ? `Works, with ${plural(look, 'thing')} to look at` : 'Every website test passed';
  const shots = ['mobile', 'desktop'].filter((kind) => SCREENSHOT.test(String(site.screenshots?.[kind] || '')))
    .map((kind) => `<figure class="vd-site-shot vd-site-shot--${kind}"><img src="${esc(site.screenshots[kind])}" alt="${kind === 'mobile' ? 'Phone' : 'Desktop'} screenshot of ${esc(host || 'the site')}" loading="lazy"><figcaption>${kind === 'mobile' ? 'On a phone' : 'On a computer'}</figcaption></figure>`).join('');
  const lighthouse = site.lighthouse?.mobile;
  const scores = lighthouse ? [['Speed', lighthouse.performance], ['Accessibility', lighthouse.accessibility], ['Google basics', lighthouse.seo], ['Best practice', lighthouse.best_practices]]
    .filter(([, value]) => Number.isFinite(value))
    .map(([label, value]) => `<li class="vd-score vd-score--${value >= 90 ? 'good' : value >= 50 ? 'fair' : 'poor'}"><strong>${esc(String(value))}</strong><span>${esc(label)}</span></li>`).join('') : '';
  const rows = site.tests.map((test) => `<li class="vd-result vd-result--${esc(SITE_TONE[test.status] || 'unclear')}">${chip(SITE_LABEL[test.status] || 'Skipped', SITE_TONE[test.status] || 'unclear', esc)}<div><strong>${esc(test.label)}</strong><small>${esc(test.detail)}</small></div></li>`).join('');
  return `<div class="vd-site vd-site--${failed ? 'fail' : look ? 'look' : 'pass'}"><header><div><span>Website test${host ? ` · ${esc(host)}` : ''}</span><strong>${esc(headline)}</strong></div>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">Open the site ↗</a>` : ''}</header>${shots ? `<div class="vd-site-shots">${shots}</div>` : ''}${scores ? `<ul class="vd-scores" aria-label="Google Lighthouse scores on a phone, out of 100">${scores}</ul>` : ''}<ul class="vd-results">${rows}</ul><p class="vd-site-note">GoWorkora opened the page, followed its links and read it on ${esc(dateLabel(site.tested_at))}. It never fills in forms or buys anything.</p></div>`;
}

export function deliveryCheckMarkup({ milestone, role, checks = [], deliverables = [], plan = null, esc, running = false, now = Date.now() }) {
  if (!CHECKED_STATUSES.has(milestone.status)) return '';
  const own = deliverables.filter((item) => item.milestone_id === milestone.id);
  if (!own.length) return '';
  const { current, history } = latestCheck(checks.filter((check) => check.milestone_id === milestone.id), own);
  const note = autoReleaseNote(plan, role, milestone, now);
  const countdown = note ? `<p class="vd-countdown vd-countdown--${note.tone}" role="status"><strong>${esc(note.text)}</strong>${note.detail ? ` <span>${esc(note.detail)}</span>` : ''}</p>` : '';
  if (!current) {
    const canRun = milestone.status === 'submitted';
    return `<section class="vd-check" aria-label="Delivery check"><header><div><span>Delivery check</span><h4>${running ? 'Checking the delivery…' : 'Not checked yet'}</h4></div></header><p class="vd-advisory">${esc(CHECK_ADVISORY)}</p>${canRun && !running ? `<button type="button" data-run-check="${esc(milestone.id)}">Run the delivery check</button>` : ''}${countdown}</section>`;
  }
  const results = Array.isArray(current.results) ? current.results : [];
  const passed = current.overall === 'passed';
  const rows = results.map((item) => `<li class="vd-result vd-result--${esc(CHECK_STATUS_TONE[item.status] || 'unclear')}">${chip(CHECK_STATUS_LABELS[item.status] || 'Can’t tell', CHECK_STATUS_TONE[item.status] || 'unclear', esc)}<div><strong>${esc(item.criterion)}</strong><small>${esc(item.evidence)}</small></div></li>`).join('');
  const older = history.filter((check) => check.id !== current.id);
  const fix = role === 'freelancer' && !passed && milestone.status === 'submitted'
    ? '<p class="vd-fix">You can fix these and submit a new version before the client reviews it.</p>' : '';
  return `<section class="vd-check vd-check--${passed ? 'passed' : 'attention'}" aria-label="Delivery check"><header><div><span>Delivery check · version ${esc(String(current.version_number))}</span><h4>${chip(passed ? 'All points met' : 'Points to review', passed ? 'met' : 'partly', esc)} ${esc(current.summary || '')}</h4></div><small class="vd-source">${esc(current.source === 'ai' ? 'Ora' : 'Automatic check (rules, no AI)')} · ${esc(dateLabel(current.created_at))}</small></header><p class="vd-advisory">${esc(CHECK_ADVISORY)}</p>${rows ? `<ul class="vd-results">${rows}</ul>` : ''}${siteTestMarkup(current.site_test, esc)}${fix}${countdown}${older.length ? `<details class="vd-history"><summary>${older.length} earlier check${older.length === 1 ? '' : 's'}</summary><ul>${older.map((check) => `<li>Version ${esc(String(check.version_number))} · ${esc(check.overall === 'passed' ? 'All points met' : 'Points to review')} · ${esc(check.source === 'ai' ? 'Ora' : 'Automatic check')} · ${esc(dateLabel(check.created_at))}</li>`).join('')}</ul></details>` : ''}</section>`;
}

/** Everything for the milestones on one contract page. */
export async function loadVerifiedDelivery(supabase, milestoneIds = []) {
  if (!milestoneIds.length) return { checks: [], plans: new Map(), days: DEFAULT_AUTO_RELEASE_DAYS };
  const [checks, plans, setting] = await Promise.all([
    supabase.from('milestone_delivery_checks').select('*').in('milestone_id', milestoneIds).order('created_at', { ascending: false }),
    supabase.from('milestone_auto_releases').select('*').in('milestone_id', milestoneIds),
    supabase.from('platform_settings').select('value').eq('key', 'contracts.auto_release_days').maybeSingle(),
  ]);
  const days = Number(setting.data?.value);
  return {
    checks: checks.data || [],
    plans: new Map((plans.data || []).map((plan) => [plan.milestone_id, plan])),
    days: Number.isFinite(days) && days >= 0 ? Math.min(30, Math.floor(days)) : DEFAULT_AUTO_RELEASE_DAYS,
  };
}

export async function deliveryFunctionError(error, fallback) {
  try {
    const body = await error?.context?.json?.();
    if (body?.message) return taskWording(body.message);
  } catch { /* fall through */ }
  return fallback;
}

/** Runs the check for a milestone (after submitting, or on request). */
export async function runDeliveryCheck(supabase, milestoneId) {
  const result = await supabase.functions.invoke('ai-delivery-check', { body: { action: 'check', milestoneId } });
  if (result.error) return { error: await deliveryFunctionError(result.error, 'The delivery check could not run right now. Try again shortly.') };
  return { data: result.data };
}

export async function suggestCriteria(supabase, { contractId, title, description }) {
  const result = await supabase.functions.invoke('ai-delivery-check', { body: { action: 'suggest_criteria', contractId, title, description } });
  if (result.error) return { error: await deliveryFunctionError(result.error, 'Suggestions are not available right now. Write the checklist yourself.') };
  return { data: result.data };
}
