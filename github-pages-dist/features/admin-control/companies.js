// Companies: owner, members (and invitations when that table exists),
// duplicate candidates, structured verification evidence and a safe
// "archive duplicate" marker. Verification itself still goes through
// admin_resource_action (verify / reject / reset).
import { COMPANY_VIEWS, adminCanonicalPath, compactAdminValue } from './workflow.js';
import { requestActionReason } from './reason-dialog.js';

const PAGE_SIZE = 30;

export async function loadCompanies(supabase, route) {
  const view = COMPANY_VIEWS.some(([key]) => key === route.params?.view) ? route.params.view : 'active';
  const result = await supabase.rpc('admin_companies_overview', {
    p_query: route.query || null, p_view: view, p_limit: PAGE_SIZE, p_offset: (route.page - 1) * PAGE_SIZE,
  });
  if (result.error) throw result.error;
  return { ...(result.data || {}), view };
}

function person(entry, esc) {
  if (!entry?.id && !entry?.user_id) return '—';
  const id = entry.id || entry.user_id;
  const href = adminCanonicalPath('users', id);
  return `<a href="${esc(href)}" data-admin-route="${esc(href)}" title="${esc(entry.email || '')}">${esc(entry.name || entry.email || 'Account')}</a>${entry.email ? `<small>${esc(entry.email)}</small>` : ''}`;
}

