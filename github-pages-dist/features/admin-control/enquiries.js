// Enquiries: messages sent through the public contact form
// (contact_submissions). Status, internal notes, replies (members get a
// notification + email; visitors get an email the administrator sends from
// their mail client) and turning a safety enquiry into a safety report.
import { adminCanonicalPath, compactAdminValue, waitingLabel } from './workflow.js?v=fl-pages-20261129';
import { requestActionReason } from './reason-dialog.js';
import { noteFormMarkup, notesListMarkup } from './operations.js?v=fl-pages-20261129';

const PAGE_SIZE = 30;
export const ENQUIRY_VIEWS = [['open', 'Open'], ['done', 'Answered or closed'], ['all', 'All']];
export const ENQUIRY_STATUS_LABELS = { received: 'New', triaged: 'In progress', responded: 'Replied', closed: 'Closed', spam: 'Spam' };

export function enquiryStatusActions(status) {
  return ({
    received: [['triaged', 'Start working on it'], ['closed', 'Close'], ['spam', 'Mark as spam']],
    triaged: [['closed', 'Close'], ['spam', 'Mark as spam']],
    responded: [['triaged', 'Reopen'], ['closed', 'Close']],
    closed: [['triaged', 'Reopen']],
    spam: [['received', 'Not spam']],
  })[status] || [];
}

