// Account deactivation and deletion requests from members
// (request_account_change). Administrators review, approve, complete
// (deactivates the account) or decline; the member is told each time.
import { adminCanonicalPath, compactAdminValue, waitingLabel } from './workflow.js?v=fl-pages-20261129';
import { requestActionReason } from './reason-dialog.js';

const PAGE_SIZE = 30;
export const ACCOUNT_REQUEST_VIEWS = [['open', 'Open'], ['done', 'Closed'], ['all', 'All']];

const STATUS_LABELS = {
  submitted: 'New', under_review: 'Under review', blocked_active_contract: 'Waiting: open contracts',
  approved: 'Approved, to complete', completed: 'Completed', cancelled: 'Declined',
};

// Which decisions make sense from each status.
export function accountRequestActions(request = {}) {
  const status = request.status;
  if (status === 'completed' || status === 'cancelled') return [];
  const actions = [];
  if (status === 'submitted' || status === 'blocked_active_contract') actions.push(['review', 'Start review']);
  if (status !== 'approved' && !(Number(request.open_contracts) > 0)) actions.push(['approve', 'Approve']);
  if (!(Number(request.open_contracts) > 0)) actions.push(['complete', request.request_type === 'deletion' ? 'Close account' : 'Deactivate account']);
  actions.push(['decline', 'Decline']);
  return actions;
}

export async function loadAccountRequests(supabase, route) {
  const view = ACCOUNT_REQUEST_VIEWS.some(([key]) => key === route.params?.view) ? route.params.view : 'open';
  const result = await supabase.rpc('admin_account_requests', { p_status: view, p_limit: PAGE_SIZE, p_offset: (route.page - 1) * PAGE_SIZE });
  if (result.error) throw result.error;
  return { ...(result.data || {}), view };
}

export function renderAccountRequests(payload, route, esc) {
  const counts = payload?.counts || {};
  const tabs = ACCOUNT_REQUEST_VIEWS.map(([key, label]) => {
    const href = adminCanonicalPath('account-requests', null, { view: key === 'open' ? null : key });
    return `<a href="${esc(href)}" data-admin-route="${esc(href)}" class="${payload.view === key ? 'active' : ''}" aria-current="${payload.view === key ? 'page' : 'false'}">${esc(label)}<strong>${esc(String(counts[key] ?? 0))}</strong></a>`;
  }).join('');
  const rows = payload?.rows || [];
  const list = rows.length ? `<section class="admin-company-list">${rows.map((request) => {
    const actions = payload.can_manage ? accountRequestActions(request) : [];
    const person = adminCanonicalPath('users', request.user_id);
    return `<article class="admin-panel admin-account-request" data-row-label="${esc(`${request.name || 'Member'} · ${request.request_type}`)}">
      <header class="admin-company-head">
        <div><h2>${esc(request.request_type === 'deletion' ? 'Delete account' : 'Deactivate account')}</h2>
          <p><a href="${esc(person)}" data-admin-route="${esc(person)}">${esc(request.name || 'Member')}</a> · ${esc(request.email || '')} · account ${esc(request.account_status || '—')}</p></div>
        <span class="admin-status ${request.status === 'completed' ? 'positive' : request.status === 'cancelled' ? 'neutral' : 'warning'}">${esc(STATUS_LABELS[request.status] || request.status)}</span>
      </header>
      <dl class="admin-company-facts">
        <div><dt>Asked</dt><dd>${esc(compactAdminValue(request.created_at))} (${esc(waitingLabel(request.created_at))} ago)</dd></div>
        <div><dt>Open contracts</dt><dd>${esc(String(request.open_contracts ?? 0))}${Number(request.open_contracts) > 0 ? ' — must be closed first' : ''}</dd></div>
        ${request.reviewed_at ? `<div><dt>Last decision</dt><dd>${esc(compactAdminValue(request.reviewed_at))}${request.reviewed_by ? ` by ${esc(request.reviewed_by)}` : ''}</dd></div>` : ''}
      </dl>
      ${request.reason ? `<blockquote class="admin-account-reason">${esc(request.reason)}</blockquote>` : '<p class="admin-notes-empty">No reason given.</p>'}
      ${actions.length ? `<form class="admin-form admin-account-request-form" data-account-request="${esc(request.id)}">
        <label>Message to the member (optional)<textarea name="member_message" maxlength="1000" rows="2" placeholder="Added to the notice the member receives."></textarea></label>
        <div class="admin-row-actions">${actions.map(([decision, label]) => `<button type="submit" name="decision" value="${esc(decision)}" class="${decision === 'complete' || decision === 'decline' ? 'admin-danger-button' : ''}">${esc(label)}</button>`).join('')}</div>
      </form>` : ''}
    </article>`;
  }).join('')}</section>` : `<div class="admin-empty"><span aria-hidden="true">◇</span><h2>${payload.view === 'open' ? 'No open account requests' : 'Nothing here'}</h2><p>Requests appear here as soon as a member asks to deactivate or delete their account.</p></div>`;
  return `<nav class="admin-approval-tabs" aria-label="Account request view">${tabs}</nav>${list}`;
}

export function bindAccountRequests({ view, supabase, onReload, onHighRisk, onNotice, onError }) {
  document.querySelectorAll('form[data-account-request]').forEach((form) => form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const decision = event.submitter?.value || '';
    const label = event.submitter?.textContent?.trim() || 'Confirm';
    const message = String(new FormData(form).get('member_message') || '').trim();
    if (message.length > 1000) return onError('Keep the message to the member under 1,000 characters.');
    const row = (view.payload?.rows || []).find((item) => item.id === form.dataset.accountRequest);
    const reason = await requestActionReason({
      title: `${label}: ${row?.name || 'member'}`,
      detail: decision === 'complete' ? 'The account is deactivated now and the member is told. Personal data erasure for a deletion is finished by the trusted data tooling.' : 'The member is told about this decision.',
      confirm: label, danger: decision === 'complete' || decision === 'decline',
    });
    if (!reason) return;
    void onHighRisk(async () => {
      const result = await supabase.rpc('admin_decide_account_request', { p_request_id: form.dataset.accountRequest, p_decision: decision, p_member_message: message || null, p_reason: reason });
      if (result.error) throw result.error;
      onNotice(`${label}: done. The member was notified.`);
      await onReload();
    });
  }));
}
