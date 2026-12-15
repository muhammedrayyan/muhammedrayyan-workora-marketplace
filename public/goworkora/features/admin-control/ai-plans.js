// Control Center: client plans and what AI costs. Each read and change is a
// permission-checked database function (20261201130000_client_plans.sql):
//   admin_client_ai_status       users.read or finance.read   User 360 "AI & plan" panel
//   admin_set_client_ai_access   finance.adjust + high step-up  turn AI on / off / follow plan, extend a trial
//   admin_ai_usage_overview      finance.read                 the "AI plans & cost" section
//   admin_set_ai_settings        settings.manage              Ora's model and the trial length
// Every change asks for a reason (kept in the audit history) and runs through
// onHighRisk, which asks for a fresh authenticator code first.
import { adminCanonicalPath } from './workflow.js?v=fl-pages-20261129';
import { requestActionReason } from './reason-dialog.js';
import { aiSourceLabel, formatPlanDate, planName } from '../../shared/plans.js?v=fl-pages-20261129';

export const ORA_MODELS = Object.freeze([
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (default)'],
  ['claude-opus-5-5', 'Claude Opus 5.5'],
]);
export const AI_USAGE_PERIODS = Object.freeze([7, 30, 90]);

const FEATURE_LABELS = {
  ask_ora: 'Ask Ora', hiring_assistant: 'AI task drafting', talent_match: 'Talent matching', proposal_review: 'AI applicant ranking',
  delivery_check: 'AI delivery checks', criteria_suggest: 'Checklist suggestions', contract_plan: 'AI contract plans',
  job_brief: 'Task briefs', progress_update: 'Progress updates', scope_check: 'Scope checks', dispute_summary: 'Dispute summaries',
};
export const aiFeatureLabel = (key) => FEATURE_LABELS[key] || String(key || 'Other').replaceAll('_', ' ');

const usd = (value) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value) || 0);
const count = (value) => Number(value || 0).toLocaleString('en-US');
const modelLabel = (model) => ORA_MODELS.find(([key]) => key === model)?.[1] || 'Claude Sonnet 5.5 (default)';

function fail(result) {
  if (result.error) throw result.error;
  return result.data;
}

/* User 360: AI & plan ------------------------------------------------------ */

export async function loadClientAiStatus(supabase, userId, role, permissions = []) {
  if (role !== 'client' || !(permissions.includes('users.read') || permissions.includes('finance.read'))) return null;
  const result = await supabase.rpc('admin_client_ai_status', { p_user_id: userId });
  return result.error ? { unavailable: true } : result.data || { unavailable: true };
}

function subscriptionLine(sub) {
  if (!sub) return 'None';
  const parts = [planName(sub.plan), sub.interval === 'year' ? 'yearly' : sub.interval === 'month' ? 'monthly' : '', String(sub.status || '').replaceAll('_', ' ')];
  const end = formatPlanDate(sub.current_period_end);
  if (end) parts.push(`${sub.cancel_at_period_end ? 'cancels' : 'renews'} ${end}`);
  parts.push(sub.payer ? 'paid by this client' : "on their company's Team plan");
  return parts.filter(Boolean).join(' · ');
}