// A prepared email for visitors without an account.
export function enquiryMailto(email, subject, body) {
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export async function loadEnquiries(supabase, route) {
  const view = ENQUIRY_VIEWS.some(([key]) => key === route.params?.view) ? route.params.view : 'open';
  const result = await supabase.rpc('admin_enquiries', { p_status: view, p_query: route.query || null, p_limit: PAGE_SIZE, p_offset: (route.page - 1) * PAGE_SIZE });
  if (result.error) throw result.error;
  return { ...(result.data || {}), view };
}

function enquiryCard(item, payload, permissions, esc) {
  const canManage = payload.can_manage;
  const member = item.member;
  const memberHref = member ? adminCanonicalPath('users', member.id) : '';
  const isSafety = item.enquiry_type === 'safety-report';
  return `<article class="admin-panel admin-enquiry ${isSafety ? 'is-safety' : ''}" data-row-label="${esc(`${item.reference} · ${item.subject}`)}">
    <header class="admin-company-head">
      <div><h2>${esc(item.subject)}</h2>
        <p>${esc(item.reference)} · ${esc(item.enquiry_type.replace(/-/g, ' '))} · ${member ? `<a href="${esc(memberHref)}" data-admin-route="${esc(memberHref)}">${esc(member.name || item.name)}</a> (member)` : `${esc(item.name)} (${esc(item.account_type)})`} · ${esc(item.email)}${item.company ? ` · ${esc(item.company)}` : ''}</p></div>
      <div class="admin-company-badges">${isSafety ? '<span class="admin-status negative">Safety</span>' : ''}<span class="admin-status ${item.status === 'received' ? 'warning' : item.status === 'spam' ? 'neutral' : 'positive'}">${esc(ENQUIRY_STATUS_LABELS[item.status] || item.status)}</span></div>
    </header>
    <blockquote class="admin-account-reason">${esc(item.message)}</blockquote>
    <p class="admin-notes-empty">Received ${esc(compactAdminValue(item.created_at))} (${esc(waitingLabel(item.created_at))} ago) · prefers ${esc(item.preferred_contact)}${item.phone_given ? ' (phone number given)' : ''}</p>
    ${(item.replies || []).length ? `<h3 class="admin-notes-heading">Replies</h3><ol class="admin-notes-list">${item.replies.map((reply) => `<li><p>${esc(reply.body)}</p><small>${esc(reply.author_name || 'GoWorkora team')} · ${esc(compactAdminValue(reply.created_at))} · ${reply.delivery === 'notification' ? 'sent as a notification and email' : 'sent by email from your mail app'}</small></li>`).join('')}</ol>` : ''}
    ${canManage ? `<form class="admin-form admin-enquiry-reply" data-enquiry-reply="${esc(item.id)}">
      <label for="enquiry-reply-${esc(item.id)}">Reply</label>
      <textarea id="enquiry-reply-${esc(item.id)}" name="message" required minlength="2" maxlength="4000" rows="3" placeholder="${member ? 'The member receives this in their notifications and by email.' : 'We record the reply and open a prepared email to send from your mail app.'}"></textarea>
      <label class="admin-checkbox"><input type="checkbox" name="close"> Close the enquiry after replying</label>
      <button type="submit">${member ? 'Send reply' : 'Record reply and open email'}</button>
    </form>
    <div class="admin-row-actions">${enquiryStatusActions(item.status).map(([status, label]) => `<button type="button" data-enquiry-status="${esc(status)}" data-enquiry-id="${esc(item.id)}">${esc(label)}</button>`).join('')}</div>` : ''}
    ${isSafety && payload.can_report ? `<details class="admin-action-box"><summary>Turn into a safety report</summary><form class="admin-form" data-enquiry-convert="${esc(item.id)}">
      <label>Reported account (email or account id)<input name="reported" maxlength="200" placeholder="name@example.com"></label>
      <label>Task id (optional)<input name="job_id" maxlength="36" pattern="[0-9a-fA-F\\-]{36}"></label>
      <label>Category<select name="category"><option value="harassment">Harassment</option><option value="fraud">Fraud or scam</option><option value="spam">Spam</option><option value="off_platform_payment">Off-platform payment</option><option value="inappropriate_content">Inappropriate content</option><option value="other">Other</option></select></label>
      <button type="submit">Create safety report</button>
    </form></details>` : ''}
    <details class="admin-inline-notes"><summary>Internal notes (${esc(String((item.notes || []).length))})</summary>${notesListMarkup(item.notes || [], esc)}${permissions.includes('users.notes') ? noteFormMarkup('enquiry', item.id, esc) : ''}</details>
  </article>`;
}

export function renderEnquiries(payload, route, permissions, esc) {
  const counts = payload?.counts || {};
  const tabs = ENQUIRY_VIEWS.map(([key, label]) => {
    const href = adminCanonicalPath('enquiries', null, { view: key === 'open' ? null : key, q: route.query });
    return `<a href="${esc(href)}" data-admin-route="${esc(href)}" class="${payload.view === key ? 'active' : ''}" aria-current="${payload.view === key ? 'page' : 'false'}">${esc(label)}<strong>${esc(String(counts[key] ?? 0))}</strong></a>`;
  }).join('');
  const search = `<form class="admin-filterbar" id="admin-enquiry-search" role="search"><label><span>Search enquiries</span><input name="q" value="${esc(route.query)}" maxlength="120" placeholder="Reference, name, email or subject"></label><button type="submit">Search</button></form>`;
  const rows = payload?.rows || [];
  return `<nav class="admin-approval-tabs" aria-label="Enquiry view">${tabs}</nav>${counts.safety ? `<p class="admin-delivery-alert" role="note"><strong>${esc(String(counts.safety))} open safety ${counts.safety === 1 ? 'report' : 'reports'}</strong> came in through the contact form.</p>` : ''}${search}${rows.length ? `<section class="admin-company-list">${rows.map((item) => enquiryCard(item, payload, permissions, esc)).join('')}</section>` : '<div class="admin-empty"><span aria-hidden="true">◇</span><h2>No enquiries here</h2><p>Messages from the contact form appear here as soon as they are sent.</p></div>'}`;
}

export function bindEnquiries({ view, supabase, onNavigate, onReload, onHighRisk, onNotice, onError }) {
  const rpc = async (name, args) => { const result = await supabase.rpc(name, args); if (result.error) throw result.error; return result.data; };
  const rows = view.payload?.rows || [];
  const find = (id) => rows.find((row) => row.id === id);
  document.querySelector('#admin-enquiry-search')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const current = view.payload?.view || 'open';
    onNavigate(adminCanonicalPath('enquiries', null, { view: current === 'open' ? null : current, q: new FormData(event.currentTarget).get('q') }));
  });
  document.querySelectorAll('form[data-enquiry-reply]').forEach((form) => form.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const message = String(data.get('message') || '').trim();
    if (message.length < 2) return onError('Write a reply before sending.');
    void onHighRisk(async () => {
      const result = await rpc('admin_reply_enquiry', { p_enquiry_id: form.dataset.enquiryReply, p_message: message, p_close: data.get('close') === 'on' });
      if (result?.delivery === 'manual_email' && result.email) {
        globalThis.location.href = enquiryMailto(result.email, result.subject, message);
        onNotice('Reply recorded. Your mail app opened with the reply ready to send.');
      } else {
        onNotice('Reply sent. The member sees it in their notifications and by email.');
      }
      await onReload();
    }, 'standard');
  }));
  document.querySelectorAll('[data-enquiry-status]').forEach((button) => button.addEventListener('click', async () => {
    const item = find(button.dataset.enquiryId);
    const label = button.textContent.trim();
    const reason = await requestActionReason({ title: `${label}: ${item?.reference || 'enquiry'}`, confirm: label, danger: button.dataset.enquiryStatus === 'spam' });
    if (!reason) return;
    void onHighRisk(async () => {
      await rpc('admin_set_enquiry_status', { p_enquiry_id: button.dataset.enquiryId, p_status: button.dataset.enquiryStatus, p_reason: reason });
      onNotice(`${label}: done.`); await onReload();
    }, 'standard');
  }));
  document.querySelectorAll('form[data-enquiry-convert]').forEach((form) => form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const reported = String(data.get('reported') || '').trim();
    const jobId = String(data.get('job_id') || '').trim();
    if (!reported && !jobId) return onError('Say who or which task the report is about.');
    const item = find(form.dataset.enquiryConvert);
    const reason = await requestActionReason({ title: `Create a safety report from ${item?.reference || 'this enquiry'}`, detail: 'It appears in the Safety reports queue; the enquiry moves to In progress.', confirm: 'Create report' });
    if (!reason) return;
    void onHighRisk(async () => {
      const result = await rpc('admin_convert_enquiry_to_report', { p_enquiry_id: form.dataset.enquiryConvert, p_reported: reported || null, p_job_id: jobId || null, p_category: String(data.get('category') || 'other'), p_reason: reason });
      onNotice('Safety report created.');
      onNavigate(adminCanonicalPath('reports', null, { q: result?.report_id }));
    });
  }));
}
