// Safety reports with their subject: the reported account (User 360, status,
// other open reports), the reported job (status, moderation) or a reported
// message. Actions: move the case on, dismiss, warn the account, restrict it
// (from User 360) and hide the job. The reporter is told the outcome by the
// existing user_reports trigger.
import { adminCanonicalPath, compactAdminValue, waitingLabel } from './workflow.js?v=fl-pages-20261129';
import { requestActionReason } from './reason-dialog.js';

const PAGE_SIZE = 30;
export const REPORT_VIEWS = [['open', 'Open'], ['done', 'Resolved or dismissed'], ['all', 'All']];

export function reportNextStatus(status) {
  return ({ submitted: [['triaged', 'Triage'], ['dismissed', 'Dismiss']], triaged: [['investigating', 'Investigate'], ['resolved', 'Resolve'], ['dismissed', 'Dismiss']], investigating: [['resolved', 'Resolve'], ['dismissed', 'Dismiss']] })[status] || [];
}

export async function loadSafetyReports(supabase, route) {
  const view = REPORT_VIEWS.some(([key]) => key === route.params?.view) ? route.params.view : (route.query ? 'all' : 'open');
  const result = await supabase.rpc('admin_safety_reports', { p_status: view, p_query: route.query || null, p_limit: PAGE_SIZE, p_offset: (route.page - 1) * PAGE_SIZE });
  if (result.error) throw result.error;
  return { ...(result.data || {}), view };
}

function subjectMarkup(report, esc) {
  const parts = [];
  if (report.reported) {
    const href = adminCanonicalPath('users', report.reported.id);
    parts.push(`<div><dt>Reported account</dt><dd><a href="${esc(href)}" data-admin-route="${esc(href)}">${esc(report.reported.name || 'Account')}</a><small>${esc(report.reported.email || '')} · ${esc(report.reported.role || '')} · ${esc(report.reported.account_status || '')}${Number(report.reported.open_reports) > 1 ? ` · ${esc(String(report.reported.open_reports))} open reports` : ''}</small></dd></div>`);
  }
  if (report.job) {
    const href = adminCanonicalPath('jobs', null, { q: report.job.id, selected: report.job.id });
    parts.push(`<div><dt>Reported task</dt><dd><a href="${esc(href)}" data-admin-route="${esc(href)}">${esc(report.job.title)}</a><small>${esc(report.job.status)} · ${esc(report.job.moderation_status)}</small></dd></div>`);
  }
  if (report.has_message) parts.push('<div><dt>Reported message</dt><dd>Linked to a conversation message (open it through the support case view if needed).</dd></div>');
  const reporter = adminCanonicalPath('users', report.reporter.id);
  parts.push(`<div><dt>Reported by</dt><dd><a href="${esc(reporter)}" data-admin-route="${esc(reporter)}">${esc(report.reporter.name || 'Member')}</a></dd></div>`);
  return `<dl class="admin-company-facts">${parts.join('')}</dl>`;
}

function reportCard(report, payload, esc) {
  const open = ['submitted', 'triaged', 'investigating'].includes(report.status);
  const actions = payload.can_manage && open ? reportNextStatus(report.status) : [];
  return `<article class="admin-panel admin-safety-report" data-row-label="${esc(`${report.category} report`)}">
    <header class="admin-company-head"><div><h2>${esc(String(report.category).replace(/_/g, ' ').replace(/^./, (letter) => letter.toUpperCase()))}</h2><p>Filed ${esc(compactAdminValue(report.created_at))} (${esc(waitingLabel(report.created_at))} ago)${report.assigned_to ? ` · ${esc(report.assigned_to)}` : ''}</p></div>
      <span class="admin-status ${open ? 'warning' : report.status === 'resolved' ? 'positive' : 'neutral'}">${esc(report.status)}</span></header>
    <blockquote class="admin-account-reason">${esc(report.description)}</blockquote>
    ${subjectMarkup(report, esc)}
    ${open ? `<div class="admin-row-actions">
      ${actions.map(([status, label]) => `<button type="button" data-safety-status="${esc(status)}" data-report-id="${esc(report.id)}" class="${status === 'dismissed' ? 'admin-danger-button' : ''}">${esc(label)}</button>`).join('')}
      ${report.reported && payload.can_notify ? `<button type="button" data-safety-warn="${esc(report.id)}">Warn the account</button>` : ''}
      ${report.reported && payload.can_restrict ? `<a class="admin-quick-link" href="${esc(adminCanonicalPath('users', report.reported.id))}" data-admin-route="${esc(adminCanonicalPath('users', report.reported.id))}">Restrict on their account page</a>` : ''}
      ${report.job && payload.can_moderate && report.job.moderation_status !== 'hidden' ? `<button type="button" class="admin-danger-button" data-safety-hide-job="${esc(report.job.id)}" data-report-id="${esc(report.id)}" data-report-status="${esc(report.status)}">Hide the task</button>` : ''}
    </div>` : ''}
  </article>`;
}

