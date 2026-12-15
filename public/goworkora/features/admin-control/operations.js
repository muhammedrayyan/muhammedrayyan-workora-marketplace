// Operations console for the Control Centre: the Today triage board, the
// User 360 page with quick actions, internal notes, approvals waiting time and
// the readable activity timeline. Every read and write goes through a
// permission-checked admin_* RPC; writes also need a recent authenticator
// code (onHighRisk) and are recorded in the audit history by the database.
import {
  REVIEW_SLA_WORKING_DAYS,
  activityArea,
  activityChanges,
  activityPhrase,
  adminCanonicalPath,
  adminRoleLabel,
  compactAdminValue,
  groupActivityByDay,
  orderTriageQueues,
  reviewSlaState,
  validateAdminNote,
  validateAdminNotice,
  waitingLabel,
  ACTIVITY_AREAS,
  NON_WORK_QUEUES,
  goSparksLabel,
} from './workflow.js?v=fl-pages-20261129';

export const ACTIVITY_PAGE_SIZE = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function words(value) {
  const text = String(value ?? '').replace(/[._]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '—';
}

function tone(value) {
  const normalized = String(value || '').toLowerCase();
  if (/active|published|verified|resolved|succeeded|approved|completed|released/.test(normalized)) return 'positive';
  if (/pending|submitted|review|processing|paused|waiting|changes|funding|opened|awaiting/.test(normalized)) return 'warning';
  if (/failed|rejected|suspended|deactivated|hidden|void|cancelled|disputed/.test(normalized)) return 'negative';
  return 'neutral';
}

function money(minor, currency) {
  const amount = Number(minor);
  if (!Number.isFinite(amount)) return '—';
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: String(currency || 'USD').toUpperCase() }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency || ''}`.trim();
  }
}

function link(href, label, esc, className = '') {
  return `<a ${className ? `class="${className}" ` : ''}href="${esc(href)}" data-admin-route="${esc(href)}">${label}</a>`;
}

function empty(title, body, esc) {
  return `<div class="admin-empty admin-empty-compact"><span aria-hidden="true">◇</span><h2>${esc(title)}</h2><p>${esc(body)}</p></div>`;
}

function initials(name) {
  return String(name || 'U').trim().slice(0, 2).toUpperCase() || 'U';
}

const REVIEW_LABELS = { draft: 'Not submitted', pending: 'Pending approval', changes_requested: 'Changes requested', approved: 'Approved', rejected: 'Not approved' };

// ---------------------------------------------------------------------------
// Today: triage board
// ---------------------------------------------------------------------------

// Support requests and disputes assigned to the signed-in administrator.
// Profile approvals have no assignment, so they stay in the shared queue
// (oldest first) and are not part of "my queue".
// The overview shows the first few of each queue; the queue page has the rest.
export const TRIAGE_PREVIEW = 3;

function myQueueItems(myQueue) {
  if (!myQueue || (myQueue.support == null && myQueue.disputes == null)) return null;
  return [
    ...(myQueue.support || []).map((item) => ({ ...item, kind: 'Support', href: adminCanonicalPath('support', null, { q: item.id }) })),
    ...(myQueue.disputes || []).map((item) => ({ ...item, kind: 'Dispute', href: adminCanonicalPath('disputes', item.id) })),
  ];
}

export function myQueueMarkup(myQueue, esc, now = new Date()) {
  const items = myQueueItems(myQueue);
  if (!items) return '';
  return `<article class="admin-triage-card admin-my-queue ${items.some((item) => item.overdue) ? 'has-overdue' : items.length ? 'has-items' : 'is-clear'}" aria-labelledby="triage-mine">
      <header><h2 id="triage-mine">Assigned to me</h2><strong class="admin-triage-count">${esc(String(items.length))}</strong></header>
      <p class="admin-triage-meta"><span>Support requests and disputes you own</span></p>
      ${items.length ? `<ul class="admin-triage-items">${items.slice(0, TRIAGE_PREVIEW).map((item) => `<li>${link(item.href, `<strong>${esc(item.title || 'Record')}</strong><small>${esc(item.kind)} · ${esc(item.subtitle || '')}</small>`, esc)}<span class="admin-wait ${item.overdue ? 'overdue' : ''}">${esc(waitingLabel(item.since, now))}</span></li>`).join('')}</ul>` : '<p class="admin-triage-clear">Nothing is assigned to you. Use “Assign to me” on a support request or dispute to build your queue.</p>'}
    </article>`;
}

export function renderTriageBoard(triage, esc, now = new Date(), myQueue = null) {
  const queues = orderTriageQueues(triage?.queues || []);
  const finder = `<form class="admin-user-finder" id="admin-user-finder" role="search">
      <label for="admin-user-finder-input">Find a user</label>
      <div><input id="admin-user-finder-input" name="q" minlength="2" maxlength="120" autocomplete="off" placeholder="Name, email or company"><button type="submit">Find</button></div>
    </form>`;
  const work = queues.filter(({ definition }) => !NON_WORK_QUEUES.has(definition.key));
  const attention = work.reduce((total, { queue }) => total + Number(queue.count || 0), 0);
  const overdue = work.reduce((total, { queue }) => total + Number(queue.overdue || 0), 0);
  const delivery = queues.find(({ definition }) => definition.key === 'delivery')?.queue;
  const deliveryChip = delivery
    ? (delivery.stalled ? `<a class="admin-status negative" href="${esc(adminCanonicalPath('system'))}" data-admin-route="${esc(adminCanonicalPath('system'))}">Email delivery stalled · ${esc(String(delivery.waiting ?? 0))} waiting</a>`
      : Number(delivery.failed) > 0 ? `<a class="admin-status warning" href="${esc(adminCanonicalPath('system'))}" data-admin-route="${esc(adminCanonicalPath('system'))}">${esc(String(delivery.failed))} notifications failed</a>`
        : '<span class="admin-status positive">Email delivery healthy</span>')
    : '';
  const summary = `<div class="admin-today-summary" role="status">
      <strong>${esc(String(attention))}</strong><span>${attention === 1 ? 'work item needs' : 'work items need'} attention</span>
      ${overdue ? `<span class="admin-status negative">${esc(String(overdue))} overdue</span>` : '<span class="admin-status positive">Nothing overdue</span>'}
      ${deliveryChip}
      <small>${esc(String(triage?.new_today ?? 0))} joined today · ${esc(String(triage?.new_week ?? 0))} this week</small>
    </div>`;
  // Queues with work get a card (overdue first); the rest share one "All clear" row.
  const busy = queues.filter(({ queue }) => Number(queue.count || 0) > 0);
  const clear = queues.filter(({ queue }) => !(Number(queue.count || 0) > 0));
  const mine = myQueueItems(myQueue);
  const cards = busy.map(({ definition, queue }) => {
    const count = Number(queue.count || 0);
    const late = Number(queue.overdue || 0);
    const extra = [
      queue.unanswered ? `${queue.unanswered} not picked up yet` : '',
      queue.unassigned ? `${queue.unassigned} unassigned` : '',
      queue.stuck ? `${queue.stuck} stuck in processing` : '',
      queue.resubmissions ? `${queue.resubmissions} resubmitted` : '',
      queue.blocked ? `${queue.blocked} waiting on open contracts` : '',
      queue.duplicates ? `${queue.duplicates} possible duplicates` : '',
      queue.suspended ? `${queue.suspended} suspended` : '',
      queue.stalled ? 'delivery stalled' : '',
      queue.failed ? `${queue.failed} failed` : '',
      queue.safety ? `${queue.safety} safety ${Number(queue.safety) === 1 ? 'report' : 'reports'}` : '',
      queue.waiting ? `${queue.waiting} emails waiting` : '',
      queue.failed_webhooks ? `${queue.failed_webhooks} provider events failed` : '',
    ].filter(Boolean);
    const listed = (queue.items || []).slice(0, TRIAGE_PREVIEW);
    const more = Math.max(0, count - listed.length);
    const items = listed.map((item) => `<li>
        ${link(definition.link(item), `<strong>${esc(item.title || 'Record')}</strong><small>${esc(item.subtitle || '')}</small>`, esc)}
        <span class="admin-wait ${item.overdue ? 'overdue' : ''}" title="Waiting since ${esc(compactAdminValue(item.since))}">${esc(waitingLabel(item.since, now))}</span>
      </li>`).join('');
    const queuePath = adminCanonicalPath(definition.section);
    return `<article class="admin-triage-card ${late ? 'has-overdue' : count ? 'has-items' : 'is-clear'}" aria-labelledby="triage-${esc(definition.key)}">
      <header>
        <h2 id="triage-${esc(definition.key)}">${esc(definition.label)}</h2>
        <strong class="admin-triage-count">${esc(String(count))}</strong>
      </header>
      <p class="admin-triage-meta">${late ? `<span class="admin-status negative">${esc(String(late))} ${esc(definition.overdue)}</span>` : ''}${queue.oldest_at && count ? `<span>Oldest waiting ${esc(waitingLabel(queue.oldest_at, now))}</span>` : ''}${extra.map((entry) => `<span>${esc(entry)}</span>`).join('')}</p>
      <ul class="admin-triage-items">${items}</ul>
      ${link(queuePath, `${more ? `${esc(String(more))} more in the queue` : 'Open the queue'}<span class="sr-only"> for ${esc(definition.label.toLowerCase())}</span> →`, esc, 'admin-triage-open')}
    </article>`;
  }).join('');
  const clearChips = [
    ...(mine && !mine.length ? ['<span class="admin-clear-chip is-mine">Nothing assigned to you</span>'] : []),
    ...clear.map(({ definition }) => link(adminCanonicalPath(definition.section), esc(definition.label), esc, 'admin-clear-chip')),
  ];
  const clearRow = clearChips.length ? `<div class="admin-clear-row" aria-label="Queues with nothing waiting"><span class="admin-clear-label">All clear</span>${clearChips.join('')}</div>` : '';
  return `<section class="admin-today" aria-labelledby="admin-today-heading">
      <div class="admin-today-heading"><div><span>Today</span><h2 id="admin-today-heading">What needs attention</h2></div>${finder}</div>
      ${summary}
      ${queues.length || myQueue ? `${mine?.length || busy.length ? `<div class="admin-triage-grid">${mine?.length ? myQueueMarkup(myQueue, esc, now) : ''}${cards}</div>` : ''}${clearRow}` : empty('No queues for this role', 'Your administrator role does not include any work queues.', esc)}
    </section>`;
}

export function bindUserFinder({ onNavigate, onError }) {
  document.querySelector('#admin-user-finder')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get('q') || '').trim();
    if (query.length < 2) return onError('Enter at least two characters of a name, email or company.');
    onNavigate(adminCanonicalPath('users', null, { q: query }));
  });
}

// ---------------------------------------------------------------------------
// Approvals: waiting time and SLA
// ---------------------------------------------------------------------------

export function renderReviewStats(stats, esc, now = new Date()) {
  if (!stats) return '';
  const pending = Number(stats.pending || 0);
  const overdue = Number(stats.overdue || 0);
  return `<section class="admin-review-stats" aria-label="Approvals waiting time">
      <div><strong>${esc(String(pending))}</strong><span>waiting for a decision</span></div>
      <div class="${overdue ? 'is-overdue' : ''}"><strong>${esc(String(overdue))}</strong><span>over ${REVIEW_SLA_WORKING_DAYS} working days</span></div>
      <div><strong>${esc(String(stats.due_today || 0))}</strong><span>due today</span></div>
      <div><strong>${esc(stats.oldest_at && pending ? waitingLabel(stats.oldest_at, now) : '—')}</strong><span>oldest wait</span></div>
    </section>`;
}

export function reviewSlaBadge(row, esc, now = new Date()) {
  if (row.status !== 'pending') return '';
  const since = row.submitted_at || row.created_at;
  const state = reviewSlaState(since, now);
  const label = state === 'overdue' ? 'Overdue' : state === 'due_today' ? 'Due today' : 'On time';
  const toneClass = state === 'overdue' ? 'negative' : state === 'due_today' ? 'warning' : 'positive';
  return `<span class="admin-status ${toneClass}" title="Decision target: ${REVIEW_SLA_WORKING_DAYS} working days">${label}</span><small>Waiting ${esc(waitingLabel(since, now))}</small>`;
}

// ---------------------------------------------------------------------------
// Internal notes
// ---------------------------------------------------------------------------

export function notesListMarkup(notes, esc) {
  if (!notes?.length) return '<p class="admin-notes-empty">No internal notes yet.</p>';
  return `<ol class="admin-notes-list">${notes.map((note) => `<li>
      <p>${esc(note.body)}</p>
      <small>${esc(note.author_name || 'Administrator')} · <time datetime="${esc(note.created_at)}">${esc(compactAdminValue(note.created_at))}</time></small>
    </li>`).join('')}</ol>`;
}

export function noteFormMarkup(subjectType, subjectId, esc) {
  const id = `admin-note-${esc(subjectType)}-${esc(String(subjectId).slice(0, 8))}`;
  return `<form class="admin-form admin-note-form" data-note-subject-type="${esc(subjectType)}" data-note-subject-id="${esc(subjectId)}">
      <label for="${id}">New internal note</label>
      <textarea id="${id}" name="body" required minlength="2" maxlength="4000" rows="3" placeholder="What happened, what you agreed, what to watch for. Members never see notes."></textarea>
      <button type="submit">Save note</button>
    </form>`;
}

export function bindNotes({ supabase, permissions, onHighRisk, onReload, onNotice, onError, esc }) {
  const canWrite = permissions.includes('users.notes');
  const bindForm = (form, container) => form.addEventListener('submit', (event) => {
    event.preventDefault();
    const body = String(new FormData(form).get('body') || '').trim();
    const problem = validateAdminNote(body);
    if (problem) return onError(problem);
    void onHighRisk(async () => {
      const result = await supabase.rpc('admin_add_note', {
        p_subject_type: form.dataset.noteSubjectType,
        p_subject_id: form.dataset.noteSubjectId,
        p_body: body,
      });
      if (result.error) throw result.error;
      if (container) {
        await loadInto(container);
        container.querySelector('[data-notes-status]')?.replaceChildren('Note saved.');
      } else {
        onNotice('Note saved. Only administrators can see it.');
        await onReload();
      }
    }, 'standard');
  });
  const loadInto = async (container) => {
    const isSupport = container.dataset.notesLazy === 'support_request';
    const result = isSupport
      ? await supabase.rpc('admin_support_request_context', { p_request_id: container.dataset.notesId })
      : await supabase.rpc('admin_notes_list', {
        p_subject_type: container.dataset.notesLazy,
        p_subject_id: container.dataset.notesId,
        p_limit: 50,
      });
    const body = container.querySelector('[data-notes-body]');
    if (result.error) {
      body.innerHTML = '<p class="admin-notes-empty">This record could not be loaded.</p>';
      return;
    }
    const notes = isSupport ? result.data?.notes || [] : result.data || [];
    const replies = isSupport ? ((await supabase.rpc('admin_support_replies', { p_request_id: container.dataset.notesId })).data || []) : [];
    // Attachments are private: a 10-minute signed link, only for support readers.
    let attachmentUrl = null;
    let attachmentName = '';
    if (isSupport && result.data?.has_attachment) {
      const file = await supabase.rpc('admin_support_attachment', { p_request_id: container.dataset.notesId });
      if (!file.error && file.data?.path) {
        const signed = await supabase.storage.from('support-attachments').createSignedUrl(file.data.path, 600, { download: file.data.file_name });
        attachmentUrl = signed.error ? null : signed.data?.signedUrl || null;
        attachmentName = file.data.file_name || '';
      }
    }
    const canReply = isSupport && permissions.includes('support.manage') && result.data?.status !== 'closed';
    body.innerHTML = `${isSupport ? `${supportContextMarkup(result.data, esc, attachmentUrl, attachmentName)}${supportRepliesMarkup(replies, esc)}${canReply ? supportReplyFormMarkup(container.dataset.notesId, esc) : ''}` : ''}<h3 class="admin-notes-heading">Internal notes</h3>${notesListMarkup(notes, esc)}${canWrite ? noteFormMarkup(container.dataset.notesLazy, container.dataset.notesId, esc) : ''}<p class="sr-only" role="status" data-notes-status></p>`;
    const form = body.querySelector('.admin-note-form');
    if (form) bindForm(form, container);
    body.querySelector('.admin-support-reply-form')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const message = String(data.get('message') || '').trim();
      if (message.length < 2) return onError('Write a reply before sending.');
      if (message.length > 4000) return onError('Keep the reply under 4,000 characters.');
      const status = String(data.get('status') || '') || null;
      void onHighRisk(async () => {
        const sent = await supabase.rpc('admin_reply_support_request', { p_request_id: container.dataset.notesId, p_message: message, p_status: status });
        if (sent.error) throw sent.error;
        onNotice('Reply sent. The member sees it in their notifications and by email.');
        await onReload();
      }, 'standard');
    });
  };
  document.querySelectorAll('.admin-note-form').forEach((form) => {
    if (!form.closest('[data-notes-lazy]')) bindForm(form, null);
  });
  document.querySelectorAll('[data-notes-lazy]').forEach((container) => container.addEventListener('toggle', () => {
    if (container.open && !container.dataset.loaded) {
      container.dataset.loaded = 'true';
      void loadInto(container);
    }
  }));
}

export function supportRepliesMarkup(replies = [], esc) {
  if (!replies.length) return '<p class="admin-notes-empty">No replies sent to the member yet.</p>';
  return `<h3 class="admin-notes-heading">Conversation with the member</h3><ol class="admin-notes-list admin-support-replies">${replies.map((reply) => `<li${reply.from_member ? ' class="from-member"' : ''}><p>${esc(reply.body)}</p><small>${esc(reply.from_member ? 'Member reply' : (reply.author_name || 'GoWorkora team'))} · <time datetime="${esc(reply.created_at)}">${esc(compactAdminValue(reply.created_at))}</time>${reply.status_after ? ` · status ${esc(String(reply.status_after).replace(/_/g, ' '))}` : ''}</small></li>`).join('')}</ol>`;
}

export function supportReplyFormMarkup(requestId, esc) {
  const id = `admin-support-reply-${esc(String(requestId).slice(0, 8))}`;
  return `<form class="admin-form admin-support-reply-form" data-support-reply="${esc(requestId)}">
      <label for="${id}">Reply to the member</label>
      <textarea id="${id}" name="message" required minlength="2" maxlength="4000" rows="3" placeholder="The member receives this in their notifications and by email."></textarea>
      <label>Then set the request to<select name="status"><option value="">Keep the current status</option><option value="waiting_for_user">Waiting for the member</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></select></label>
      <button type="submit">Send reply</button>
    </form>`;
}

export function lazyNotesMarkup(subjectType, subjectId, esc) {
  const summary = subjectType === 'support_request' ? 'Read the request and internal notes' : 'Internal notes';
  return `<details class="admin-inline-notes" data-notes-lazy="${esc(subjectType)}" data-notes-id="${esc(subjectId)}"><summary>${summary}</summary><div data-notes-body><p class="admin-notes-empty">Loading…</p></div></details>`;
}

function supportContextMarkup(request, esc, attachmentUrl = null, attachmentName = '') {
  if (!request) return '';
  const requester = request.requester || {};
  return `<div class="admin-support-context">
      <p class="admin-support-from">From ${requester.id ? link(adminCanonicalPath('users', requester.id), esc(requester.name || requester.email || 'member'), esc) : 'a member'}${requester.email ? ` · ${esc(requester.email)}` : ''}${requester.role ? ` · ${esc(words(requester.role))}` : ''}</p>
      <blockquote>${esc(request.description || '')}</blockquote>
      <small>${esc(words(request.category))}${request.related_type ? ` · about a ${esc(request.related_type)}${request.related_reference ? ` (${esc(request.related_reference)})` : ''}` : ''} · ${request.assigned_to ? `assigned to ${esc(request.assigned_to)}` : 'unassigned'}</small>
      ${request.has_attachment ? (attachmentUrl ? `<p><a class="admin-quick-link" href="${esc(attachmentUrl)}" target="_blank" rel="noopener noreferrer" data-support-attachment-link>Download ${esc(attachmentName || 'the attachment')}</a> <small>(link valid for 10 minutes)</small></p>` : '<p class="admin-notes-empty">The attachment could not be opened. Check that your role can read support requests.</p>') : ''}
    </div>`;
}

// ---------------------------------------------------------------------------
// User 360
// ---------------------------------------------------------------------------

function panel(kicker, title, body, esc, count = null, extraClass = '') {
  return `<article class="admin-panel ${extraClass}"><div class="admin-panel-heading"><div><span>${esc(kicker)}</span><h2>${esc(title)}</h2></div>${count === null ? '' : `<strong>${esc(String(count))}</strong>`}</div>${body}</article>`;
}

function recordList(rows, renderRow) {
  return `<ul class="admin-360-list">${rows.map((row) => `<li>${renderRow(row)}</li>`).join('')}</ul>`;
}

export function renderUser360(detail, permissions, esc, { restrictionsPanel = '', creditPanel = '', activityPanel = '' } = {}) {
  if (!detail?.profile) return empty('User unavailable', 'This account does not exist or is outside your permission scope.', esc);
  const profile = detail.profile;
  const can = detail.capabilities || {};
  const counts = detail.counts || {};
  const isMember = ['client', 'freelancer'].includes(profile.role);
  const name = profile.name || profile.display_name || 'Unnamed account';
  const back = adminCanonicalPath('users');
  const chips = [
    `<span class="admin-status neutral">${esc(words(profile.role))}</span>`,
    `<span class="admin-status ${tone(profile.account_status)}">Account: ${esc(words(profile.account_status))}</span>`,
    isMember ? `<span class="admin-status ${profile.review_status === 'approved' ? 'positive' : profile.review_status === 'rejected' ? 'negative' : profile.review_status === 'draft' ? 'neutral' : 'warning'}" title="Profile approval">Profile: ${esc(REVIEW_LABELS[profile.review_status] || words(profile.review_status))}</span>` : '',
    detail.admin_role ? `<span class="admin-status neutral">${esc(adminRoleLabel(detail.admin_role))}</span>` : '',
    profile.is_demo ? '<span class="admin-status neutral">Demo account</span>' : '',
  ].join('');
  const company = detail.company;
  const facts = [
    ['Company', company ? (company.independent ? 'Hiring as an individual' : [company.name, company.verification_status ? words(company.verification_status) : ''].filter(Boolean).join(' · ')) : profile.organization],
    ['Headline', detail.headline],
    ['Location', [profile.city, profile.country_code].filter(Boolean).join(', ')],
    ['Joined', compactAdminValue(profile.created_at)],
    ['Last seen', profile.last_seen_at ? compactAdminValue(profile.last_seen_at) : 'Never'],
    ['Email verified', profile.email_verified_at ? 'Yes' : 'No'],
    ['Profile submitted', profile.review_submitted_at ? `${compactAdminValue(profile.review_submitted_at)}${profile.review_status === 'pending' ? ` (waiting ${waitingLabel(profile.review_submitted_at)})` : ''}` : null],
    ['Suspended', profile.suspended_at ? `${compactAdminValue(profile.suspended_at)} — ${profile.suspension_reason || 'no reason recorded'}` : null],
  ].filter(([, value]) => value !== null && value !== undefined && value !== '');

  const quickLinks = [
    can.review && isMember && profile.review_status !== 'draft' ? link(adminCanonicalPath('approvals', profile.id), profile.review_status === 'pending' ? 'Review profile now' : 'Open profile review', esc, 'admin-quick-link primary') : '',
    can.view_as && isMember ? link(adminCanonicalPath('view-as', null, { role: profile.role, q: profile.email }), 'View as this user', esc, 'admin-quick-link') : '',
    can.audit ? link(adminCanonicalPath('audit', null, { user: profile.id }), 'Full activity history', esc, 'admin-quick-link') : '',
  ].filter(Boolean).join('');

  const accessForm = can.restrict && isMember ? (['suspended', 'deactivated'].includes(profile.account_status)
    ? `<details class="admin-action-box"><summary>${profile.account_status === 'deactivated' ? 'Reactivate account' : 'Reinstate account'}</summary><form class="admin-form" id="admin-360-access" data-access-status="active"><p>The member can use GoWorkora again and is told in the app and by email. The internal reason is not shared with them.</p><label>Reason (recorded in the audit history)<textarea name="reason" required minlength="10" maxlength="1000" placeholder="For example: identity confirmed with the member by email."></textarea></label><label>Message to the member (optional)<textarea name="member_message" maxlength="1000" rows="3" placeholder="Added to the notice the member receives. Leave empty to send only the standard notice."></textarea></label><button type="submit">Reinstate account</button></form></details>`
    : `<details class="admin-action-box"><summary>Suspend account</summary><form class="admin-form" id="admin-360-access" data-access-status="suspended"><p>The member keeps their data but cannot post, apply, message or pay until an administrator reinstates them. They are told in the app and by email, in neutral words; the internal reason is not shared.</p><label>Reason (recorded in the audit history)<textarea name="reason" required minlength="10" maxlength="1000" placeholder="For example: repeated off-platform payment requests reported by two clients."></textarea></label><label>Message to the member (optional)<textarea name="member_message" maxlength="1000" rows="3" placeholder="Added to the notice the member receives. Leave empty to send only the standard notice."></textarea></label><button type="submit" class="admin-danger-button">Suspend account</button></form></details>`) : '';
  const noticeForm = can.notify && isMember ? `<details class="admin-action-box"><summary>Send a notice</summary><form class="admin-form" id="admin-360-notice"><p>Appears in the member's notifications and is emailed to them, signed "GoWorkora".</p><label>Title<input name="title" required minlength="3" maxlength="120" placeholder="About your recent task post"></label><label>Message<textarea name="body" required minlength="10" maxlength="2000" rows="4"></textarea></label><label>Internal reason (not shown to the member)<input name="reason" required minlength="10" maxlength="500" placeholder="Why this notice is being sent"></label><button type="submit">Send notice</button></form></details>` : '';
  const sparksForm = can.credits && profile.role === 'freelancer' ? `<details class="admin-action-box"><summary>Add Sparks</summary><form class="admin-form" id="admin-360-sparks"><p>Sparks are added through the credit ledger. Large amounts wait for a second administrator. To take Sparks back, reverse an entry on the Credits page.</p><label>Sparks to add<input name="amount" type="number" min="1" max="1000" step="1" required inputmode="numeric"></label><label>Reason code<select name="reason_code"><option value="service_adjustment">Service adjustment</option><option value="goodwill">Goodwill</option><option value="beta_reward">Beta reward</option><option value="refund_application">Refund for an application</option></select></label><label>Reason (recorded in the audit history)<textarea name="reason" required minlength="10" maxlength="1000"></textarea></label><button type="submit">Add Sparks</button></form></details>` : '';

  const header = `<article class="admin-panel admin-360-header">
      ${link(back, '← User directory', esc, 'admin-back-link')}
      <div class="admin-360-identity">
        <span class="admin-avatar large" aria-hidden="true">${esc(initials(name))}</span>
        <div><h2>${esc(name)}</h2><p>${esc(profile.email || 'Email protected')}</p><div class="admin-360-chips">${chips}</div></div>
      </div>
      <dl class="admin-360-facts">${facts.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
      ${quickLinks ? `<nav class="admin-360-links" aria-label="Quick links">${quickLinks}</nav>` : ''}
      ${accessForm || noticeForm || sparksForm ? `<div class="admin-360-actions">${accessForm}${noticeForm}${sparksForm}</div>` : ''}
    </article>`;

  const metrics = [
    ['Contracts', counts.contracts], ['Active', counts.active_contracts],
    profile.role === 'client' ? ['Tasks posted', counts.jobs] : ['Proposals', counts.proposals],
    ['Open support', counts.open_support], ['Open disputes', counts.open_disputes], ['Open reports', counts.open_reports],
    ...(detail.gosparks ? [['Sparks', detail.gosparks.balance]] : []),
  ];
  const metricStrip = `<section class="admin-mini-metrics admin-360-metrics" aria-label="Account at a glance">${metrics.map(([label, value]) => `<div><strong>${esc(String(value ?? 0))}</strong><span>${esc(label)}</span></div>`).join('')}</section>`;

  const contracts = detail.contracts || [];
  const contractsPanel = panel('Work', 'Recent contracts', contracts.length ? recordList(contracts, (row) => `${link(adminCanonicalPath('contracts', null, { q: row.id }), `<strong>${esc(row.title)}</strong>`, esc)}<small>As ${esc(row.side)} with ${row.counterpart_id ? link(adminCanonicalPath('users', row.counterpart_id), esc(row.counterpart_name || 'account'), esc) : 'another account'} · ${esc(words(row.contract_type))}</small><span class="admin-status ${tone(row.status)}">${esc(words(row.status))}</span>`) : '<p class="admin-notes-empty">No contracts yet.</p>', esc, counts.contracts ?? 0);
  const jobs = detail.jobs || [];
  const proposals = detail.proposals || [];
  const marketplacePanel = profile.role === 'client'
    ? panel('Hiring', 'Recent tasks', jobs.length ? recordList(jobs, (row) => `${link(adminCanonicalPath('jobs', null, { q: row.id }), `<strong>${esc(row.title)}</strong>`, esc)}<small>Posted ${esc(compactAdminValue(row.created_at))}${row.moderation_status === 'hidden' ? ' · hidden by moderation' : ''}</small><span class="admin-status ${tone(row.status)}">${esc(words(row.status))}</span>`) : '<p class="admin-notes-empty">No tasks posted.</p>', esc, counts.jobs ?? 0)
    : profile.role === 'freelancer'
      ? panel('Applying', 'Recent proposals', proposals.length ? recordList(proposals, (row) => `${link(adminCanonicalPath('proposals', null, { q: row.job_id }), `<strong>${esc(row.job_title)}</strong>`, esc)}<small>${row.submitted_at ? `Sent ${esc(compactAdminValue(row.submitted_at))}` : 'Draft'}</small><span class="admin-status ${tone(row.status)}">${esc(words(row.status))}</span>`) : '<p class="admin-notes-empty">No proposals yet.</p>', esc, counts.proposals ?? 0)
      : '';
  const payments = detail.payments;
  const paymentsPanel = payments === null || payments === undefined ? '' : panel('Money', 'Recent payments', payments.length ? recordList(payments, (row) => `${link(adminCanonicalPath('payments', null, { q: row.id }), `<strong>${esc(money(row.amount_minor, row.currency))}</strong>`, esc)}<small>${esc(words(row.transaction_type))} · ${esc(row.direction)} · ${esc(compactAdminValue(row.created_at))}</small><span class="admin-status ${tone(row.status)}">${esc(words(row.status))}</span>`) : '<p class="admin-notes-empty">No payments.</p>', esc);
  const support = detail.support;
  const supportPanel = support === null || support === undefined ? '' : panel('Help', 'Support requests', support.length ? recordList(support, (row) => `${link(adminCanonicalPath('support', null, { q: row.id }), `<strong>${esc(row.subject)}</strong>`, esc)}<small>${esc(row.reference_code)} · ${esc(words(row.priority))} priority · ${esc(compactAdminValue(row.created_at))}</small><span class="admin-status ${tone(row.status)}">${esc(words(row.status))}</span>`) : '<p class="admin-notes-empty">No support requests.</p>', esc, counts.open_support ?? 0);
  const disputes = detail.disputes;
  const reports = detail.reports;
  const trustPanel = disputes === null || disputes === undefined ? '' : panel('Trust & safety', 'Disputes and reports', `${disputes.length ? recordList(disputes, (row) => `${link(adminCanonicalPath('disputes', row.id), `<strong>Dispute: ${esc(row.contract_title || 'contract')}</strong>`, esc)}<small>${esc(words(row.category))} · ${esc(compactAdminValue(row.created_at))}</small><span class="admin-status ${tone(row.status)}">${esc(words(row.status))}</span>`) : '<p class="admin-notes-empty">No disputes.</p>'}${reports?.length ? recordList(reports, (row) => `${link(adminCanonicalPath('reports', null, { q: row.id }), `<strong>Report: ${esc(words(row.category))}</strong>`, esc)}<small>Filed ${esc(compactAdminValue(row.created_at))}</small><span class="admin-status ${tone(row.status)}">${esc(words(row.status))}</span>`) : '<p class="admin-notes-empty">No safety reports about this account.</p>'}`, esc);

  const notes = detail.notes || [];
  const notesPanel = panel('Only administrators see these', 'Internal notes', `${notesListMarkup(notes, esc)}${can.notes ? noteFormMarkup('user', profile.id, esc) : ''}`, esc, notes.length, 'admin-notes');

  const audit = detail.audit;
  const auditBody = detail.audit_locked
    ? `<p>The audit trail needs a recent authenticator code.</p><button type="button" id="admin-360-unlock-audit">Confirm code and show history</button>`
    : audit === null || audit === undefined
      ? '<p class="admin-notes-empty">Your role cannot see the audit history.</p>'
      : audit.length ? `<ol class="admin-mini-timeline">${audit.map((row) => `<li><strong>${esc(row.actor_name || 'Administrator')}</strong> ${esc(activityPhrase(row.action_type))}${/ (of|to|from|for|on|about)$|^restricted$/.test(activityPhrase(row.action_type)) ? ' this account' : ''}<small>${esc(compactAdminValue(row.created_at))} · “${esc(row.reason)}”</small></li>`).join('')}</ol>${can.audit ? link(adminCanonicalPath('audit', null, { user: profile.id }), 'Open full activity →', esc) : ''}` : '<p class="admin-notes-empty">No administrator actions on this account yet.</p>';
  const auditPanel = panel('Audit trail', 'What administrators did', auditBody, esc);

  const reviewEvents = detail.review_events || [];
  const reviewPanel = isMember ? panel('Approval', 'Review history', reviewEvents.length ? `<ol class="admin-mini-timeline">${reviewEvents.map((event) => `<li><strong>${esc(words(event.event_type))}</strong>${event.to_status ? ` → ${esc(REVIEW_LABELS[event.to_status] || words(event.to_status))}` : ''}<small>${esc(compactAdminValue(event.created_at))} · ${esc(event.actor)}</small></li>`).join('')}</ol>` : '<p class="admin-notes-empty">No submissions yet.</p>', esc) : '';

  return `<section class="admin-360" data-user-id="${esc(profile.id)}">
    ${header}
    ${metricStrip}
    <div class="admin-360-grid">
      <div class="admin-360-column">${contractsPanel}${marketplacePanel}${paymentsPanel}${supportPanel}${trustPanel}</div>
      <div class="admin-360-column">${notesPanel}${auditPanel}${reviewPanel}${restrictionsPanel}${creditPanel}${activityPanel}</div>
    </div>
  </section>`;
}