function words(value) {
  const text = String(value ?? '').replace(/[._]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '—';
}

function tone(status) {
  return status === 'verified' || status === 'active' ? 'positive' : status === 'rejected' || status === 'removed' || status === 'suspended' ? 'negative' : 'warning';
}

function evidenceReady(evidence = {}) {
  return Boolean(evidence.website_checked || evidence.registry_number);
}

function companyCard(company, canManage, esc) {
  const evidence = company.evidence || {};
  const members = company.members || [];
  const invitations = company.invitations || [];
  const duplicates = company.duplicates || [];
  const archived = Boolean(company.archived_at);
  const website = /^https?:\/\//i.test(company.website || '') ? company.website : '';
  const inUse = Number(company.jobs || 0) + Number(company.contracts || 0) + Number(company.linked_clients || 0);
  const verifyButtons = canManage && !archived ? (company.verification_status === 'verified'
    ? `<button type="button" data-company-verify="reset_verification" data-company-id="${esc(company.id)}">Reset verification</button>`
    : `<button type="button" data-company-verify="verify" data-company-id="${esc(company.id)}" ${evidenceReady(evidence) ? '' : 'disabled aria-describedby="company-evidence-hint-' + esc(company.id) + '"'}>Verify</button><button type="button" class="admin-danger-button" data-company-verify="reject" data-company-id="${esc(company.id)}">Reject</button>${evidenceReady(evidence) ? '' : `<small id="company-evidence-hint-${esc(company.id)}">Record that the website was checked or a registry number before verifying.</small>`}`) : '';
  return `<article class="admin-panel admin-company-card" data-row-label="${esc(company.name)}">
    <header class="admin-company-head">
      <div><h2>${esc(company.name)}</h2><p>${esc([company.industry, company.company_size, company.country_code].filter(Boolean).join(' · ') || 'No details yet')}${website ? ` · <a href="${esc(website)}" target="_blank" rel="noopener noreferrer nofollow">${esc(website.replace(/^https?:\/\//i, ''))} ↗</a>` : ''}</p></div>
      <div class="admin-company-badges"><span class="admin-status ${tone(company.verification_status)}">${esc(words(company.verification_status))}</span>${archived ? '<span class="admin-status neutral">Archived</span>' : ''}${company.is_demo ? '<span class="admin-status neutral">Demo</span>' : ''}</div>
    </header>
    <dl class="admin-company-facts">
      <div><dt>Owner</dt><dd>${person(company.owner, esc)}</dd></div>
      <div><dt>In use</dt><dd>${esc(String(company.jobs || 0))} jobs · ${esc(String(company.contracts || 0))} contracts · ${esc(String(company.linked_clients || 0))} client profiles</dd></div>
      <div><dt>Created</dt><dd>${esc(compactAdminValue(company.created_at))}</dd></div>
    </dl>
    ${duplicates.length ? `<div class="admin-company-duplicates" role="note"><strong>Possible duplicate of</strong><ul>${duplicates.map((other) => `<li>${esc(other.name)} <small>(${esc(other.reason)})</small></li>`).join('')}</ul></div>` : ''}
    ${archived ? `<p class="admin-company-archived">Archived ${esc(compactAdminValue(company.archived_at))}${company.duplicate_of ? ` as a duplicate of <strong>${esc(company.duplicate_of.name)}</strong>` : ''}. ${esc(company.archive_reason || '')}</p>` : ''}
    <details class="admin-company-members"><summary>Members (${esc(String(members.length))})${invitations.length ? ` · ${esc(String(invitations.length))} invitations` : ''}</summary>
      ${members.length ? `<ul>${members.map((member) => `<li><div>${person(member, esc)}</div><span>${esc(words(member.role))}</span><span class="admin-status ${tone(member.status)}">${esc(words(member.status))}</span></li>`).join('')}</ul>` : '<p class="admin-notes-empty">No members.</p>'}
      ${invitations.length ? `<h3 class="admin-subheading">Invitations</h3><ul>${invitations.map((invite) => `<li><div>${esc(invite.email || invite.invited_email || 'Invitation')}</div><span>${esc(words(invite.role || ''))}</span><span class="admin-status warning">${esc(words(invite.status || 'pending'))}</span></li>`).join('')}</ul>` : ''}
    </details>
    <details class="admin-company-evidence" ${!archived && company.verification_status !== 'verified' && canManage ? 'open' : ''}><summary>Verification evidence${evidence.updated_at ? ` <small>updated ${esc(compactAdminValue(evidence.updated_at))}${evidence.updated_by ? ` by ${esc(evidence.updated_by)}` : ''}</small>` : ''}</summary>
      ${canManage && !archived ? `<form class="admin-form admin-evidence-form" data-company-evidence="${esc(company.id)}">
        <label class="admin-checkbox"><input type="checkbox" name="website_checked" ${evidence.website_checked ? 'checked' : ''}> Website checked and matches the company${evidence.website_checked_at ? ` <small>(${esc(compactAdminValue(evidence.website_checked_at))})</small>` : ''}</label>
        <div class="admin-evidence-row"><label>Business registry number<input name="registry_number" maxlength="80" value="${esc(evidence.registry_number || '')}" placeholder="For example NZBN 9429…"></label><label>Registry country<input name="registry_country" maxlength="2" pattern="[A-Za-z]{2}" value="${esc(evidence.registry_country || company.country_code || '')}" placeholder="NZ"></label></div>
        <label>Evidence notes<textarea name="notes" maxlength="2000" rows="3" placeholder="What you checked and where">${esc(evidence.notes || '')}</textarea></label>
        <button type="submit">Save evidence</button>
      </form>` : `<dl class="admin-company-facts"><div><dt>Website checked</dt><dd>${evidence.website_checked ? 'Yes' : 'No'}</dd></div><div><dt>Registry number</dt><dd>${esc(evidence.registry_number || '—')} ${esc(evidence.registry_country || '')}</dd></div><div><dt>Notes</dt><dd>${esc(evidence.notes || '—')}</dd></div></dl>`}
    </details>
    ${canManage ? `<div class="admin-row-actions">${verifyButtons}
      ${!archived && duplicates.length ? (inUse ? '<small>In use, so it cannot be archived as a duplicate.</small>' : `<form class="admin-archive-form" data-company-archive="${esc(company.id)}"><label>Keep instead<select name="keep">${duplicates.map((other) => `<option value="${esc(other.id)}">${esc(other.name)}</option>`).join('')}</select></label><button type="submit" class="admin-danger-button">Archive this duplicate</button></form>`) : ''}
      ${archived ? `<button type="button" data-company-restore="${esc(company.id)}">Restore</button>` : ''}
    </div>` : ''}
  </article>`;
}

export function renderCompanies(payload, route, esc) {
  const counts = payload?.counts || {};
  const tabs = COMPANY_VIEWS.map(([key, label]) => {
    const href = adminCanonicalPath('companies', null, { view: key === 'active' ? null : key, q: route.query });
    return `<a href="${esc(href)}" data-admin-route="${esc(href)}" class="${payload.view === key ? 'active' : ''}" aria-current="${payload.view === key ? 'page' : 'false'}">${esc(label)}<strong>${esc(String(counts[key] ?? 0))}</strong></a>`;
  }).join('');
  const search = `<form class="admin-filterbar" id="admin-company-search" role="search"><label><span>Search companies</span><input name="q" value="${esc(route.query)}" maxlength="120" placeholder="Name, web address or owner email"></label><button type="submit">Search</button>${route.query ? `<a href="${esc(adminCanonicalPath('companies', null, { view: payload.view === 'active' ? null : payload.view }))}" data-admin-route="${esc(adminCanonicalPath('companies', null, { view: payload.view === 'active' ? null : payload.view }))}">Clear</a>` : ''}</form>`;
  const rows = payload?.rows || [];
  const total = Number(payload?.total || 0);
  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pages = total > PAGE_SIZE || route.page > 1 ? `<nav class="admin-pagination" aria-label="Company pages"><button type="button" data-company-page="${route.page - 1}" ${route.page <= 1 ? 'disabled' : ''}>← Previous</button><span>Page ${esc(String(route.page))} of ${esc(String(maxPage))}</span><button type="button" data-company-page="${route.page + 1}" ${route.page >= maxPage ? 'disabled' : ''}>Next →</button></nav>` : '';
  return `<nav class="admin-approval-tabs" aria-label="Company view">${tabs}</nav>${search}${rows.length ? `<section class="admin-company-list">${rows.map((company) => companyCard(company, payload.can_manage, esc)).join('')}</section>${pages}` : '<div class="admin-empty"><span aria-hidden="true">◇</span><h2>No companies here</h2><p>Try another view or search.</p></div>'}`;
}

export function bindCompanies({ route, view, supabase, onNavigate, onReload, onHighRisk, onNotice, onError }) {
  const companyView = view.payload?.view || 'active';
  const rpc = async (name, args) => { const result = await supabase.rpc(name, args); if (result.error) throw result.error; return result.data; };
  const nameOf = (id) => (view.payload?.rows || []).find((row) => row.id === id)?.name || 'this company';
  document.querySelector('#admin-company-search')?.addEventListener('submit', (event) => {
    event.preventDefault();
    onNavigate(adminCanonicalPath('companies', null, { view: companyView === 'active' ? null : companyView, q: new FormData(event.currentTarget).get('q') }));
  });
  document.querySelectorAll('[data-company-page]').forEach((button) => button.addEventListener('click', () => {
    onNavigate(adminCanonicalPath('companies', null, { view: companyView === 'active' ? null : companyView, q: route.query, page: button.dataset.companyPage }));
  }));
  document.querySelectorAll('form[data-company-evidence]').forEach((form) => form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const country = String(data.get('registry_country') || '').trim().toUpperCase();
    if (country && !/^[A-Z]{2}$/.test(country)) return onError('Use a two-letter country code for the registry, for example NZ.');
    const reason = await requestActionReason({ title: 'Save verification evidence', detail: nameOf(form.dataset.companyEvidence), confirm: 'Save evidence' });
    if (!reason) return;
    void onHighRisk(async () => {
      await rpc('admin_save_company_evidence', {
        p_company_id: form.dataset.companyEvidence, p_website_checked: data.get('website_checked') === 'on',
        p_registry_number: String(data.get('registry_number') || ''), p_registry_country: country, p_notes: String(data.get('notes') || ''), p_reason: reason,
      });
      onNotice('Verification evidence saved.'); await onReload();
    }, 'standard');
  }));
  document.querySelectorAll('[data-company-verify]').forEach((button) => button.addEventListener('click', async () => {
    const action = button.dataset.companyVerify;
    const label = button.textContent.trim();
    // Verify and reject tell the owner; an optional message to the owner is
    // added to that notice. The internal reason stays in the audit history.
    const tellsOwner = action === 'verify' || action === 'reject';
    const result = await requestActionReason({
      title: `${label}: ${nameOf(button.dataset.companyId)}`,
      detail: action === 'verify' ? 'Clients see the verified badge immediately and the owner is told.' : action === 'reject' ? 'The owner is told the company could not be verified.' : '',
      confirm: label, danger: action !== 'verify',
      withMemberMessage: tellsOwner, memberMessageLabel: 'Message to the company owner (optional)',
    });
    if (!result) return;
    const reason = typeof result === 'string' ? result : result.reason;
    const ownerMessage = typeof result === 'string' ? '' : result.memberMessage;
    void onHighRisk(async () => {
      await rpc('admin_set_company_verification', { p_company_id: button.dataset.companyId, p_action: action, p_reason: reason, p_owner_message: ownerMessage || null });
      onNotice(`${label}: done.${tellsOwner ? ' The owner was told.' : ''}`); await onReload();
    });
  }));
  document.querySelectorAll('form[data-company-archive]').forEach((form) => form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const keep = String(new FormData(form).get('keep') || '');
    const reason = await requestActionReason({ title: `Archive ${nameOf(form.dataset.companyArchive)}`, detail: `It is marked as a duplicate of ${nameOf(keep) === 'this company' ? 'the chosen company' : nameOf(keep)}. Nothing is deleted and you can restore it.`, confirm: 'Archive duplicate', danger: true });
    if (!reason) return;
    void onHighRisk(async () => {
      await rpc('admin_archive_company', { p_company_id: form.dataset.companyArchive, p_keep_company_id: keep, p_reason: reason });
      onNotice('Duplicate archived. It now appears under Archived.'); await onReload();
    });
  }));
  document.querySelectorAll('[data-company-restore]').forEach((button) => button.addEventListener('click', async () => {
    const reason = await requestActionReason({ title: `Restore ${nameOf(button.dataset.companyRestore)}`, confirm: 'Restore' });
    if (!reason) return;
    void onHighRisk(async () => {
      await rpc('admin_restore_company', { p_company_id: button.dataset.companyRestore, p_reason: reason });
      onNotice('Company restored.'); await onReload();
    });
  }));
}
