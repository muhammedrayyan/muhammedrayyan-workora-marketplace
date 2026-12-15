// Admin coverage for the newer marketplace features: job display options,
// proposal match scores and writing signals, offers, timesheet rules and
// tracker snapshots, verified certifications, reviews and Sparks packs.
// Every change goes through an audited admin_* function and asks for its
// reason in the shared reason dialog.

import { adminCanonicalPath, compactAdminValue, goSparksLabel } from './workflow.js?v=fl-pages-20261129';
import { requestActionReason } from './reason-dialog.js';

export const EXTRAS_SECTIONS = new Set(['jobs', 'proposals', 'contracts', 'work-diaries']);

export const CAPTURE_MODE_LABELS = {
  off: 'Off (no screenshots)',
  active_screen: 'Active screen',
  all_displays: 'All displays',
  all_displays_webcam: 'All displays + webcam photo',
};

export const SIGNAL_LABELS = { tailored: 'Written for this task', mixed: 'Partly tailored', templated: 'Looks templated' };

const CERT_PROVIDERS = { credly: 'Credly', microsoft_learn: 'Microsoft Learn', coursera: 'Coursera', accredible: 'Accredible', other: 'Other link' };

function rpcData(result) {
  if (result.error) throw result.error;
  return result.data;
}

function money(minor, currency = 'USD') {
  const amount = Number(minor);
  if (minor === null || minor === undefined || !Number.isFinite(amount)) return '';
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: String(currency || 'USD').toUpperCase() }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency || ''}`.trim();
  }
}

export function durationLabel(minutes) {
  const value = Math.max(0, Math.round(Number(minutes) || 0));
  return `${Math.floor(value / 60)}h ${value % 60}m`;
}

// "$1,500.00 – $2,600.00" or "$40.00 – $60.00/hr"; empty when nothing is set.
export function jobBudgetLabel(extra = {}) {
  const hourly = extra.engagement_type === 'hourly';
  const low = hourly ? extra.hourly_min_minor : extra.budget_min_minor;
  const high = hourly ? extra.hourly_max_minor : extra.budget_max_minor;
  const parts = [money(low, extra.currency), money(high, extra.currency)].filter(Boolean);
  const range = parts.length === 2 && parts[0] !== parts[1] ? `${parts[0]} – ${parts[1]}` : parts[0] || '';
  return range ? `${range}${hourly ? '/hr' : ''}` : '';
}

// The client sees "your budget"; administrators read it about the job.
export function adminRankingReason(text) {
  return String(text || '')
    .replace(/skills you asked for/g, 'skills the task asks for')
    .replace(/your budget/g, 'the budget')
    .replace(/than you asked for/g, 'than the task asks for')
    .replace(/your (?:job|task) post/g, 'the task post');
}

export async function loadMarketplaceExtras(supabase, section, rows = []) {
  if (!EXTRAS_SECTIONS.has(section)) return null;
  const ids = rows.map((row) => row?.id).filter((id) => typeof id === 'string').slice(0, 100);
  if (!ids.length) return {};
  const result = await supabase.rpc('admin_marketplace_extras', { p_resource: section, p_ids: ids });
  return result.error ? null : result.data || {};
}

function chip(text, tone, esc) {
  return `<span class="admin-status ${tone}">${esc(text)}</span>`;
}

function link(href, label, esc) {
  return `<a href="${esc(href)}" data-admin-route="${esc(href)}">${label}</a>`;
}

// Extra lines under a marketplace row (jobs, proposals, contracts, timesheets).
export function coverageRowMarkup(section, row = {}, extra, permissions = [], esc) {
  if (!extra) return '';
  const canModerate = permissions.includes('marketplace.moderate');
  if (section === 'jobs') {
    const budget = jobBudgetLabel(extra);
    const hidden = [!extra.show_engagement ? 'engagement type' : '', !extra.show_budget ? 'budget' : ''].filter(Boolean);
    const proposalsHref = adminCanonicalPath('proposals', null, { q: row.id });
    return `<div class="admin-coverage-row">
      <dl class="admin-coverage-facts">
        <div><dt>Engagement</dt><dd>${esc(extra.engagement_type === 'hourly' ? 'Hourly' : 'Fixed price')}${extra.experience_level ? ` · ${esc(String(extra.experience_level))}` : ''}</dd></div>
        <div><dt>Budget</dt><dd>${esc(budget || 'Not set')}</dd></div>
        <div><dt>Task post shows</dt><dd>${hidden.length ? `${chip(`Hides ${hidden.join(' and ')}`, 'warning', esc)}` : chip('Engagement and budget', 'neutral', esc)}</dd></div>
        <div><dt>Responses</dt><dd>${esc(String(extra.proposals || 0))} proposals · ${esc(String(extra.invitations || 0))} invitations · ${esc(String(extra.offers || 0))} offers</dd></div>
      </dl>
      ${Number(extra.proposals) > 0 ? link(proposalsHref, `Proposals ranked by match score${Number(extra.signals) ? ` (${esc(String(extra.signals))} writing signals)` : ''} →`, esc) : ''}
    </div>`;
  }
  if (section === 'proposals') {
    const score = extra.score !== undefined && extra.score !== null
      ? `<div><dt>Match score</dt><dd><strong>${esc(String(extra.score))}</strong>/100${extra.rank ? ` · #${esc(String(extra.rank))} of ${esc(String(extra.ranked))}` : ''}</dd></div>` : '';
    const signal = extra.signal
      ? `<div><dt>Writing signal</dt><dd>${chip(SIGNAL_LABELS[extra.signal] || extra.signal, extra.signal === 'tailored' ? 'positive' : extra.signal === 'templated' ? 'negative' : 'warning', esc)} <small>${esc(String(extra.tailoring_score ?? '—'))}/100 · ${esc(extra.signal_source === 'ai' ? 'AI check' : 'Rule-based check')}</small></dd></div>` : '';
    const offer = extra.offer
      ? `<div><dt>Latest offer</dt><dd>${chip(String(extra.offer.status).replace(/_/g, ' '), extra.offer.status === 'accepted' ? 'positive' : extra.offer.status === 'pending' ? 'warning' : 'neutral', esc)} ${esc(extra.offer.offered_rate_minor ? `${money(extra.offer.offered_rate_minor, extra.offer.currency)}/hr` : money(extra.offer.offered_budget_minor, extra.offer.currency))}${Number(extra.offers) > 1 ? ` <small>(${esc(String(extra.offers))} offers)</small>` : ''}</dd></div>` : '';
    const reasons = [...(extra.reasons || []).map(adminRankingReason), ...(extra.signal_reasons || []).map(adminRankingReason)];
    if (!score && !signal && !offer) return '';
    return `<div class="admin-coverage-row">
      <dl class="admin-coverage-facts">${score}${signal}${offer}</dl>
      ${reasons.length ? `<ul class="admin-coverage-reasons">${reasons.slice(0, 8).map((reason) => `<li>${esc(reason)}</li>`).join('')}</ul>` : ''}
      <small class="admin-coverage-note">What the client sees when ranking proposals. A hint, never a verdict.</small>
    </div>`;
  }
  if (section === 'contracts') {
    const timesheet = extra.timesheet;
    if (!timesheet) return '';
    const entriesHref = adminCanonicalPath('work-diaries', null, { q: row.id });
    const modeOptions = Object.entries(CAPTURE_MODE_LABELS).map(([value, label]) => `<option value="${esc(value)}" ${timesheet.capture_mode === value ? 'selected' : ''}>${esc(label)}</option>`).join('');
    return `<div class="admin-coverage-row" data-timesheet-contract="${esc(row.id)}">
      <dl class="admin-coverage-facts">
        <div><dt>Timesheet</dt><dd>${chip(timesheet.edits_locked ? 'Manual time locked' : 'Manual time open', timesheet.edits_locked ? 'warning' : 'neutral', esc)}</dd></div>
        <div><dt>Tracker capture</dt><dd>${esc(CAPTURE_MODE_LABELS[timesheet.effective_capture_mode] || timesheet.effective_capture_mode)}${timesheet.capture_mode === 'all_displays_webcam' && !timesheet.webcam_consent ? ' <small>(client chose webcam; freelancer has not agreed)</small>' : ''}</dd></div>
        <div><dt>Webcam consent</dt><dd>${timesheet.webcam_consent ? `Given ${esc(compactAdminValue(timesheet.webcam_consent_at))}` : 'Not given'}</dd></div>
        <div><dt>Logged time</dt><dd>${esc(durationLabel(timesheet.minutes))} in ${esc(String(timesheet.entries || 0))} entries · ${esc(String(timesheet.tracked_entries || 0))} tracked · ${esc(String(timesheet.edited_entries || 0))} edited</dd></div>
        <div><dt>Snapshots</dt><dd>${esc(String(timesheet.snapshots || 0))}${timesheet.last_snapshot_at ? ` · last ${esc(compactAdminValue(timesheet.last_snapshot_at))}` : ''}</dd></div>
      </dl>
      <div class="admin-row-actions">
        ${link(entriesHref, 'Open timesheet entries →', esc)}
        ${canModerate ? `<button type="button" data-timesheet-lock="${timesheet.edits_locked ? 'false' : 'true'}" data-contract-id="${esc(row.id)}">${timesheet.edits_locked ? 'Unlock manual time' : 'Lock manual time'}</button>` : ''}
        ${canModerate && Number(timesheet.snapshots) > 0 ? `<button type="button" data-tracker-snapshots="${esc(row.id)}">View tracker snapshots</button>` : ''}
      </div>
      ${canModerate ? `<details class="admin-action-box"><summary>Change tracker capture</summary><form class="admin-form" data-capture-form="${esc(row.id)}"><p>Normally the client's choice. Webcam photos are only ever taken when the freelancer has also agreed.</p><label>Capture<select name="capture_mode">${modeOptions}</select></label><button type="submit">Save capture setting</button></form></details>` : ''}
      <div class="admin-snapshot-gallery" data-snapshot-gallery="${esc(row.id)}" hidden></div>
    </div>`;
  }
  if (section === 'work-diaries') {
    const edited = extra.edited_at
      ? `<div><dt>Edited</dt><dd>${chip('Edited', 'warning', esc)} ${esc(compactAdminValue(extra.edited_at))}${extra.original_minutes !== null && extra.original_minutes !== undefined ? ` · originally ${esc(durationLabel(extra.original_minutes))}, now ${esc(durationLabel(row.minutes))}` : ''}</dd></div>` : '';
    return `<div class="admin-coverage-row">
      <dl class="admin-coverage-facts">
        <div><dt>Source</dt><dd>${chip(extra.source === 'tracker' ? 'Desktop tracker' : 'Manual entry', extra.source === 'tracker' ? 'positive' : 'neutral', esc)}</dd></div>
        ${edited}
        <div><dt>Contract rules</dt><dd>${esc(extra.edits_locked ? 'Manual time locked' : 'Manual time open')} · ${esc(CAPTURE_MODE_LABELS[extra.capture_mode] || extra.capture_mode)}</dd></div>
        ${extra.memo ? `<div class="admin-coverage-wide"><dt>Memo</dt><dd>${esc(extra.memo)}</dd></div>` : ''}
      </dl>
      ${row.contract_id ? link(adminCanonicalPath('contracts', null, { q: row.contract_id, selected: row.contract_id }), 'Timesheet rules for this contract →', esc) : ''}
    </div>`;
  }
  return '';
}

// ---------------------------------------------------------------------------
// User 360 and profile review: certifications and reviews.
// ---------------------------------------------------------------------------

export async function loadUserCoverage(supabase, userId, permissions = []) {
  const wantsReviews = permissions.includes('trust.read');
  const [certs, reviews] = await Promise.all([
    supabase.rpc('admin_user_certifications', { p_user_id: userId }),
    wantsReviews ? supabase.rpc('admin_user_reviews', { p_user_id: userId }) : Promise.resolve({ data: null }),
  ]);
  return {
    certifications: certs.error ? null : certs.data,
    reviews: reviews.error ? null : reviews.data,
  };
}

export function certificationStatus(cert = {}) {
  if (cert.blocked) return { label: 'Invalidated by GoWorkora', tone: 'negative' };
  if (cert.verification_status === 'verified') return { label: 'Verified', tone: 'positive' };
  if (cert.verification_status === 'failed') return { label: 'Check failed', tone: 'negative' };
  return { label: 'Not verified', tone: 'warning' };
}

function safeHttps(url) {
  return /^https:\/\/[A-Za-z0-9.-]+(?:[/?#]|$)/.test(String(url || '')) ? String(url) : '';
}

export function certificationsPanelMarkup(data, esc) {
  if (!data) return '';
  const rows = data.rows || [];
  const blocks = data.blocks || [];
  const canManage = Boolean(data.can_manage);
  const list = rows.length ? `<div class="admin-record-stack">${rows.map((cert) => {
    const status = certificationStatus(cert);
    const href = safeHttps(cert.credential_url);
    const dates = [cert.issued_on ? `Issued ${cert.issued_on}` : '', cert.expires_on ? `expires ${cert.expires_on}` : ''].filter(Boolean).join(' · ');
    return `<article data-row-label="${esc(cert.title || 'Certification')}"><div><strong>${esc(cert.title || 'Untitled credential')}</strong><small>${esc([cert.issuer, CERT_PROVIDERS[cert.provider] || cert.provider].filter(Boolean).join(' · '))}${dates ? ` · ${esc(dates)}` : ''}</small>${cert.earner_name ? `<small>Issued to: ${esc(cert.earner_name)}${cert.matched_by ? ` (matched by ${esc(cert.matched_by)})` : ''}</small>` : ''}${cert.reason ? `<small>${esc(cert.reason)}</small>` : ''}${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">Open credential at the issuer ↗</a>` : ''}</div>${chip(status.label, status.tone, esc)}${canManage ? `<div class="admin-row-actions">${cert.verification_status === 'verified' || !cert.blocked ? `<button type="button" data-cert-action="invalidate" data-cert-id="${esc(cert.id)}">Invalidate</button>` : ''}<button type="button" class="admin-danger-button" data-cert-action="remove" data-cert-id="${esc(cert.id)}">Remove</button></div>` : ''}</article>`;
  }).join('')}</div>` : '<p class="admin-notes-empty">No certifications linked.</p>';
  const blockList = blocks.length ? `<h3 class="admin-coverage-subhead">Blocked credential links</h3><div class="admin-record-stack">${blocks.map((block) => `<article data-row-label="${esc(block.title || block.credential_url)}"><div><strong>${esc(block.title || 'Credential')}</strong><small>${esc(block.credential_url)}</small><small>${esc(block.reason)} · ${esc(block.blocked_by || 'Administrator')} · ${esc(compactAdminValue(block.created_at))}</small></div>${canManage ? `<button type="button" data-cert-unblock="${esc(block.id)}">Allow again</button>` : ''}</article>`).join('')}</div>` : '';
  return `<article class="admin-panel admin-coverage-panel"><div class="admin-panel-heading"><div><span>Verified badges</span><h2>Certifications</h2></div><strong>${esc(String(rows.filter((cert) => cert.verification_status === 'verified').length))} verified</strong></div><p class="admin-coverage-note">Checked against the issuer by GoWorkora. Invalidate a credential that belongs to someone else or was faked; it can then never be verified again on any account until an administrator allows it.</p>${list}${blockList}</article>`;
}

function stars(rating) {
  const value = Math.max(0, Math.min(5, Number(rating) || 0));
  return `${'★'.repeat(value)}${'☆'.repeat(5 - value)}`;
}

export function reviewsPanelMarkup(data, esc) {
  if (!data) return '';
  const canManage = Boolean(data.can_manage);
  const row = (review, received) => `<article data-row-label="${esc(review.title || 'Review')}"><div><strong>${esc(stars(review.rating))} ${esc(review.title || 'Review')}</strong><small>${received ? 'From' : 'About'} ${review.other_user_id ? link(adminCanonicalPath('users', review.other_user_id), esc(review.other_name || 'account'), esc) : 'an account'}${review.contract_title ? ` · ${esc(review.contract_title)}` : ''} · ${esc(compactAdminValue(review.created_at))}</small><p>${esc(review.body || '')}</p>${review.status === 'hidden' && review.hidden_reason ? `<small>Hidden: ${esc(review.hidden_reason)}</small>` : ''}</div>${chip(String(review.status), review.status === 'published' ? 'positive' : review.status === 'hidden' ? 'negative' : 'neutral', esc)}${canManage && review.status === 'published' ? `<button type="button" class="admin-danger-button" data-review-action="hide" data-review-id="${esc(review.id)}">Hide review</button>` : ''}${canManage && review.status === 'hidden' ? `<button type="button" data-review-action="restore" data-review-id="${esc(review.id)}">Restore review</button>` : ''}</article>`;
  const received = data.received || [];
  const given = data.given || [];
  return `<article class="admin-panel admin-coverage-panel"><div class="admin-panel-heading"><div><span>Reputation</span><h2>Reviews</h2></div><strong>${esc(String(received.length))} received · ${esc(String(given.length))} given</strong></div>
    <h3 class="admin-coverage-subhead">Received</h3>${received.length ? `<div class="admin-record-stack">${received.map((review) => row(review, true)).join('')}</div>` : '<p class="admin-notes-empty">No reviews received.</p>'}
    <h3 class="admin-coverage-subhead">Given</h3>${given.length ? `<div class="admin-record-stack">${given.map((review) => row(review, false)).join('')}</div>` : '<p class="admin-notes-empty">No reviews given.</p>'}
  </article>`;
}

// ---------------------------------------------------------------------------
// Credits page: Sparks packs.
// ---------------------------------------------------------------------------

export async function loadSparksPacks(supabase) {
  const result = await supabase.rpc('admin_sparks_packs');
  return result.error ? null : result.data;
}

export function sparksPacksPanelMarkup(data, esc) {
  if (!data) return '';
  const rows = data.rows || [];
  const canManage = Boolean(data.can_manage);
  return `<article class="admin-panel admin-coverage-panel"><div class="admin-panel-heading"><div><span>Sold to freelancers</span><h2>Sparks packs</h2></div><strong>${esc(String(rows.filter((pack) => pack.is_active).length))} on sale</strong></div>
    ${rows.length ? `<div class="admin-record-stack">${rows.map((pack) => `<article data-row-label="${esc(pack.name)}"><div><strong>${esc(pack.name)}</strong><small>${esc(goSparksLabel(pack.credits))} for ${esc(money(pack.amount_minor, pack.currency))} · ${esc(pack.code)}${pack.is_test_mode ? ' · Stripe test mode' : ''}</small><small>${esc(String(pack.purchases || 0))} sold · ${esc(money(pack.revenue_minor || 0, pack.currency))} total</small></div>${chip(pack.is_active ? 'On sale' : 'Off sale', pack.is_active ? 'positive' : 'neutral', esc)}${canManage ? `<details class="admin-action-box"><summary>Edit pack</summary><form class="admin-form" data-pack-form="${esc(pack.id)}"><label>Name<input name="name" value="${esc(pack.name)}" minlength="2" maxlength="80" required></label><label>Sparks in the pack<input name="credits" type="number" min="1" max="10000" step="1" value="${esc(String(pack.credits))}" required></label><label>Price (${esc(pack.currency)})<input name="price" type="number" min="0.5" max="10000" step="0.01" value="${esc((Number(pack.amount_minor) / 100).toFixed(2))}" required></label><label class="admin-checkbox"><input type="checkbox" name="is_active" ${pack.is_active ? 'checked' : ''}> On sale</label><button type="submit">Save pack</button></form></details>` : ''}</article>`).join('')}</div>` : '<p class="admin-notes-empty">No Sparks packs are set up.</p>'}
    <p class="admin-coverage-note">New prices apply to the next checkout. Completed purchases keep the price that was paid.</p>
  </article>`;
}

// Price field (major units, e.g. "4.50") to minor units; null when invalid.
export function priceToMinor(value) {
  const text = String(value ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

// ---------------------------------------------------------------------------
// Actions.
// ---------------------------------------------------------------------------

function labelFor(element) {
  return element?.closest('[data-row-label]')?.dataset.rowLabel || '';
}

export function bindCoverage({ supabase, onReload, onHighRisk, onNotice, onError, esc }) {
  const ask = (title, detail, confirm, danger = false) => requestActionReason({ title, detail, confirm, danger });

  document.querySelectorAll('[data-timesheet-lock]').forEach((button) => button.addEventListener('click', async () => {
    const locking = button.dataset.timesheetLock === 'true';
    const reason = await ask(locking ? 'Lock manual time' : 'Unlock manual time',
      locking ? 'The freelancer cannot add, edit or delete manual time until it is unlocked. Both parties are told.' : 'The freelancer can add and edit manual time again. Both parties are told.',
      locking ? 'Lock' : 'Unlock', locking);
    if (!reason) return;
    void onHighRisk(async () => {
      rpcData(await supabase.rpc('admin_set_timesheet_settings', { p_contract_id: button.dataset.contractId, p_edits_locked: locking, p_capture_mode: null, p_reason: reason }));
      onNotice(locking ? 'Manual time is locked. Both parties were told.' : 'Manual time is unlocked. Both parties were told.');
      await onReload();
    });
  }));

  document.querySelectorAll('[data-capture-form]').forEach((form) => form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const mode = String(new FormData(form).get('capture_mode') || '');
    const reason = await ask('Change tracker capture', `New setting: ${CAPTURE_MODE_LABELS[mode] || mode}.`, 'Save');
    if (!reason) return;
    void onHighRisk(async () => {
      rpcData(await supabase.rpc('admin_set_timesheet_settings', { p_contract_id: form.dataset.captureForm, p_edits_locked: null, p_capture_mode: mode, p_reason: reason }));
      onNotice('The tracker capture setting was changed and recorded.');
      await onReload();
    });
  }));

  document.querySelectorAll('[data-tracker-snapshots]').forEach((button) => button.addEventListener('click', async () => {
    const contractId = button.dataset.trackerSnapshots;
    const reason = await ask('View tracker snapshots', 'Screenshots can show personal information. Your reason is recorded in the audit history.', 'View snapshots');
    if (!reason) return;
    void onHighRisk(async () => {
      const payload = rpcData(await supabase.rpc('admin_open_tracker_snapshots', { p_contract_id: contractId, p_reason: reason, p_limit: 60 })) || { rows: [] };
      const gallery = document.querySelector(`[data-snapshot-gallery="${CSS.escape(contractId)}"]`);
      if (!gallery) return;
      const rows = payload.rows || [];
      const paths = rows.map((row) => row.file_path);
      const signed = paths.length ? await supabase.storage.from('tracker-snapshots').createSignedUrls(paths, 300) : { data: [] };
      const urls = new Map((signed.data || []).map((item) => [item.path, item.signedUrl]));
      gallery.innerHTML = rows.length
        ? `<p class="admin-coverage-note">Showing ${esc(String(rows.length))} of ${esc(String(payload.total || rows.length))} snapshots. Links expire in 5 minutes.</p><div class="admin-snapshot-grid">${rows.map((row) => { const url = urls.get(row.file_path); return `<figure>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(url)}" alt="${esc(row.kind === 'webcam' ? 'Webcam photo' : `Screen ${Number(row.display_index) + 1}`)} at ${esc(compactAdminValue(row.captured_at))}" loading="lazy"></a>` : '<span>Unavailable</span>'}<figcaption>${esc(row.kind === 'webcam' ? 'Webcam' : `Screen ${Number(row.display_index) + 1}`)} · ${esc(compactAdminValue(row.captured_at))}${row.activity_percent !== null && row.activity_percent !== undefined ? ` · ${esc(String(row.activity_percent))}% activity` : ''}</figcaption></figure>`; }).join('')}</div>`
        : '<p class="admin-notes-empty">No snapshots recorded.</p>';
      gallery.hidden = false;
      onNotice('Snapshot access was recorded in the audit history.');
    });
  }));

  document.querySelectorAll('[data-cert-action]').forEach((button) => button.addEventListener('click', async () => {
    const remove = button.dataset.certAction === 'remove';
    const reason = await ask(remove ? 'Remove certification' : 'Invalidate certification',
      `${labelFor(button)}. ${remove ? 'The credential is taken off the profile' : 'The credential stops showing as verified'} and its link cannot be verified again until an administrator allows it. The freelancer is told.`,
      remove ? 'Remove' : 'Invalidate', true);
    if (!reason) return;
    void onHighRisk(async () => {
      rpcData(await supabase.rpc('admin_moderate_certification', { p_certification_id: button.dataset.certId, p_action: remove ? 'remove' : 'invalidate', p_reason: reason }));
      onNotice(remove ? 'The certification was removed and the freelancer was told.' : 'The certification is no longer verified and the freelancer was told.');
      await onReload();
    });
  }));

  document.querySelectorAll('[data-cert-unblock]').forEach((button) => button.addEventListener('click', async () => {
    const reason = await ask('Allow this credential again', `${labelFor(button)}. The freelancer can check the link again; it is verified only if the issuer confirms it.`, 'Allow again');
    if (!reason) return;
    void onHighRisk(async () => {
      rpcData(await supabase.rpc('admin_release_certification_block', { p_block_id: button.dataset.certUnblock, p_reason: reason }));
      onNotice('The credential link can be verified again.');
      await onReload();
    });
  }));

  document.querySelectorAll('[data-review-action]').forEach((button) => button.addEventListener('click', async () => {
    const hide = button.dataset.reviewAction === 'hide';
    const reason = await ask(hide ? 'Hide review' : 'Restore review', `${labelFor(button)}. ${hide ? 'The review leaves the public profile and the rating is recalculated.' : 'The review shows on the profile again and the rating is recalculated.'}`, hide ? 'Hide' : 'Restore', hide);
    if (!reason) return;
    void onHighRisk(async () => {
      rpcData(await supabase.rpc('admin_moderate_review', { p_review_id: button.dataset.reviewId, p_action: hide ? 'hide' : 'restore', p_reason: reason }));
      onNotice(hide ? 'The review is hidden and the rating was recalculated.' : 'The review is public again.');
      await onReload();
    });
  }));

  document.querySelectorAll('[data-pack-form]').forEach((form) => form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const amountMinor = priceToMinor(data.get('price'));
    const credits = Number.parseInt(String(data.get('credits') || ''), 10);
    if (amountMinor === null || amountMinor < 50) return onError('Enter a price of at least 0.50, with up to two decimals.');
    if (!Number.isInteger(credits) || credits < 1 || credits > 10000) return onError('A pack holds 1 to 10,000 Sparks.');
    const reason = await ask('Save Sparks pack', `${labelFor(form)}: ${goSparksLabel(credits)} for ${money(amountMinor, 'USD')}${data.get('is_active') === 'on' ? '' : ', off sale'}.`, 'Save pack');
    if (!reason) return;
    void onHighRisk(async () => {
      rpcData(await supabase.rpc('admin_update_sparks_pack', {
        p_pack_id: form.dataset.packForm,
        p_name: String(data.get('name') || '').trim(),
        p_credits: credits,
        p_amount_minor: amountMinor,
        p_is_active: data.get('is_active') === 'on',
        p_reason: reason,
      }));
      onNotice('The Sparks pack was updated and recorded in the audit history.');
      await onReload();
    });
  }));
}