/** The "AI & plan" panel on a client's User 360 page. */
export function clientAiPlanPanel(status, permissions, esc, today = new Date()) {
  if (!status) return '';
  const heading = '<div class="admin-panel-heading"><div><span>Client plan</span><h2>AI &amp; plan</h2></div>';
  if (status.unavailable) return `<article class="admin-panel admin-ai-plan" data-ai-panel="ai-plan">${heading}</div><p class="admin-notes-empty">The plan for this client could not be loaded.</p></article>`;
  const usage = status.usage || {};
  const trialEnd = formatPlanDate(status.trial_ends_at);
  const facts = [
    ['Plan', status.source === 'trial' ? 'Pro (free trial)' : planName(status.plan)],
    ['Why', aiSourceLabel(status.source)],
    ['Trial', trialEnd ? `${status.trial_days_left > 0 ? 'Ends' : 'Ended'} ${trialEnd}${status.trial_days_left > 0 ? ` · ${status.trial_days_left} day${status.trial_days_left === 1 ? '' : 's'} left` : ''}` : '—'],
    ['Subscription', subscriptionLine(status.subscription)],
    ['Admin override', status.override === 'on' ? 'AI turned on' : status.override === 'off' ? 'AI turned off' : 'None (follows the plan)'],
    ['Ora this month', `${count(status.ora_used_this_month)} of ${count(status.ora_monthly_limit)} messages`],
    ['Last override reason', status.access_reason || '—'],
  ];
  const metrics = [
    ['AI cost, 30 days', usd(usage.cost_usd_30d)],
    ['Requests', count(usage.requests_30d)],
    ['Input tokens', count(usage.input_tokens_30d)],
    ['Output tokens', count(usage.output_tokens_30d)],
    ['Cache reads', count(usage.cache_read_tokens_30d)],
  ];
  const canChange = permissions.includes('finance.adjust');
  const day = (offset) => new Date(today.valueOf() + offset * 86400000).toISOString().slice(0, 10);
  const actions = canChange ? `<div class="admin-ai-plan-actions">
      <button type="button" data-ai-access="on" ${status.override === 'on' ? 'disabled' : ''}>Turn AI on</button>
      <button type="button" data-ai-access="off" class="admin-danger-button" ${status.override === 'off' ? 'disabled' : ''}>Turn AI off</button>
      <button type="button" data-ai-access="plan" ${status.override ? '' : 'disabled'}>Follow plan</button>
    </div>
    <form class="admin-form" id="admin-ai-trial-form" data-ai-override="${esc(status.override || 'plan')}"><label>Extend the free trial to<input type="date" name="trial_ends_at" min="${day(1)}" max="${day(365)}" required></label><button type="submit">Extend trial</button></form>
    <p class="admin-notes-empty">Turn AI on or off overrides the client's plan until you choose Follow plan. Each change needs a reason and a fresh authenticator code.</p>` : '<p class="admin-notes-empty">Changing AI access needs the finance.adjust permission.</p>';
  return `<article class="admin-panel admin-ai-plan" data-ai-panel="ai-plan">${heading}<strong class="admin-status ${status.allowed ? 'positive' : 'negative'}">${status.allowed ? 'AI on' : 'AI off'}</strong></div>
    <dl class="admin-case-facts">${facts.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
    <div class="admin-mini-metrics">${metrics.map(([label, value]) => `<div><strong>${esc(value)}</strong><span>${esc(label)}</span></div>`).join('')}</div>
    ${actions}
  </article>`;
}

/** Arguments for admin_set_client_ai_access; the trial date is the end of that local day. */
export function clientAiAccessArgs(userId, mode, reason, trialDate = '') {
  if (!['on', 'off', 'plan'].includes(mode)) return null;
  let trial = null;
  if (trialDate) {
    const end = new Date(`${trialDate}T23:59:59`);
    if (Number.isNaN(end.valueOf())) return null;
    trial = end.toISOString();
  }
  return { p_user_id: userId, p_mode: mode, p_trial_ends_at: trial, p_reason: String(reason || '').trim() };
}

const ACCESS_COPY = {
  on: ['Turn AI on for this client', 'Every AI feature works for them whatever their plan, until you choose Follow plan.', 'AI is on for this client.'],
  off: ['Turn AI off for this client', 'AI features stop for them straight away, even on a paid plan. Their manual tools keep working.', 'AI is off for this client.'],
  plan: ['Follow the plan again', 'The admin override is removed; their plan, trial or team seat decides again.', 'This client follows their plan again.'],
};

