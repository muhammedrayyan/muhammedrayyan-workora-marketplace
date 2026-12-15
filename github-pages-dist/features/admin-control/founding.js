// Control Centre: founding beta — talent requests from visitors and beta
// invite codes.
//
// Everything comes from admin_talent_requests and admin_founding_invites, and
// every change goes through a SECURITY DEFINER function that re-checks
// founding.manage with a recent authenticator code and writes the audit
// history (20261125110000_founding_beta.sql). Hiding a button is only a
// convenience.
import { adminCanonicalPath, compactAdminValue } from './workflow.js?v=fl-pages-20261129';
import { TALENT_REQUEST_BUDGETS, TALENT_REQUEST_TIMEFRAMES } from '../../shared/founding-beta.js?v=fl-pages-20261129';
import { confirmDialog } from '../../shared/confirm-dialog.js?v=fl-pages-20261129';

export const FOUNDING_SECTIONS = new Set(['talent-requests', 'waitlist', 'beta-invites']);
const PAGE_SIZE = 30;

export const TALENT_REQUEST_STATUSES = Object.freeze([
  ['new', 'New'],
  ['contacted', 'Contacted'],
  ['closed', 'Closed'],
]);

export const WAITLIST_STATUSES = Object.freeze([
  ['waiting', 'Waiting'],
  ['invited', 'Invited'],
  ['closed', 'Closed'],
]);

const ROLE_INTEREST = { client: 'Hire talent', freelancer: 'Find work', not_sure: 'Not sure' };

/** Status buttons offered for a waitlist entry in its current status. */
export function waitlistActions(status) {
  if (status === 'waiting') return [['invited', 'Mark invited'], ['closed', 'Close']];
  if (status === 'invited') return [['closed', 'Close'], ['waiting', 'Move back to waiting']];
  if (status === 'closed') return [['waiting', 'Reopen']];
  return [];
}

const INVITE_STATES = Object.freeze({
  active: ['Active', 'positive'],
  used_up: ['Used up', 'warning'],
  expired: ['Expired', 'negative'],
  revoked: ['Switched off', 'negative'],
});

const REVIEW_LABELS = { draft: 'Not submitted', pending: 'Pending approval', changes_requested: 'Changes requested', approved: 'Approved', rejected: 'Not approved' };

const label = (pairs, value) => pairs.find(([key]) => key === value)?.[1] || '—';

/** The sign-up link an administrator shares for an invite code. */
export function founderInviteLink(code, role, base = 'https://www.goworkora.com/') {
  return new URL(`signup/${role === 'client' ? 'client' : 'freelancer'}?invite=${encodeURIComponent(code)}`, base).href;
}

/** Status buttons offered for a request in its current status. */
export function talentRequestActions(status) {
  if (status === 'new') return [['contacted', 'Mark contacted'], ['closed', 'Close']];
  if (status === 'contacted') return [['closed', 'Close'], ['new', 'Move back to new']];
  if (status === 'closed') return [['new', 'Reopen']];
  return [];
}

export async function loadFoundingPayload({ supabase, route }) {
  const data = (result) => { if (result.error) throw result.error; return result.data; };
  if (route.section === 'talent-requests') {
    return data(await supabase.rpc('admin_talent_requests', {
      p_status: TALENT_REQUEST_STATUSES.some(([key]) => key === route.status) ? route.status : null,
      p_query: route.query,
      p_limit: PAGE_SIZE,
      p_offset: (route.page - 1) * PAGE_SIZE,
    })) || { rows: [], total: 0, counts: {} };
  }
  if (route.section === 'waitlist') {
    return data(await supabase.rpc('admin_waitlist', {
      p_status: WAITLIST_STATUSES.some(([key]) => key === route.status) ? route.status : null,
      p_query: route.query,
      p_limit: PAGE_SIZE,
      p_offset: (route.page - 1) * PAGE_SIZE,
    })) || { rows: [], total: 0, counts: {} };
  }
  return data(await supabase.rpc('admin_founding_invites', { p_limit: PAGE_SIZE, p_offset: (route.page - 1) * PAGE_SIZE })) || { rows: [], total: 0 };
}

function pager(route, total, esc) {
  if (total <= PAGE_SIZE && route.page === 1) return '';
  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return `<nav class="admin-pagination" aria-label="Results pagination"><button type="button" data-admin-page="${route.page - 1}" ${route.page <= 1 ? 'disabled' : ''}>← Previous</button><span>Page ${esc(String(route.page))} of ${esc(String(maxPage))}</span><button type="button" data-admin-page="${route.page + 1}" ${route.page >= maxPage ? 'disabled' : ''}>Next →</button></nav>`;
}

