// Verified delivery in the admin Milestones list: the agreed definition of
// done, who agreed, the latest delivery check and the automatic payout plan.
// Admins with finance.adjust can pause or resume a milestone's automatic
// payout with a reason (admin_set_milestone_auto_release_pause, audited).

import { compactAdminValue } from './workflow.js?v=fl-pages-20261129';
import { requestActionReason } from './reason-dialog.js';

const CHECK_LABELS = { met: 'Met', partly_met: 'Partly met', not_met: 'Not met', unclear: 'Can’t tell' };
const CHECK_TONES = { met: 'positive', partly_met: 'warning', not_met: 'negative', unclear: 'neutral' };
export const AUTO_RELEASE_LABELS = {
  awaiting_check: 'Waiting for the delivery check',
  scheduled: 'Scheduled',
  not_eligible: 'Not eligible',
  paused: 'Paused by an administrator',
  approved: 'Approved automatically, paying',
  released: 'Paid automatically',
  closed: 'Ended',
};
const REASON_LABELS = {
  check_needs_attention: 'delivery check needs attention', criteria_not_agreed: 'checklist not agreed by both sides', no_criteria: 'no checklist',
  auto_release_off: 'switched off in settings', contract_not_active: 'contract not active', not_funded: 'not funded', dispute_open: 'dispute open',
  check_out_of_date: 'check out of date', stripe_not_ready: 'freelancer Stripe account not ready', not_submitted: 'no longer submitted',
  reviewed_approved: 'client approved', reviewed_revision_requested: 'client asked for a revision', reviewed_disputed: 'dispute opened', reviewed_cancelled: 'cancelled',
};
const PAUSABLE = new Set(['draft', 'awaiting_funding', 'funded', 'in_progress', 'submitted', 'revision_requested', 'disputed']);

export async function loadMilestoneDelivery(supabase, rows = []) {
  const ids = rows.map((row) => row?.id).filter((id) => typeof id === 'string').slice(0, 100);
  if (!ids.length) return {};
  const result = await supabase.rpc('admin_milestone_delivery', { p_milestone_ids: ids });
  return result.error ? null : result.data || {};
}

const chip = (text, tone, esc) => `<span class="admin-status ${tone}">${esc(text)}</span>`;

export function milestoneDeliveryMarkup(row = {}, info, permissions = [], esc) {
  if (!info) return '';
  const criteria = Array.isArray(info.criteria) ? info.criteria : [];
  const check = info.latest_check;
  const plan = info.auto_release;
  const agreed = (at) => (at ? `agreed ${esc(compactAdminValue(at))}` : 'not agreed');
  const results = Array.isArray(check?.results) ? check.results : [];
  const canPause = permissions.includes('finance.adjust') && PAUSABLE.has(row.status);
  const paused = Boolean(plan?.paused_at);
  const planLine = plan
    ? `${chip(plan.paused_at ? AUTO_RELEASE_LABELS.paused : AUTO_RELEASE_LABELS[plan.status] || plan.status, plan.status === 'scheduled' ? 'warning' : plan.status === 'released' ? 'positive' : 'neutral', esc)}${plan.release_due_at ? ` pays ${esc(compactAdminValue(plan.release_due_at))}` : ''}${plan.blocked_reason ? ` <small>(${esc(REASON_LABELS[plan.blocked_reason] || plan.blocked_reason)})</small>` : ''}${plan.last_error && plan.last_error !== 'notice_sent' ? ` <small>Last issue: ${esc(REASON_LABELS[plan.last_error] || plan.last_error)}</small>` : ''}${plan.reminder_sent_at ? ` <small>· client reminded ${esc(compactAdminValue(plan.reminder_sent_at))}</small>` : ''}`
    : 'No automatic payout planned';
  return `<div class="admin-coverage-row" data-milestone-delivery="${esc(row.id)}">
    <dl class="admin-coverage-facts">
      <div class="admin-coverage-wide"><dt>Definition of done</dt><dd>${criteria.length ? `<ol class="admin-coverage-reasons">${criteria.map((item) => `<li>${esc(item)}</li>`).join('')}</ol>` : 'None set'}</dd></div>
      <div><dt>Agreement</dt><dd>Client ${agreed(info.client_agreed_at)} · Freelancer ${agreed(info.freelancer_agreed_at)}${info.criteria_source ? ` <small>(${esc(info.criteria_source === 'ai' ? 'AI suggestion' : info.criteria_source === 'rules' ? 'automatic suggestion' : info.criteria_source === 'plan' ? 'delivery plan' : 'written by client')})</small>` : ''}</dd></div>
      <div><dt>Delivery check</dt><dd>${check ? `${chip(check.overall === 'passed' ? 'Passed' : 'Needs attention', check.overall === 'passed' ? 'positive' : 'warning', esc)} v${esc(String(check.version_number))} · ${esc(check.source === 'ai' ? 'AI check' : 'Rule-based check')} · ${esc(compactAdminValue(check.created_at))}${Number(info.checks) > 1 ? ` <small>(${esc(String(info.checks))} checks)</small>` : ''}` : 'Not checked'}</dd></div>
      <div><dt>Automatic payout</dt><dd>${planLine}${paused ? ` <small>Paused: ${esc(plan.pause_reason || '')}</small>` : ''}</dd></div>
    </dl>
    ${results.length ? `<ul class="admin-coverage-reasons">${results.map((item) => `<li>${chip(CHECK_LABELS[item.status] || item.status, CHECK_TONES[item.status] || 'neutral', esc)} ${esc(item.criterion)} — <small>${esc(item.evidence)}</small></li>`).join('')}</ul>` : ''}
    ${canPause ? `<div class="admin-row-actions"><button type="button" data-auto-release-pause="${paused ? 'false' : 'true'}" data-milestone-id="${esc(row.id)}">${paused ? 'Resume automatic payout' : 'Pause automatic payout'}</button></div>` : ''}
    <small class="admin-coverage-note">The delivery check is advisory for both sides. Automatic payout only runs when the check passed and the client did not review the work in time.</small>
  </div>`;
}

export function bindMilestoneDelivery({ supabase, onReload, onHighRisk, onNotice }) {
  document.querySelectorAll('[data-auto-release-pause]').forEach((button) => button.addEventListener('click', async () => {
    const pausing = button.dataset.autoReleasePause === 'true';
    const label = button.closest('[data-row-label]')?.dataset.rowLabel || 'This milestone';
    const reason = await requestActionReason({
      title: pausing ? 'Pause automatic payout' : 'Resume automatic payout',
      detail: pausing
        ? `${label}: it will not be approved or paid automatically until resumed. The client can still review it. Both people are told.`
        : `${label}: automatic payout can run again (at the earliest one day from now). Both people are told.`,
      confirm: pausing ? 'Pause' : 'Resume',
      danger: pausing,
    });
    if (!reason) return;
    void onHighRisk(async () => {
      const result = await supabase.rpc('admin_set_milestone_auto_release_pause', { p_milestone_id: button.dataset.milestoneId, p_paused: pausing, p_reason: reason });
      if (result.error) throw result.error;
      onNotice(pausing ? 'Automatic payout paused. The reason is in the audit history.' : 'Automatic payout resumed. The reason is in the audit history.');
      await onReload();
    });
  }));
}