export function bindClientAiPlan({ route, supabase, onReload, onHighRisk, onNotice, onError }) {
  const panel = document.querySelector('[data-ai-panel="ai-plan"]');
  if (!panel || !route.id) return;
  const change = async (mode, trialDate, [title, detail, done]) => {
    const reason = await requestActionReason({ title, detail, confirm: title.split(' for ')[0], danger: mode === 'off' });
    if (!reason) return;
    const args = clientAiAccessArgs(route.id, mode, reason, trialDate);
    if (!args) { onError?.('Choose a valid date.'); return; }
    void onHighRisk(async () => { fail(await supabase.rpc('admin_set_client_ai_access', args)); onNotice(`${done} The change is in the audit history.`); await onReload(); });
  };
  panel.querySelectorAll('[data-ai-access]').forEach((button) => button.addEventListener('click', () => {
    const mode = button.dataset.aiAccess;
    if (ACCESS_COPY[mode]) void change(mode, '', ACCESS_COPY[mode]);
  }));
  panel.querySelector('#admin-ai-trial-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const value = String(new FormData(form).get('trial_ends_at') || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) { onError?.('Choose the date the trial should end.'); return; }
    // Extending keeps any override that is already in place.
    const mode = ['on', 'off'].includes(form.dataset.aiOverride) ? form.dataset.aiOverride : 'plan';
    void change(mode, value, ['Extend the free trial', `The trial ends at the end of ${value}.`, 'The trial was extended.']);
  });
}

/* AI plans & cost ----------------------------------------------------------- */

export async function loadAiPlansAdmin(supabase, route) {
  const requested = Number(route?.params?.days);
  const days = AI_USAGE_PERIODS.includes(requested) ? requested : 30;
  return fail(await supabase.rpc('admin_ai_usage_overview', { p_days: days })) || { days };
}