function renderTalentRequests(route, payload, esc) {
  const rows = payload.rows || [];
  const counts = payload.counts || {};
  const canManage = Boolean(payload.can_manage);
  const tabs = [['', 'All', Number(counts.new || 0) + Number(counts.contacted || 0) + Number(counts.closed || 0)], ...TALENT_REQUEST_STATUSES.map(([key, name]) => [key, name, Number(counts[key] || 0)])]
    .map(([key, name, count]) => {
      const href = adminCanonicalPath('talent-requests', null, { status: key, q: route.query });
      return `<a href="${esc(href)}" data-admin-route="${esc(href)}" class="${(route.status || '') === key ? 'active' : ''}">${esc(name)} <strong>${esc(String(count))}</strong></a>`;
    }).join('');
  const list = rows.length ? `<section class="admin-resource-list">${rows.map((row) => `<article class="admin-resource-row" data-talent-request="${esc(row.id)}">
      <header class="admin-resource-head"><div class="admin-resource-id"><span>Request</span><code>${esc(row.reference_code)}</code></div><strong class="admin-resource-title">${esc(row.full_name || 'Visitor')}</strong><span class="admin-status ${row.status === 'new' ? 'warning' : row.status === 'contacted' ? 'positive' : 'neutral'}">${esc(label(TALENT_REQUEST_STATUSES, row.status))}</span></header>
      <p class="admin-founding-need">${esc(row.need)}</p>
      <dl>
        <div><dt>Email</dt><dd><a href="mailto:${esc(row.email)}">${esc(row.email)}</a></dd></div>
        <div><dt>Category</dt><dd>${esc(row.category || 'Not sure')}</dd></div>
        <div><dt>Budget</dt><dd>${esc(row.budget_range ? label(TALENT_REQUEST_BUDGETS, row.budget_range) : 'Not given')}</dd></div>
        <div><dt>Timeframe</dt><dd>${esc(label(TALENT_REQUEST_TIMEFRAMES, row.timeframe))}</dd></div>
        <div><dt>From</dt><dd>${esc(row.source)}</dd></div>
        <div><dt>Received</dt><dd>${esc(compactAdminValue(row.created_at))}</dd></div>
      </dl>
      ${row.admin_note ? `<p class="access-hint">Team note: ${esc(row.admin_note)}</p>` : ''}
      ${canManage ? `<div class="admin-row-actions"><label class="admin-row-note" for="talent-note-${esc(row.id)}"><span>Team note (optional, saved with the next status change)</span><input id="talent-note-${esc(row.id)}" data-talent-note="${esc(row.id)}" maxlength="2000" placeholder="e.g. Called, sending three profiles"></label>${talentRequestActions(row.status).map(([status, name]) => `<button type="button" data-talent-status="${esc(status)}" data-request-id="${esc(row.id)}">${esc(name)}</button>`).join('')}</div>` : ''}
    </article>`).join('')}</section>` : `<div class="admin-empty"><span aria-hidden="true">◇</span><h2>No talent requests ${route.status ? `marked ${esc(label(TALENT_REQUEST_STATUSES, route.status).toLowerCase())}` : 'yet'}</h2><p>Requests sent from “Tell us what you need” appear here, newest first.</p></div>`;
  return `<section class="admin-detail-stack"><nav class="admin-approval-tabs" aria-label="Request status">${tabs}</nav>${list}${pager(route, Number(payload.total || 0), esc)}</section>`;
}