export function renderSafetyReports(payload, route, esc) {
  const counts = payload?.counts || {};
  const tabs = REPORT_VIEWS.map(([key, label]) => {
    const href = adminCanonicalPath('reports', null, { view: key === 'open' ? null : key });
    return `<a href="${esc(href)}" data-admin-route="${esc(href)}" class="${payload.view === key ? 'active' : ''}" aria-current="${payload.view === key ? 'page' : 'false'}">${esc(label)}<strong>${esc(String(counts[key] ?? 0))}</strong></a>`;
  }).join('');
  const rows = payload?.rows || [];
  return `<nav class="admin-approval-tabs" aria-label="Report view">${tabs}</nav>${rows.length ? `<section class="admin-company-list">${rows.map((report) => reportCard(report, payload, esc)).join('')}</section>` : '<div class="admin-empty"><span aria-hidden="true">◇</span><h2>No reports here</h2><p>Reports about accounts, profiles, tasks and messages appear here.</p></div>'}`;
}

export function bindSafetyReports({ view, supabase, onReload, onHighRisk, onNotice }) {
  const rpc = async (name, args) => { const result = await supabase.rpc(name, args); if (result.error) throw result.error; return result.data; };
  const find = (id) => (view.payload?.rows || []).find((row) => row.id === id);
  const payload = () => view.payload || {};
  document.querySelectorAll('[data-safety-status]').forEach((button) => button.addEventListener('click', async () => {
    const label = button.textContent.trim();
    const reason = await requestActionReason({ title: `${label} this report`, detail: button.dataset.safetyStatus === 'resolved' || button.dataset.safetyStatus === 'dismissed' ? 'The person who reported it is told the outcome.' : '', confirm: label, danger: button.dataset.safetyStatus === 'dismissed' });
    if (!reason) return;
    void onHighRisk(async () => {
      await rpc('admin_update_user_report', { p_report_id: button.dataset.reportId, p_status: button.dataset.safetyStatus, p_reason: reason });
      onNotice(`${label}: done.`); await onReload();
    });
  }));
  document.querySelectorAll('[data-safety-warn]').forEach((button) => button.addEventListener('click', async () => {
    const report = find(button.dataset.safetyWarn);
    const result = await requestActionReason({ title: `Warn ${report?.reported?.name || 'the account'}`, detail: 'Write the warning in the message box; the internal reason is not shared.', confirm: 'Send warning', withMemberMessage: true, memberMessageRequired: true, memberMessageLabel: 'Warning to the member' });
    if (!result) return;
    void onHighRisk(async () => {
      await rpc('admin_notify_user', { p_user_id: report.reported.id, p_title: 'A message about your account', p_body: result.memberMessage, p_reason: result.reason });
      onNotice('Warning sent to the member.'); await onReload();
    });
  }));
  document.querySelectorAll('[data-safety-hide-job]').forEach((button) => button.addEventListener('click', async () => {
    const canResolve = payload().can_manage;
    const result = await requestActionReason({
      title: 'Hide the reported task', detail: 'The client is told it was hidden after a review.', confirm: 'Hide task', danger: true,
      checkbox: canResolve ? { label: 'Also resolve this report (the person who reported it is told action was taken)', checked: true } : null,
    });
    if (!result) return;
    const reason = typeof result === 'string' ? result : result.reason;
    const resolve = typeof result === 'object' && result.checked;
    void onHighRisk(async () => {
      await rpc('admin_resource_action', { p_resource: 'job', p_resource_id: button.dataset.safetyHideJob, p_action: 'hide', p_reason: reason });
      if (resolve) {
        // A new report must be triaged before it can be resolved.
        if (button.dataset.reportStatus === 'submitted') await rpc('admin_update_user_report', { p_report_id: button.dataset.reportId, p_status: 'triaged', p_reason: reason });
        await rpc('admin_update_user_report', { p_report_id: button.dataset.reportId, p_status: 'resolved', p_reason: reason });
      }
      onNotice(resolve ? 'The task is hidden, the client was told and the report is resolved (the reporter was told).' : 'The task is hidden and the client was told.');
      await onReload();
    });
  }));
}