export function renderAiPlansAdmin(payload, permissions, esc) {
  const data = payload || {};
  const days = Number(data.days) || 30;
  const settings = data.settings || {};
  const plans = new Map((data.plans || []).map((row) => [row.plan, Number(row.active) || 0]));
  const flagHref = adminCanonicalPath('feature-flags');
  const periods = AI_USAGE_PERIODS.map((value) => { const href = adminCanonicalPath('ai-plans', null, { days: value === 30 ? null : value }); return `<a href="${esc(href)}" data-admin-route="${esc(href)}" class="${value === days ? 'active' : ''}" aria-current="${value === days ? 'page' : 'false'}">${value} days</a>`; }).join('');
  const tiles = [
    ['AI cost', usd(data.total_cost_usd), `last ${days} days, at published rates`],
    ['Active Pro plans', count(plans.get('pro')), 'active, trialing or past due'],
    ['Active Team plans', count(plans.get('team')), 'up to 5 seats each'],
    ['Free trial', `${count(settings.trial_days ?? 14)} days`, 'for new clients'],
    ['Ora model', modelLabel(settings.ora_model).replace(' (default)', ''), 'used by Ask Ora'],
  ].map(([label, value, hint]) => `<div class="admin-metric"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(hint)}</small></div>`).join('');
  const canManage = permissions.includes('settings.manage');
  const trialDays = Math.min(90, Math.max(0, Number(settings.trial_days ?? 14) || 0));
  const form = canManage
    ? `<form class="admin-form admin-ai-plans-settings" id="admin-ai-settings-form"><label>Ask Ora's model<select name="ora_model">${ORA_MODELS.map(([value, label]) => `<option value="${esc(value)}" ${value === (settings.ora_model || 'claude-sonnet-5-5') ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label><label>Free trial for new clients (days)<input type="number" name="trial_days" min="0" max="90" step="1" value="${esc(trialDays)}" required></label><button type="submit">Save settings</button></form>`
    : '<p class="admin-notes-empty">Changing the model or trial length needs the settings.manage permission.</p>';
  const features = (data.by_feature || []).map((row) => `<tr><td>${esc(aiFeatureLabel(row.feature))}</td><td>${esc(count(row.requests))}</td><td>${esc(usd(row.cost_usd))}</td></tr>`).join('');
  const clients = (data.clients || []).map((row) => {
    const href = row.user_id ? adminCanonicalPath('users', row.user_id) : '';
    const name = href ? `<a href="${esc(href)}" data-admin-route="${esc(href)}">${esc(row.display_name || 'Member')}</a>` : esc(row.display_name || 'Member');
    return `<tr><td>${name}</td><td>${esc(row.source === 'trial' ? 'Pro (trial)' : planName(row.plan))}</td><td>${esc(aiSourceLabel(row.source))}</td><td>${esc(count(row.requests))}</td><td>${esc(usd(row.cost_usd))}</td></tr>`;
  }).join('');
  return `<article class="admin-panel admin-ai-plans" aria-labelledby="admin-ai-plans-heading">
    <div class="admin-panel-heading"><div><span>AI</span><h2 id="admin-ai-plans-heading">AI plans &amp; cost</h2></div><small>Plans are <strong class="admin-status ${settings.enabled === false ? 'warning' : 'positive'}">${settings.enabled === false ? 'not enforced: AI is free for everyone' : 'enforced'}</strong> · <a href="${esc(flagHref)}" data-admin-route="${esc(flagHref)}">Switch in Feature flags (ai_premium)</a></small></div>
    <nav class="admin-approval-roles" aria-label="Period">${periods}</nav>
    <div class="admin-metrics">${tiles}</div>
    <h3>Settings</h3>
    ${form}
    <h3>Cost by feature</h3>
    ${features ? `<div class="admin-table-wrap" tabindex="0" role="region" aria-label="AI cost by feature (scrolls sideways on small screens)"><table><thead><tr><th scope="col">Feature</th><th scope="col">Requests</th><th scope="col">Cost</th></tr></thead><tbody>${features}</tbody></table></div>` : '<p class="admin-notes-empty">No AI requests in this period.</p>'}
    <h3>Top clients by cost</h3>
    ${clients ? `<div class="admin-table-wrap" tabindex="0" role="region" aria-label="Top clients by AI cost (scrolls sideways on small screens)"><table><thead><tr><th scope="col">Member</th><th scope="col">Plan</th><th scope="col">Why</th><th scope="col">Requests</th><th scope="col">Cost</th></tr></thead><tbody>${clients}</tbody></table></div>` : '<p class="admin-notes-empty">No AI requests in this period.</p>'}
    <p class="admin-notes-empty">Costs are estimated from token counts and published per-token rates, including prompt caching. Up to 50 members are listed, most expensive first.</p>
  </article>`;
}

/** Arguments for admin_set_ai_settings, or an error message. */
export function aiSettingsArgs(model, trialDays, reason) {
  if (!ORA_MODELS.some(([value]) => value === model)) return { error: 'Choose Claude Sonnet 5.5 or Claude Opus 5.5.' };
  const days = Number(trialDays);
  if (!Number.isInteger(days) || days < 0 || days > 90) return { error: 'The trial must be a whole number of days from 0 to 90.' };
  return { args: { p_ora_model: model, p_trial_days: days, p_reason: String(reason || '').trim() } };
}

export function bindAiPlansAdmin({ supabase, onReload, onHighRisk, onNotice, onError }) {
  document.querySelector('#admin-ai-settings-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const check = aiSettingsArgs(String(form.get('ora_model') || ''), String(form.get('trial_days') ?? ''), 'checked');
    if (check.error) { onError(check.error); return; }
    const reason = await requestActionReason({ title: 'Save AI settings', detail: `Ask Ora uses ${modelLabel(check.args.p_ora_model).replace(' (default)', '')}; new clients get a ${check.args.p_trial_days}-day free trial. The change applies straight away.`, confirm: 'Save settings' });
    if (!reason) return;
    const { args } = aiSettingsArgs(check.args.p_ora_model, check.args.p_trial_days, reason);
    void onHighRisk(async () => { fail(await supabase.rpc('admin_set_ai_settings', args)); onNotice('AI settings saved and recorded in the audit history.'); await onReload(); });
  });
}