function renderWaitlist(route, payload, esc) {
  const rows = payload.rows || [];
  const counts = payload.counts || {};
  const canManage = Boolean(payload.can_manage);
  const tabs = [['', 'All', Number(counts.waiting || 0) + Number(counts.invited || 0) + Number(counts.closed || 0)], ...WAITLIST_STATUSES.map(([key, name]) => [key, name, Number(counts[key] || 0)])]
    .map(([key, name, count]) => {
      const href = adminCanonicalPath('waitlist', null, { status: key, q: route.query });
      return `<a href="${esc(href)}" data-admin-route="${esc(href)}" class="${(route.status || '') === key ? 'active' : ''}">${esc(name)} <strong>${esc(String(count))}</strong></a>`;
    }).join('');
  const summary = `<p class="access-hint">${esc(String(Number(counts.client || 0)))} want to hire · ${esc(String(Number(counts.freelancer || 0)))} want to work. Create invite links under Beta invites.</p>`;
  const list = rows.length ? `<section class="admin-resource-list">${rows.map((row) => `<article class="admin-resource-row" data-waitlist-entry="${esc(row.id)}">
      <header class="admin-resource-head"><div class="admin-resource-id"><span>Waitlist</span></div><strong class="admin-resource-title">${esc(row.email)}</strong><span class="admin-status ${row.status === 'waiting' ? 'warning' : row.status === 'invited' ? 'positive' : 'neutral'}">${esc(label(WAITLIST_STATUSES, row.status))}</span></header>
      <dl>
        <div><dt>Wants to</dt><dd>${esc(ROLE_INTEREST[row.role_interest] || 'Not sure')}</dd></div>
        <div><dt>Email</dt><dd><a href="mailto:${esc(row.email)}">${esc(row.email)}</a></dd></div>
        <div><dt>Joined</dt><dd>${esc(compactAdminValue(row.created_at))}</dd></div>
      </dl>
      ${row.admin_note ? `<p class="access-hint">Team note: ${esc(row.admin_note)}</p>` : ''}
      ${canManage ? `<div class="admin-row-actions"><label class="admin-row-note" for="waitlist-note-${esc(row.id)}"><span>Team note (optional, saved with the next status change)</span><input id="waitlist-note-${esc(row.id)}" data-waitlist-note="${esc(row.id)}" maxlength="2000" placeholder="e.g. Sent invite link by email"></label>${waitlistActions(row.status).map(([status, name]) => `<button type="button" data-waitlist-status="${esc(status)}" data-entry-id="${esc(row.id)}">${esc(name)}</button>`).join('')}</div>` : ''}
    </article>`).join('')}</section>` : `<div class="admin-empty"><span aria-hidden="true">◇</span><h2>No one ${route.status ? `marked ${esc(label(WAITLIST_STATUSES, route.status).toLowerCase())}` : 'on the waitlist yet'}</h2><p>People who join from the invitation-only sign-up screen appear here, newest first.</p></div>`;
  return `<section class="admin-detail-stack"><nav class="admin-approval-tabs" aria-label="Waitlist status">${tabs}</nav>${summary}${list}${pager(route, Number(payload.total || 0), esc)}</section>`;
}

function renderInvites(route, payload, esc, base) {
  const rows = payload.rows || [];
  const canManage = Boolean(payload.can_manage);
  const form = canManage ? `<article class="admin-panel"><div class="admin-panel-heading"><div><span>Founding beta</span><h2>Create an invite link</h2></div><strong>Fresh authenticator code needed</strong></div>
    <p>Invites let new members join while sign-ups are invite-only, add a welcome to sign-up, and show you who joined through each link. Invited profiles are still reviewed before they go live.</p>
    <form id="founding-invite-create" class="admin-form"><label>Account type<select name="role" required><option value="freelancer">Freelancer</option><option value="client">Client</option></select></label><label>Maximum uses<input name="max_uses" type="number" min="1" max="500" value="10" required></label><label>Expires after (days)<input name="expires_in_days" type="number" min="1" max="180" value="30" required></label><label>Label (optional)<input name="label" maxlength="120" placeholder="e.g. Design meetup, November"></label><button type="submit">Create invite</button></form></article>` : '';
  const list = rows.length ? `<section class="admin-resource-list">${rows.map((row) => {
    const [stateName, stateClass] = INVITE_STATES[row.state] || ['Unknown', 'neutral'];
    const link = founderInviteLink(row.code, row.role, base);
    const redemptions = row.redemptions || [];
    return `<article class="admin-resource-row" data-founding-invite="${esc(row.id)}">
      <header class="admin-resource-head"><div class="admin-resource-id"><span>Invite</span><code>${esc(row.code)}</code></div><strong class="admin-resource-title">${esc(row.label || (row.role === 'client' ? 'Client invite' : 'Freelancer invite'))}</strong><span class="admin-status ${stateClass}">${esc(stateName)}</span></header>
      <dl>
        <div><dt>For</dt><dd>${row.role === 'client' ? 'Clients' : 'Freelancers'}</dd></div>
        <div><dt>Used</dt><dd>${esc(`${row.use_count} of ${row.max_uses}`)}</dd></div>
        <div><dt>Expires</dt><dd>${esc(compactAdminValue(row.expires_at))}</dd></div>
        <div><dt>Label</dt><dd>${esc(row.label || '—')}</dd></div>
        <div><dt>Created</dt><dd>${esc(compactAdminValue(row.created_at))}</dd></div>
      </dl>
      <code class="admin-founding-link">${esc(link)}</code>
      ${redemptions.length ? `<ul class="admin-founding-redemptions">${redemptions.map((item) => `<li>${esc(item.name || 'Member')} · ${item.account_role === 'client' ? 'Client' : 'Freelancer'} · ${esc(REVIEW_LABELS[item.review_status] || 'Review status unknown')} · ${esc(compactAdminValue(item.redeemed_at))}</li>`).join('')}</ul>` : '<p class="access-hint">Nobody has joined with this link yet.</p>'}
      <div class="admin-row-actions"><button type="button" data-copy-invite="${esc(link)}">Copy link</button>${canManage && row.state === 'active' ? `<button type="button" class="admin-danger-button" data-revoke-invite="${esc(row.id)}" data-invite-code="${esc(row.code)}">Switch off link…</button>` : ''}</div>
    </article>`;
  }).join('')}</section>` : '<div class="admin-empty"><span aria-hidden="true">◇</span><h2>No invite links yet</h2><p>Create one to welcome your first founding freelancers and clients.</p></div>';
  return `<section class="admin-detail-stack">${form}${list}${pager(route, Number(payload.total || 0), esc)}</section>`;
}

