// Email and push outbox on the System health page: queue counts, a "stalled"
// warning when nothing has gone out for 30 minutes, the queue itself and an
// audited retry for failed items.
import { adminCanonicalPath, compactAdminValue, deliveryHealthState, waitingLabel } from './workflow.js?v=fl-pages-20261129';
import { requestActionReason } from './reason-dialog.js';

const PAGE_SIZE = 30;
const STATUSES = [['failed', 'Failed'], ['pending', 'Waiting'], ['processing', 'Sending'], ['delivered', 'Delivered'], ['suppressed', 'Suppressed'], ['all', 'All']];

export async function loadDelivery(supabase, route) {
  const health = await supabase.rpc('admin_delivery_health');
  if (health.error) return null;
  const channel = route.params?.channel === 'push' ? 'push' : 'email';
  const counts = health.data?.[channel] || {};
  const requested = STATUSES.some(([key]) => key === route.params?.dstatus) ? route.params.dstatus : null;
  const status = requested || (Number(counts.failed) > 0 ? 'failed' : 'pending');
  const queue = await supabase.rpc('admin_delivery_queue', {
    p_channel: channel, p_status: status === 'all' ? null : status, p_limit: PAGE_SIZE, p_offset: (route.page - 1) * PAGE_SIZE,
  });
  return { health: health.data, channel, status, queue: queue.error ? { rows: [], total: 0 } : queue.data };
}

function channelTile(key, label, counts, active, esc) {
  const state = deliveryHealthState(counts);
  const href = adminCanonicalPath('system', null, { channel: key === 'email' ? null : key });
  return `<a class="admin-delivery-tile ${active ? 'active' : ''} is-${state.tone}" href="${esc(href)}" data-admin-route="${esc(href)}" aria-current="${active ? 'true' : 'false'}">
    <span>${esc(label)}</span>
    <strong class="admin-status ${state.tone}">${esc(state.label)}</strong>
    <small>${esc(state.message)}</small>
    <dl><div><dt>Waiting</dt><dd>${esc(String(Number(counts.pending || 0) + Number(counts.processing || 0)))}</dd></div><div><dt>Failed</dt><dd>${esc(String(counts.failed || 0))}</dd></div><div><dt>Sent 24h</dt><dd>${esc(String(counts.delivered_24h || 0))}</dd></div></dl>
    <small>Last sent: ${counts.last_delivered_at ? esc(compactAdminValue(counts.last_delivered_at)) : 'never'}</small>
  </a>`;
}