export function bindUser360({ route, view, supabase, onReload, onHighRisk, onNotice, onError }) {
  const userId = view.payload?.profile?.id || route.id;
  document.querySelector('#admin-360-unlock-audit')?.addEventListener('click', () => {
    void onHighRisk(async () => { await onReload(); }, 'standard');
  });
  document.querySelector('#admin-360-access')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const status = form.dataset.accessStatus;
    const data = new FormData(form);
    const reason = String(data.get('reason') || '').trim();
    const memberMessage = String(data.get('member_message') || '').trim();
    if (reason.length < 10) return onError('Enter a reason of at least 10 characters.');
    if (memberMessage.length > 1000) return onError('Keep the message to the member under 1,000 characters.');
    void onHighRisk(async () => {
      const result = await supabase.rpc('admin_set_account_access', { p_user_id: userId, p_status: status, p_reason: reason, p_member_message: memberMessage || null });
      if (result.error) throw result.error;
      onNotice(status === 'suspended' ? 'Account suspended. The member was notified in the app and by email.' : 'Account reinstated. The member was notified in the app and by email.');
      await onReload();
    });
  });
  document.querySelector('#admin-360-notice')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const notice = { title: String(form.get('title') || '').trim(), body: String(form.get('body') || '').trim(), reason: String(form.get('reason') || '').trim() };
    const problem = validateAdminNotice(notice);
    if (problem) return onError(problem);
    void onHighRisk(async () => {
      const result = await supabase.rpc('admin_notify_user', { p_user_id: userId, p_title: notice.title, p_body: notice.body, p_reason: notice.reason });
      if (result.error) throw result.error;
      onNotice('Notice sent. The member sees it in their notifications and by email.');
      await onReload();
    });
  });
  document.querySelector('#admin-360-sparks')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amount = Number(form.get('amount'));
    const reason = String(form.get('reason') || '').trim();
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000) return onError('Enter a whole number of Sparks between 1 and 1,000.');
    if (reason.length < 10) return onError('Enter a reason of at least 10 characters.');
    void onHighRisk(async () => {
      const result = await supabase.rpc('admin_issue_credit', {
        p_user_id: userId,
        p_credit_type: 'application',
        p_amount: amount,
        p_currency: null,
        p_reason_code: String(form.get('reason_code') || 'service_adjustment'),
        p_reason: reason,
        p_idempotency_key: `admin-360-sparks:${crypto.randomUUID()}`,
        p_expires_at: null,
        p_internal_note: 'Added from the User 360 page.',
      });
      if (result.error) throw result.error;
      onNotice(result.data?.approval_required
        ? 'Sparks request created. A second administrator must approve it on the Credits page.'
        : `${goSparksLabel(amount)} added. The balance below is up to date.`);
      await onReload();
    });
  });
}