export function renderFoundingSection(route, payload, esc, base = globalThis.document?.baseURI) {
  if (route.section === 'talent-requests') return renderTalentRequests(route, payload || {}, esc);
  if (route.section === 'waitlist') return renderWaitlist(route, payload || {}, esc);
  return renderInvites(route, payload || {}, esc, base || 'https://www.goworkora.com/');
}

export function bindFoundingSection({ supabase, onReload, onHighRisk, onError, onNotice }) {
  const rpc = async (name, args) => { const result = await supabase.rpc(name, args); if (result.error) throw result.error; return result.data; };
  document.querySelectorAll('[data-talent-status]').forEach((button) => button.addEventListener('click', () => {
    const id = button.dataset.requestId;
    const status = button.dataset.talentStatus;
    const note = document.querySelector(`[data-talent-note="${CSS.escape(id)}"]`)?.value.trim() || null;
    void onHighRisk(async () => {
      await rpc('admin_set_talent_request_status', { p_request_id: id, p_status: status, p_note: note });
      onNotice(`Request marked ${status}. The change is recorded in the audit history.`);
      await onReload();
    });
  }));
  document.querySelectorAll('[data-waitlist-status]').forEach((button) => button.addEventListener('click', () => {
    const id = button.dataset.entryId;
    const status = button.dataset.waitlistStatus;
    const note = document.querySelector(`[data-waitlist-note="${CSS.escape(id)}"]`)?.value.trim() || null;
    void onHighRisk(async () => {
      await rpc('admin_set_waitlist_status', { p_entry_id: id, p_status: status, p_note: note });
      onNotice(`Waitlist entry marked ${status}. The change is recorded in the audit history.`);
      await onReload();
    });
  }));
  document.querySelector('#founding-invite-create')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const maxUses = Number.parseInt(String(form.get('max_uses') || ''), 10);
    const days = Number.parseInt(String(form.get('expires_in_days') || ''), 10);
    if (!(maxUses >= 1 && maxUses <= 500)) return onError('Maximum uses must be between 1 and 500.');
    if (!(days >= 1 && days <= 180)) return onError('Choose an expiry between 1 and 180 days.');
    const args = { p_role: String(form.get('role') || ''), p_max_uses: maxUses, p_expires_in_days: days, p_label: String(form.get('label') || '').trim() || null };
    void onHighRisk(async () => {
      const created = await rpc('admin_create_founding_invite', args);
      onNotice(`Invite ${created?.code || ''} created. Copy its link below to share it.`);
      await onReload();
    });
  });
  document.querySelectorAll('[data-revoke-invite]').forEach((button) => button.addEventListener('click', async () => {
    const id = button.dataset.revokeInvite;
    const confirmed = await confirmDialog({
      title: `Switch off invite ${button.dataset.inviteCode || ''}?`.replace(' ?', '?'),
      message: 'Nobody new can sign up with this link. People who already joined keep their accounts. This cannot be undone; create a new link if you need one again.',
      confirmLabel: 'Switch off link',
      tone: 'danger',
    });
    if (!confirmed) return;
    void onHighRisk(async () => {
      await rpc('admin_revoke_founding_invite', { p_invite_id: id });
      onNotice('The invite was switched off. People who already joined keep their accounts.');
      await onReload();
    });
  }));
  document.querySelectorAll('[data-copy-invite]').forEach((button) => button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copyInvite);
      button.textContent = 'Link copied';
    } catch {
      button.textContent = 'Copy failed — select the link above';
    }
  }));
}