export function renderDelivery(delivery, route, esc) {
  if (!delivery) return '';
  const { health, channel, status, queue } = delivery;
  const stalled = health?.email?.stalled || health?.push?.stalled;
  const rows = queue?.rows || [];
  const canRetry = Boolean(health?.can_retry);
  const tabs = STATUSES.map(([key, label]) => {
    const href = adminCanonicalPath('system', null, { channel: channel === 'email' ? null : channel, dstatus: key });
    return `<a href="${esc(href)}" data-admin-route="${esc(href)}" class="${status === key ? 'active' : ''}" aria-current="${status === key ? 'page' : 'false'}">${esc(label)}</a>`;
  }).join('');
  const total = Number(queue?.total || 0);
  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pages = total > PAGE_SIZE || route.page > 1 ? `<nav class="admin-pagination" aria-label="Outbox pages"><button type="button" data-delivery-page="${route.page - 1}" ${route.page <= 1 ? 'disabled' : ''}>← Newer</button><span>Page ${esc(String(route.page))} of ${esc(String(maxPage))}</span><button type="button" data-delivery-page="${route.page + 1}" ${route.page >= maxPage ? 'disabled' : ''}>Older →</button></nav>` : '';
  const retryable = rows.filter((row) => row.status === 'failed');
  const table = rows.length ? `<form id="admin-delivery-form"><div class="admin-table-wrap" tabindex="0" role="region" aria-label="Outbox items (scrolls sideways on small screens)"><table class="admin-delivery-table">
      <caption class="sr-only">${esc(channel === 'push' ? 'Push' : 'Email')} notifications, ${esc(status)}</caption>
      <thead><tr>${canRetry && retryable.length ? '<th scope="col"><span class="sr-only">Select</span></th>' : ''}<th scope="col">Notification</th><th scope="col">Recipient</th><th scope="col">Status</th><th scope="col">Attempts</th><th scope="col">Age</th><th scope="col">Last error</th></tr></thead>
      <tbody>${rows.map((row) => `<tr>
        ${canRetry && retryable.length ? `<td>${row.status === 'failed' ? `<input type="checkbox" name="retry" value="${esc(row.id)}" aria-label="Select ${esc(row.title || row.kind)} for retry">` : ''}</td>` : ''}
        <td><strong>${esc(row.title || '(no title)')}</strong><small>${esc(String(row.kind || '').replace(/_/g, ' '))}</small></td>
        <td>${row.user_id ? `<a href="${esc(adminCanonicalPath('users', row.user_id))}" data-admin-route="${esc(adminCanonicalPath('users', row.user_id))}">${esc(row.recipient || 'Member')}</a>` : '—'}</td>
        <td><span class="admin-status ${row.status === 'delivered' ? 'positive' : row.status === 'failed' ? 'negative' : 'warning'}">${esc(row.status)}</span></td>
        <td>${esc(String(row.attempts ?? 0))}</td>
        <td title="${esc(compactAdminValue(row.created_at))}">${esc(waitingLabel(row.created_at))}</td>
        <td class="admin-delivery-error">${esc(row.last_error || '—')}</td>
      </tr>`).join('')}</tbody></table></div>
      ${canRetry && retryable.length ? `<div class="admin-row-actions"><button type="button" data-delivery-select-all>Select all failed on this page</button><button type="submit">Retry selected</button></div>` : ''}
    </form>${pages}` : '<p class="admin-notes-empty">Nothing in this part of the outbox.</p>';
  return `<article class="admin-panel admin-delivery" aria-labelledby="admin-delivery-heading">
    <div class="admin-panel-heading"><div><span>Notifications</span><h2 id="admin-delivery-heading">Email and push outbox</h2></div><small>Checked ${esc(compactAdminValue(health?.checked_at))}</small></div>
    ${stalled ? '<p class="admin-delivery-alert" role="alert"><strong>Delivery looks stalled.</strong> Notifications have been waiting for more than 30 minutes and nothing has been sent in that time. Check the email worker and its provider key.</p>' : ''}
    <div class="admin-delivery-tiles">${channelTile('email', 'Email', health?.email || {}, channel === 'email', esc)}${channelTile('push', 'Push', health?.push || {}, channel === 'push', esc)}</div>
    <nav class="admin-approval-tabs" aria-label="Outbox status">${tabs}</nav>
    ${table}
  </article>`;
}

export function bindDelivery({ route, view, supabase, onNavigate, onReload, onHighRisk, onNotice, onError }) {
  const delivery = view.payload?.delivery;
  if (!delivery) return;
  const params = { channel: delivery.channel === 'email' ? null : delivery.channel, dstatus: route.params?.dstatus || null };
  document.querySelectorAll('[data-delivery-page]').forEach((button) => button.addEventListener('click', () => {
    onNavigate(adminCanonicalPath('system', null, { ...params, page: button.dataset.deliveryPage }));
  }));
  document.querySelector('[data-delivery-select-all]')?.addEventListener('click', () => {
    document.querySelectorAll('#admin-delivery-form input[name="retry"]').forEach((input) => { input.checked = true; });
  });
  document.querySelector('#admin-delivery-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const ids = new FormData(event.currentTarget).getAll('retry').map(String);
    if (!ids.length) return onError('Select at least one failed notification to retry.');
    const reason = await requestActionReason({ title: `Retry ${ids.length} failed ${delivery.channel} ${ids.length === 1 ? 'notification' : 'notifications'}`, detail: 'They go back into the queue and are sent on the next run.', confirm: 'Retry' });
    if (!reason) return;
    void onHighRisk(async () => {
      const result = await supabase.rpc('admin_retry_deliveries', { p_channel: delivery.channel, p_ids: ids, p_reason: reason });
      if (result.error) throw result.error;
      onNotice(`${result.data?.retried ?? ids.length} queued again for sending.`); await onReload();
    }, 'standard');
  });
}