// ---------------------------------------------------------------------------
// Activity timeline
// ---------------------------------------------------------------------------

export function activityRouteParams(route) {
  const params = route.params || {};
  const area = Object.hasOwn(ACTIVITY_AREAS, params.area) ? params.area : null;
  const user = UUID.test(params.user || '') ? params.user : null;
  return { area, user };
}

function changeValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function renderActivityFeed(payload, route, esc, now = new Date()) {
  const { area, user } = activityRouteParams(route);
  const rows = payload?.rows || [];
  const total = Number(payload?.total || 0);
  const areas = (payload?.areas || []).filter((entry) => entry.area);
  const filters = `<form class="admin-filterbar admin-activity-filters" id="admin-activity-filter" role="search">
      <label><span>Search activity</span><input name="q" value="${esc(route.query)}" maxlength="120" placeholder="Name, email, reason or reference"></label>
      <label><span>Area</span><select name="area"><option value="">All areas</option>${areas.map((entry) => `<option value="${esc(entry.area)}" ${entry.area === area ? 'selected' : ''}>${esc(ACTIVITY_AREAS[entry.area] || words(entry.area))} (${esc(String(entry.count))})</option>`).join('')}</select></label>
      ${user ? `<input type="hidden" name="user" value="${esc(user)}">` : ''}
      <button type="submit">Apply</button>
      ${link(adminCanonicalPath('audit'), 'Clear', esc)}
    </form>
    ${user ? `<p class="admin-activity-scope">Showing actions by or about one account. ${link(adminCanonicalPath('users', user), 'Open the account →', esc)}</p>` : ''}`;
  if (!rows.length) {
    return `${filters}${empty('No matching activity', 'Administrator actions appear here as soon as they happen.', esc)}${rawLink(esc)}`;
  }
  const groups = groupActivityByDay(rows, now);
  const timeline = groups.map((group) => `<section class="admin-activity-day" aria-label="${esc(group.label)}">
      <h2>${esc(group.label)}</h2>
      <ol class="admin-activity-list">${group.rows.map((row) => {
        const phrase = activityPhrase(row.action_type);
        const target = row.target_user_id
          ? link(adminCanonicalPath('users', row.target_user_id), esc(row.target_name || row.target_email || 'an account'), esc)
          : '';
        const changes = activityChanges(row.before_values, row.after_values);
        const time = new Date(row.created_at);
        return `<li class="admin-activity-entry">
          <time datetime="${esc(row.created_at)}">${esc(Number.isNaN(time.valueOf()) ? '' : time.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' }))}</time>
          <div>
            <p>${row.actor_user_id ? link(adminCanonicalPath('users', row.actor_user_id), `<strong>${esc(row.actor_name || 'Administrator')}</strong>`, esc) : '<strong>System</strong>'} ${esc(phrase)}${target ? ` ${target}` : ''}</p>
            <blockquote>${esc(row.reason)}</blockquote>
            <small><span class="admin-resource-tag">${esc(activityArea(row.action_type))}</span> ${esc(waitingLabel(row.created_at, now))} ago</small>
            ${changes.length || row.correlation_id ? `<details class="admin-activity-details"><summary>Details</summary>${changes.length ? `<dl>${changes.map((change) => `<div><dt>${esc(words(change.key))}</dt><dd><del>${esc(changeValue(change.before))}</del> → <ins>${esc(changeValue(change.after))}</ins></dd></div>`).join('')}</dl>` : ''}<p>Action <code>${esc(row.action_type)}</code> · reference <code>${esc(String(row.correlation_id || '').slice(0, 8))}</code>${row.target_record_id ? ` · record <code>${esc(String(row.target_record_id).slice(0, 8))}</code>` : ''}</p></details>` : ''}
          </div>
        </li>`;
      }).join('')}</ol>
    </section>`).join('');
  const page = route.page;
  const maxPage = Math.max(1, Math.ceil(total / ACTIVITY_PAGE_SIZE));
  const pages = total > ACTIVITY_PAGE_SIZE || page > 1
    ? `<nav class="admin-pagination" aria-label="Activity pages"><button type="button" data-activity-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>← Newer</button><span>Page ${esc(String(page))} of ${esc(String(maxPage))}</span><button type="button" data-activity-page="${page + 1}" ${page >= maxPage ? 'disabled' : ''}>Older →</button></nav>`
    : '';
  return `${filters}<p class="admin-activity-total">${esc(String(total))} ${total === 1 ? 'action' : 'actions'}</p>${timeline}${pages}${rawLink(esc)}`;
}

function rawLink(esc) {
  return `<p class="admin-activity-raw">${link(adminCanonicalPath('audit', null, { view: 'raw' }), 'Show raw audit records (including system events) →', esc)}</p>`;
}

export function bindActivityFeed({ route, onNavigate }) {
  const { area, user } = activityRouteParams(route);
  document.querySelector('#admin-activity-filter')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onNavigate(adminCanonicalPath('audit', null, { q: form.get('q'), area: form.get('area'), user: form.get('user') }));
  });
  document.querySelectorAll('[data-activity-page]').forEach((button) => button.addEventListener('click', () => {
    onNavigate(adminCanonicalPath('audit', null, { q: route.query, area, user, page: button.dataset.activityPage }));
  }));
}
