// Admin views for the verified track record, change requests, scope checks
// and dispute evidence. Each read is a permission-checked database function:
//   admin_freelancer_track_record   users.read
//   admin_list_change_requests      marketplace.read
//   admin_list_scope_checks         communications.case_read
//   admin_dispute_evidence          trust.read (+ messages and scope checks with communications.case_read)
//   admin_contract_agreement        trust.read or marketplace.read (the signed written agreement, read-only)
// The case summary is written by the ai-dispute-summary function for
// administrators with trust.manage and recorded in the audit history.
import { trackRecordFacts, TRACK_RECORD_NEW_LABEL } from '../profile/track-record.js?v=fl-pages-20261129';
import { bindEvidenceFilters, disputeSummaryMarkup, evidenceTimelineMarkup } from '../trust-admin/dispute-evidence.js?v=fl-pages-20261129';
import { CHANGE_REQUEST_STATUS_LABELS, changeRequestMoney } from '../contracts/change-requests.js?v=fl-pages-20261129';
import { agreementDocumentMarkup, bindAgreementPrint } from '../contracts/agreements.js?v=fl-pages-20261129';

const data = (result) => (result?.error ? null : result?.data ?? null);
const when = (value) => (value ? new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');

export async function loadUserAiTrust(supabase, userId, role, permissions = []) {
  const [track, changes, scope] = await Promise.all([
    role === 'freelancer' && permissions.includes('users.read') ? supabase.rpc('admin_freelancer_track_record', { p_user_id: userId }) : Promise.resolve(null),
    permissions.includes('marketplace.read') ? supabase.rpc('admin_list_change_requests', { p_contract_id: null, p_user_id: userId, p_status: null, p_limit: 10, p_offset: 0 }) : Promise.resolve(null),
    permissions.includes('communications.case_read') ? supabase.rpc('admin_list_scope_checks', { p_contract_id: null, p_user_id: userId, p_limit: 10, p_offset: 0 }) : Promise.resolve(null),
  ]);
  return { trackRecord: data(track), changeRequests: data(changes), scopeChecks: data(scope) };
}

export function trackRecordPanelMarkup(record, esc) {
  if (!record) return '';
  const facts = trackRecordFacts(record);
  return `<article class="admin-panel" data-ai-panel="track-record"><div class="admin-panel-heading"><div><span>Computed from completed work</span><h2>Verified track record</h2></div><strong>${record.has_history ? 'Shown on profile' : 'New'}</strong></div>${facts.length ? `<div class="admin-mini-metrics">${facts.map((fact) => `<div><strong>${esc(fact.value)}</strong><span>${esc(fact.label)}</span></div>`).join('')}</div>` : `<p class="admin-notes-empty">${esc(TRACK_RECORD_NEW_LABEL)}</p>`}<p class="admin-notes-empty">Same numbers signed-in members see on the public profile. Freelancers cannot edit them.</p></article>`;
}

export function changeRequestsPanelMarkup(payload, esc, title = 'Change requests') {
  if (!payload) return '';
  const rows = payload.rows || [];
  return `<article class="admin-panel" data-ai-panel="change-requests"><div class="admin-panel-heading"><div><span>Scope changes</span><h2>${esc(title)}</h2></div><strong>${esc(String(payload.total || 0))}</strong></div>${rows.length ? `<div class="admin-record-stack">${rows.map((row) => `<article><div><strong>${esc(row.title)}</strong><small>${esc(row.contract_title || '')} · ${esc(row.freelancer_name || 'Freelancer')} → ${esc(row.client_name || 'Client')} · ${esc(changeRequestMoney(row.amount_minor, row.currency))}${row.prefill_source !== 'manual' ? ` · drafted by ${row.prefill_source === 'ai' ? 'Ora' : 'the automatic check'}` : ''}</small>${row.response_note ? `<p>${esc(row.response_note)}</p>` : ''}</div><span class="admin-status ${row.status === 'accepted' ? 'positive' : row.status === 'declined' ? 'negative' : row.status === 'proposed' ? 'warning' : 'neutral'}">${esc(CHANGE_REQUEST_STATUS_LABELS[row.status] || row.status)}</span><time>${esc(when(row.created_at))}</time></article>`).join('')}</div>` : '<p class="admin-notes-empty">No change requests.</p>'}</article>`;
}

export function scopeChecksPanelMarkup(payload, esc) {
  if (!payload) return '';
  const rows = payload.rows || [];
  return `<article class="admin-panel" data-ai-panel="scope-checks"><div class="admin-panel-heading"><div><span>Contract communications · restricted</span><h2>Scope checks</h2></div><strong>${esc(String(payload.new_work || 0))} of ${esc(String(payload.total || 0))} flagged</strong></div>${rows.length ? `<div class="admin-record-stack">${rows.map((row) => `<article><div><strong>${row.is_new_work ? 'May be new work' : 'Covered by the agreed scope'} · ${esc(String(row.confidence))}%</strong><small>${esc(row.contract_title || '')} · ${row.source === 'ai' ? 'Ora' : 'Automatic check'} · ${esc(row.status)}</small><p>“${esc(row.message_excerpt)}”</p><p>${esc((row.reasons || []).join(' · '))}</p></div><time>${esc(when(row.created_at))}</time></article>`).join('')}</div>` : '<p class="admin-notes-empty">No client messages have been checked.</p>'}</article>`;
}

export function userAiTrustPanels(detail, esc) {
  const info = detail?.aiTrust;
  if (!info) return '';
  return `${trackRecordPanelMarkup(info.trackRecord, esc)}${changeRequestsPanelMarkup(info.changeRequests, esc)}${scopeChecksPanelMarkup(info.scopeChecks, esc)}`;
}

export async function loadDisputeAiEvidence(supabase, disputeId) {
  const evidence = data(await supabase.rpc('admin_dispute_evidence', { p_dispute_id: disputeId }));
  // The written agreement the parties signed, if the offer had one.
  if (evidence?.contract?.id) evidence.agreement = data(await supabase.rpc('admin_contract_agreement', { p_contract_id: evidence.contract.id }));
  return evidence;
}

export function agreementPanelMarkup(agreement, esc) {
  if (agreement === undefined) return '';
  return `<article class="admin-panel" data-ai-panel="agreement">${agreement ? agreementDocumentMarkup(agreement, { printable: true, heading: agreement.template_name, id: 'admin-agreement' }) : `<div class="admin-panel-heading"><div><span>Agreement</span><h2>No written agreement</h2></div></div><p class="admin-notes-empty">${esc('The offer was accepted on the platform terms only.')}</p>`}</article>`;
}

export function disputeAiPanels(detail, esc) {
  const evidence = detail?.aiEvidence;
  if (!evidence) return '';
  const scope = evidence.scope_checks ? scopeChecksPanelMarkup({ rows: evidence.scope_checks, total: evidence.scope_checks.length, new_work: evidence.scope_checks.filter((row) => row.is_new_work).length }, esc) : '';
  const changes = (evidence.change_requests || []).length ? changeRequestsPanelMarkup({ rows: evidence.change_requests.map((row) => ({ ...row, contract_title: evidence.contract?.title, client_name: evidence.contract?.client_name, freelancer_name: evidence.contract?.freelancer_name, prefill_source: 'manual' })), total: evidence.change_requests.length }, esc, 'Change requests on this contract') : '';
  return `${disputeSummaryMarkup(evidence)}<div class="admin-panel ev-admin-wrap" id="admin-evidence-timeline">${evidenceTimelineMarkup(evidence, { audience: 'admin' })}</div>${agreementPanelMarkup(evidence.agreement, esc)}${changes}${scope}`;
}

/** Filters and the case summary button. */
export function bindAiTrust({ route, view, supabase, onReload, onHighRisk, onNotice, onError }) {
  if (route.section !== 'disputes' || !route.id) return;
  const evidence = view?.payload?.aiEvidence;
  const container = document.querySelector('#admin-evidence-timeline');
  if (container && evidence) bindEvidenceFilters(container, evidence, 'admin');
  bindAgreementPrint(document.querySelector('[data-ai-panel="agreement"]'));
  document.querySelector('#ev-summarise')?.addEventListener('click', (event) => {
    const button = event.currentTarget;
    void onHighRisk(async () => {
      button.disabled = true;
      button.textContent = 'Summarising…';
      const { data: result, error } = await supabase.functions.invoke('ai-dispute-summary', { body: { disputeId: route.id } });
      if (error || !result?.summary) {
        button.disabled = false;
        button.textContent = 'Summarise the evidence';
        let message = 'The summary could not be created. Try again.';
        try { message = (await error?.context?.json?.())?.error || message; } catch { /* keep the default */ }
        onError?.(message);
        return;
      }
      onNotice?.(result.source === 'ai' ? 'Case summary written by Ora and recorded in the audit history.' : 'Automatic case summary created from the evidence and recorded in the audit history.');
      await onReload();
    });
  });
}
