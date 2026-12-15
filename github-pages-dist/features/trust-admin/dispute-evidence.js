// Evidence timeline for a dispute: what was agreed and by whom, every
// submitted version, delivery check results, revision and change requests,
// case events and relevant message excerpts, in one ordered list. Members
// get it from dispute_evidence_timeline(); administrators from
// admin_dispute_evidence(), which may add scope checks and the internal AI
// summary (never shown to members).

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const money = (minor, currency = 'USD') => `${currency} ${(Number(minor || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const when = (value) => (value ? new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const day = (value) => (value ? new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'No due date');

export const EVIDENCE_KINDS = Object.freeze({
  agreement: 'Agreement', submission: 'Submission', delivery_check: 'Delivery check', revision: 'Revision request',
  acceptance: 'Acceptance', change_request: 'Change request', message: 'Message', dispute: 'Case', contract: 'Contract',
});
export const EVIDENCE_FILTERS = Object.freeze([['all', 'Everything'], ['agreement', 'Agreed terms'], ['work', 'Work and checks'], ['change_request', 'Changes'], ['message', 'Messages']]);
const FILTER_KINDS = { work: ['submission', 'delivery_check', 'revision', 'acceptance'] };

/** Timeline items for a filter key. */
export function filterEvidence(items, filter = 'all') {
  if (!filter || filter === 'all') return items || [];
  const kinds = FILTER_KINDS[filter] || [filter];
  return (items || []).filter((item) => kinds.includes(item.kind));
}

const actorLabel = (actor, evidence) => actor === 'client' ? `Client · ${evidence?.contract?.client_name || ''}`.replace(/ · $/, '') : actor === 'freelancer' ? `Freelancer · ${evidence?.contract?.freelancer_name || ''}`.replace(/ · $/, '') : 'GoWorkora';

function milestonesMarkup(evidence) {
  const milestones = evidence.milestones || [];
  if (!milestones.length) return '<p class="ev-muted">No milestones were agreed on this contract.</p>';
  return `<div class="ev-milestones">${milestones.map((item) => {
    const criteria = (item.acceptance_criteria || []);
    const agreed = [item.agreed_by?.criteria_client, item.agreed_by?.criteria_freelancer, item.agreed_by?.client, item.agreed_by?.freelancer].filter(Boolean);
    return `<article class="ev-milestone${item.in_dispute ? ' in-dispute' : ''}"><header><div>${item.in_dispute ? '<span class="ev-flag">In dispute</span>' : ''}<h4>${esc(item.title)}</h4></div><strong>${esc(money(item.amount_minor, item.currency))}</strong></header><dl><div><dt>Due</dt><dd>${esc(day(item.due_at))}</dd></div><div><dt>Status</dt><dd>${esc(String(item.status || '').replaceAll('_', ' '))}</dd></div><div><dt>Versions</dt><dd>${esc(String(item.versions ?? 0))}</dd></div></dl>${criteria.length ? `<div class="ev-criteria"><span>Done means (agreed)</span><ul>${criteria.map((line) => `<li>${esc(line)}</li>`).join('')}</ul></div>` : '<p class="ev-muted">No done-means checklist was agreed for this milestone.</p>'}<p class="ev-agreed"><strong>Who agreed:</strong> ${agreed.length ? esc(agreed.join(' · ')) : 'Not funded or started yet'}${item.agreed_by?.source === 'change_request' ? ' · added from an accepted change request' : ''}</p></article>`;
  }).join('')}</div>`;
}

/** The whole evidence panel. options: { filter, audience: 'member' | 'admin' } */
export function evidenceTimelineMarkup(evidence, { filter = 'all', audience = 'member' } = {}) {
  if (!evidence) return '';
  const items = filterEvidence(evidence.timeline || [], filter);
  const rows = items.map((item) => `<li class="ev-item ev-${esc(item.kind)}${item.flagged_new_work ? ' flagged' : ''}"><span class="ev-dot" aria-hidden="true"></span><div><header><span class="ev-kind">${esc(EVIDENCE_KINDS[item.kind] || item.kind)}</span><time>${esc(when(item.at))}</time></header><strong>${esc(item.title)}</strong>${item.detail ? `<p>${esc(item.detail)}</p>` : ''}<small>${esc(actorLabel(item.actor, evidence))}${item.kind === 'delivery_check' ? ` · ${item.source === 'ai' ? 'Ora' : 'Automatic check'}` : ''}${item.flagged_new_work && audience === 'admin' ? ' · flagged as possible new work' : ''}</small></div></li>`).join('');
  const filters = `<div class="ev-filters" role="group" aria-label="Filter evidence">${EVIDENCE_FILTERS.map(([key, label]) => `<button type="button" data-ev-filter="${key}" aria-pressed="${key === filter}">${esc(label)}</button>`).join('')}</div>`;
  const note = audience === 'member'
    ? 'Built from the contract record: the terms, every submission and check, and messages about delivery, dates or money. Both sides and GoWorkora see the same timeline.'
    : evidence.messages_included ? 'Built from the contract record, including message excerpts about scope, delivery, dates or money.' : 'Built from the contract record. Message excerpts need the “read contract communications” permission.';
  const checksNote = evidence.delivery_checks_available ? '' : '<p class="ev-muted">Delivery check results will appear here once delivery checks run on this contract.</p>';
  return `<section class="ev-panel" aria-labelledby="ev-heading"><header class="ev-head"><div><span>Evidence</span><h2 id="ev-heading">Evidence timeline</h2></div></header><p class="ev-muted">${esc(note)}</p><h3>Agreed terms</h3>${milestonesMarkup(evidence)}<h3>What happened</h3>${filters}${checksNote}${rows ? `<ol class="ev-timeline">${rows}</ol>` : '<p class="ev-muted">Nothing recorded for this filter.</p>'}</section>`;
}

/** Internal AI summary card for administrators with trust.manage. */
export function disputeSummaryMarkup(evidence) {
  if (!evidence?.can_summarise) return '';
  const latest = (evidence.summaries || [])[0];
  const list = (title, values) => (values || []).length ? `<h4>${esc(title)}</h4><ul>${values.map((value) => `<li>${esc(value)}</li>`).join('')}</ul>` : '';
  const body = latest
    ? `<p class="ev-summary-source"><span class="ai-source-chip">${latest.source === 'ai' ? 'Ora' : 'Automatic summary (rules)'}</span> ${esc(when(latest.created_at))}${latest.requested_by ? ` · requested by ${esc(latest.requested_by)}` : ''}</p><p>${esc(latest.summary?.overview)}</p>${list('What was agreed', latest.summary?.agreed)}${list('What was delivered', latest.summary?.delivered)}${list('Points of difference', latest.summary?.points_of_difference)}${list('Open questions', latest.summary?.open_questions)}`
    : '<p class="ev-muted">No summary yet. A summary reads the evidence timeline and lists what was agreed, what was delivered and where the two sides differ. It never decides the case.</p>';
  return `<section class="ev-panel ev-summary" aria-labelledby="ev-summary-heading"><header class="ev-head"><div><span>Internal · never shown to members</span><h2 id="ev-summary-heading">Case summary</h2></div><button type="button" class="ev-summary-button" id="ev-summarise">${latest ? 'Summarise again' : 'Summarise the evidence'}</button></header>${body}<p class="ev-muted">Each summary is recorded in the audit history and needs a recent authenticator code.</p></section>`;
}

/** Re-renders the timeline in place when a filter button is pressed. */
export function bindEvidenceFilters(container, evidence, audience) {
  if (!container) return;
  container.querySelectorAll('[data-ev-filter]').forEach((button) => button.addEventListener('click', () => {
    container.innerHTML = evidenceTimelineMarkup(evidence, { filter: button.dataset.evFilter, audience });
    bindEvidenceFilters(container, evidence, audience);
    container.querySelector(`[data-ev-filter="${button.dataset.evFilter}"]`)?.focus();
  }));
}
