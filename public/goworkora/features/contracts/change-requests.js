// Change requests: extra work the freelancer proposes on a contract (title,
// description, price, due date, done-means checklist). The client accepts
// (a draft milestone with those terms is created and then funded as usual)
// or declines with a note. Used on the contract page and in contract
// conversations; every write goes through a database function that checks
// who may act.
import { confirmDialog } from '../../shared/confirm-dialog.js?v=fl-pages-20261129';
import { taskWording } from '../../shared/server-text.js?v=fl-pages-20261129';

export const CHANGE_REQUEST_STATUS_LABELS = Object.freeze({ proposed: 'Waiting for the client', accepted: 'Accepted', declined: 'Declined', withdrawn: 'Withdrawn' });
export const MAX_DONE_MEANS = 10;

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
export const changeRequestMoney = (minor, currency = 'USD') => `${currency} ${(Number(minor || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const dateLabel = (value) => (value ? new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'No due date');

/** Splits a textarea into done-means items (one per line, bullets removed). */
export function parseDoneMeans(text) {
  return String(text ?? '').split(/\r?\n/).map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter((line) => line.length >= 3);
}

/** Field errors for a change request draft; empty object when it can be sent. */
export function validateChangeRequest({ title, amount, dueAt, doneMeans }, now = new Date()) {
  const errors = {};
  const cleanTitle = String(title ?? '').trim();
  if (cleanTitle.length < 3 || cleanTitle.length > 180) errors.title = 'Give the extra work a short title (3 to 180 characters).';
  const price = Number(amount);
  if (!Number.isFinite(price) || price <= 0) errors.amount = 'Set a price in USD for the extra work.';
  else if (price > 1000000) errors.amount = 'Keep the price under USD 1,000,000.';
  if (dueAt) {
    const due = new Date(dueAt);
    if (Number.isNaN(due.getTime()) || due <= now) errors.dueAt = 'Pick a due date in the future.';
  }
  if ((doneMeans || []).length > MAX_DONE_MEANS) errors.doneMeans = `Use at most ${MAX_DONE_MEANS} done-means items.`;
  if (!(doneMeans || []).length) errors.doneMeans = 'Add at least one done-means item so both sides know when it is finished.';
  return errors;
}

/** Markup for a list of change requests, with the actions the viewer may take. */
export function changeRequestsMarkup(requests, { role, userId, canPropose = false } = {}) {
  const rows = (requests || []).map((request) => {
    const waiting = request.status === 'proposed';
    const actions = waiting && role === 'client'
      ? `<div class="cr-actions"><button type="button" class="cw-button" data-cr-decline="${esc(request.id)}">Decline…</button><button type="button" class="cw-button primary" data-cr-accept="${esc(request.id)}">Accept and add milestone</button></div>`
      : waiting && request.proposed_by_user_id === userId
        ? `<div class="cr-actions"><button type="button" class="cw-button" data-cr-withdraw="${esc(request.id)}">Withdraw</button></div>`
        : '';
    const criteria = (request.done_means || []).length ? `<div class="milestone-criteria"><span>Done means</span><ul>${request.done_means.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></div>` : '';
    const note = request.response_note ? `<p class="cr-note"><strong>${request.status === 'declined' ? 'Client’s note' : 'Note'}:</strong> ${esc(request.response_note)}</p>` : '';
    const prefill = request.prefill_source === 'ai' ? '<span class="ai-source-chip">Drafted with Ora</span>' : request.prefill_source === 'rules' ? '<span class="ai-source-chip">Drafted by the automatic check</span>' : '';
    return `<article class="cr-card" data-cr-status="${esc(request.status)}"><header><div><span class="cr-status ${esc(request.status)}">${esc(CHANGE_REQUEST_STATUS_LABELS[request.status] || request.status)}</span>${prefill}<h3>${esc(request.title)}</h3></div><strong>${esc(changeRequestMoney(request.amount_minor, request.currency))}</strong></header>${request.description ? `<p>${esc(request.description)}</p>` : ''}${criteria}<dl class="cr-meta"><div><dt>Due</dt><dd>${esc(dateLabel(request.due_at))}</dd></div><div><dt>Proposed by</dt><dd>${esc(request.proposed_by_name || 'Freelancer')}</dd></div>${request.status === 'accepted' ? '<div><dt>Milestone</dt><dd>Added as a draft</dd></div>' : ''}</dl>${note}${actions}</article>`;
  }).join('');
  const intro = role === 'freelancer'
    ? 'Asked for something outside the agreed milestones? Send a change request with a price and a done-means checklist. If the client accepts, it becomes a new milestone.'
    : 'Extra work the freelancer proposed. Accepting adds a draft milestone with these terms; you fund it like any other milestone.';
  return `<section class="cr-section" aria-labelledby="cr-heading"><header><div><span>Scope changes</span><h2 id="cr-heading">Change requests</h2></div>${canPropose ? '<button type="button" class="cw-button" id="cr-new">Propose extra work</button>' : ''}</header><p class="cr-intro">${esc(intro)}</p>${rows ? `<div class="cr-list">${rows}</div>` : '<p class="cr-empty">No change requests yet.</p>'}</section>`;
}

function friendlyError(error, fallback) {
  const message = String(error?.message || '');
  if (/due date|price|title|done-means|five change requests|already answered|cannot take new|has passed|short note|contract value|exceed/i.test(message)) return taskWording(message.replace(/\.$/, '') + '.');
  return fallback;
}

/**
 * Opens the change request form. prefill: { title, description, done_means }.
 * Resolves with the saved request, or null when cancelled.
 */
export function openChangeRequestDialog({ supabase, contractId, prefill = {}, scopeCheckId = null, prefillSource = 'manual' }) {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement;
    const backdrop = document.createElement('div');
    backdrop.className = 'gw-confirm-backdrop cr-backdrop';
    const tomorrow = new Date(Date.now() + 7 * 86400000);
    const dueDefault = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
    const fromCheck = prefillSource !== 'manual' ? `<p class="cr-prefill-note">${prefillSource === 'ai' ? 'Drafted with Ora from the client’s message.' : 'Drafted by the automatic check from the client’s message.'} Check every field before you send it.</p>` : '';
    backdrop.innerHTML = `<form class="gw-confirm cr-dialog" role="dialog" aria-modal="true" aria-labelledby="cr-dialog-title" novalidate><h2 id="cr-dialog-title">Send a change request</h2><p>Describe the extra work, its price and what “done” means. The client can accept it as a new milestone or decline it.</p>${fromCheck}<label class="cr-field"><span>Title</span><input name="title" maxlength="180" required value="${esc(prefill.title || '')}"></label><label class="cr-field"><span>What the extra work includes</span><textarea name="description" rows="3" maxlength="4000">${esc(prefill.description || '')}</textarea></label><div class="cr-field-row"><label class="cr-field"><span>Price (USD)</span><input name="amount" type="number" min="1" step="0.01" inputmode="decimal" required></label><label class="cr-field"><span>Due date</span><input name="due" type="date" value="${dueDefault}"></label></div><label class="cr-field"><span>Done means (one item per line)</span><textarea name="done" rows="4" maxlength="3000">${esc((prefill.done_means || []).join('\n'))}</textarea></label><p class="cr-error" role="alert"></p><div class="gw-confirm-actions"><button type="button" class="gw-confirm-cancel" data-cr-cancel>Cancel</button><button type="submit" class="gw-confirm-accept">Send change request</button></div></form>`;
    const form = backdrop.querySelector('form');
    const errorNode = backdrop.querySelector('.cr-error');
    const inert = [...document.body.children].filter((region) => region.tagName !== 'SCRIPT' && !region.hasAttribute('inert'));
    const finish = (value) => {
      document.removeEventListener('keydown', onKeydown, true);
      inert.forEach((region) => region.removeAttribute('inert'));
      backdrop.remove();
      if (previousFocus && document.contains(previousFocus)) previousFocus.focus?.();
      resolve(value);
    };
    const onKeydown = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(null); } };
    backdrop.querySelector('[data-cr-cancel]').addEventListener('click', () => finish(null));
    backdrop.addEventListener('click', (event) => { if (event.target === backdrop) finish(null); });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const doneMeans = parseDoneMeans(data.get('done'));
      const dueValue = String(data.get('due') || '');
      // A date means the end of that day where the freelancer is.
      const dueAt = dueValue ? new Date(`${dueValue}T23:59:00`) : null;
      const errors = validateChangeRequest({ title: data.get('title'), amount: data.get('amount'), dueAt, doneMeans });
      const first = Object.values(errors)[0];
      if (first) { errorNode.textContent = first; return; }
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true; submit.textContent = 'Sending…'; errorNode.textContent = '';
      const { data: saved, error } = await supabase.rpc('propose_contract_change_request', {
        p_contract_id: contractId,
        p_title: String(data.get('title')).trim(),
        p_description: String(data.get('description') || '').trim(),
        p_amount_minor: Math.round(Number(data.get('amount')) * 100),
        p_due_at: dueAt ? dueAt.toISOString() : null,
        p_done_means: doneMeans,
        p_scope_check_id: scopeCheckId,
        p_prefill_source: prefillSource,
      });
      if (error) { submit.disabled = false; submit.textContent = 'Send change request'; errorNode.textContent = friendlyError(error, 'The change request was not sent. Try again.'); return; }
      finish(saved);
    });
    inert.forEach((region) => region.setAttribute('inert', ''));
    document.body.append(backdrop);
    document.addEventListener('keydown', onKeydown, true);
    form.querySelector('input[name="title"]').focus();
  });
}

/** Accept / decline / withdraw buttons inside `scope`. onDone(message) runs after a change. */
export function bindChangeRequestActions(scope, { supabase, onDone, onError }) {
  scope.querySelectorAll('[data-cr-accept]').forEach((button) => button.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Accept this change request?', message: 'A draft milestone with this price, due date and done-means checklist is added to the contract. On a fixed-price contract the contract value grows by the same amount. Work starts once you fund it.', confirmLabel: 'Accept and add milestone', cancelLabel: 'Cancel' });
    if (!ok) return;
    button.disabled = true;
    const { error } = await supabase.rpc('respond_contract_change_request', { p_request_id: button.dataset.crAccept, p_accept: true, p_note: null });
    if (error) { button.disabled = false; onError?.(friendlyError(error, 'The change request could not be accepted. Try again.')); return; }
    await onDone?.('Change request accepted. A draft milestone was added — fund it when you are ready.');
  }));
  scope.querySelectorAll('[data-cr-decline]').forEach((button) => button.addEventListener('click', async () => {
    const note = await confirmDialog({ title: 'Decline this change request?', message: 'The freelancer sees your note and can send an updated request.', confirmLabel: 'Decline', cancelLabel: 'Cancel', reason: { label: 'Note to the freelancer', minLength: 5, placeholder: 'For example: this is covered by milestone 2, or the price is higher than planned.' } });
    if (!note) return;
    button.disabled = true;
    const { error } = await supabase.rpc('respond_contract_change_request', { p_request_id: button.dataset.crDecline, p_accept: false, p_note: note });
    if (error) { button.disabled = false; onError?.(friendlyError(error, 'The change request could not be declined. Try again.')); return; }
    await onDone?.('Change request declined. The freelancer was told.');
  }));
  scope.querySelectorAll('[data-cr-withdraw]').forEach((button) => button.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Withdraw this change request?', message: 'The client can no longer accept it. You can send a new one later.', confirmLabel: 'Withdraw', cancelLabel: 'Keep it' });
    if (!ok) return;
    button.disabled = true;
    const { error } = await supabase.rpc('withdraw_contract_change_request', { p_request_id: button.dataset.crWithdraw });
    if (error) { button.disabled = false; onError?.(friendlyError(error, 'The change request could not be withdrawn. Try again.')); return; }
    await onDone?.('Change request withdrawn.');
  }));
}

export async function loadChangeRequests(supabase, contractId) {
  const { data, error } = await supabase.rpc('list_contract_change_requests', { p_contract_id: contractId });
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

/**
 * Contract page section. role is 'client' or 'freelancer'. onChanged reloads
 * the page (a new milestone may have been added); onMessage shows a notice.
 */
export async function mountChangeRequests({ supabase, user, role, contract, container, onChanged, onMessage }) {
  if (!container || !contract?.id) return;
  let requests;
  try { requests = await loadChangeRequests(supabase, contract.id); } catch { container.innerHTML = ''; return; }
  const open = ['pending_funding', 'active', 'paused'].includes(contract.status);
  const canPropose = role === 'freelancer' && open;
  if (!requests.length && !canPropose) { container.innerHTML = ''; return; }
  container.innerHTML = changeRequestsMarkup(requests, { role, userId: user?.id, canPropose });
  container.querySelector('#cr-new')?.addEventListener('click', async () => {
    const saved = await openChangeRequestDialog({ supabase, contractId: contract.id });
    if (saved) { onMessage?.('Change request sent. The client was told.', true); await mountChangeRequests({ supabase, user, role, contract, container, onChanged, onMessage }); }
  });
  bindChangeRequestActions(container, {
    supabase,
    onError: (message) => onMessage?.(message, false),
    onDone: async (message) => { await onChanged?.(); onMessage?.(message, true); },
  });
}
