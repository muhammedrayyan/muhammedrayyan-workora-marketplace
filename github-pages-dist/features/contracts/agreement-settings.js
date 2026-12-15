// Settings → Contract templates (clients) and Settings → Legal details
// (freelancers). Reads and writes go through the database functions in
// supabase/migrations/20261201100000_contract_templates.sql; the database
// also enforces company roles (owners and company administrators edit,
// hiring managers read), the 50-template limit and the "in use" rule.
import { confirmDialog } from '../../shared/confirm-dialog.js?v=fl-pages-20261129';
import { taskWording } from '../../shared/server-text.js?v=fl-pages-20261129';
import { countryOptions } from '../../shared/regions.js?v=profile-fixes-20261126';
import { createUnsavedGuard, disposeUnsavedGuard } from '../jobs/unsaved-guard.js?v=fl-pages-20261129';
import {
  AGREEMENT_DISCLAIMER,
  ENTITY_TYPES,
  MAX_TEMPLATES,
  MAX_TEMPLATE_BYTES,
  SAMPLE_MERGE_VALUES,
  agreementError,
  agreementHtml,
  byteLength,
  escapeHtml as esc,
  insertAtCursor,
  mergeFieldOptions,
  renderMergeFields,
  templateDeleteState,
  templateUsageLabel,
  unknownMergeFields,
  validateTemplateDraft,
} from './agreements.js?v=fl-pages-20261129';
import { swapView } from '../../shared/view-swap.js?v=calm-20261209';

const PATH = '/app/settings/contracts';
const BLANK_BODY = '# Freelance agreement\n\nThis agreement is dated {{effective_date}} between {{client.legal_name}} (the Client) and {{freelancer.legal_name}} (the Freelancer).\n\n## 1. Services\n\n1.1 The Freelancer will carry out "{{task.title}}" as described in the task.\n\n## 2. Payment\n\n2.1 The price is {{contract.total}}, paid through GoWorkora milestones:\n\n{{milestones.table}}\n';
// A clear outcome kept across the page redraw that follows an action.
let notice = null;

const shortDate = (value) => (value ? new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

function disclaimerMarkup() {
  return `<p class="ct-disclaimer" role="note"><strong>Not legal advice.</strong> ${esc(AGREEMENT_DISCLAIMER)}</p>`;
}

function legalFormMarkup(legal, canEdit) {
  const value = (key) => esc(legal?.[key] || '');
  const disabled = canEdit ? '' : 'disabled';
  return `<form id="ct-legal-form" class="pages-account-panel pages-account-form ct-legal">
    <span>Optional</span><h2>Legal details</h2>
    <p>Used to fill in the parties, governing law and notices in your agreements. Leave anything blank and GoWorkora uses your company or display name instead. These details are never shown on public profiles: a freelancer sees them only inside an agreement you send them.</p>
    ${canEdit ? '' : '<div class="pages-account-status">Only the account owner or a company administrator can change legal details.</div>'}
    <div class="pages-account-form-grid">
      <label>Legal entity name<input name="legal_name" maxlength="200" value="${value('legal_name')}" placeholder="Harbourline Studio Pty Ltd" ${disabled}></label>
      <label>Entity type<select name="entity_type" ${disabled}><option value="">Not specified</option>${ENTITY_TYPES.map(([key, label]) => `<option value="${key}" ${legal?.entity_type === key ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
      <label>Registration number <small>(company or business number)</small><input name="registration_number" maxlength="80" value="${value('registration_number')}" ${disabled}></label>
      <label>Tax ID <small>(for example ABN, VAT or EIN)</small><input name="tax_id" maxlength="80" value="${value('tax_id')}" ${disabled}></label>
      <label class="ct-wide">Registered address<input name="registered_address" maxlength="500" value="${value('registered_address')}" ${disabled}></label>
      <label>Country<select name="country_code" ${disabled}>${countryOptions(legal?.country_code, 'Not specified')}</select></label>
      <label>State or region<input name="region" maxlength="120" value="${value('region')}" ${disabled}></label>
      <label class="ct-wide">Governing law <small>(blank uses your state and country)</small><input name="governing_law" maxlength="200" value="${value('governing_law')}" placeholder="New South Wales, Australia" ${disabled}></label>
      <label>Authorised signatory<input name="signatory_name" maxlength="120" value="${value('signatory_name')}" ${disabled}></label>
      <label>Signatory title<input name="signatory_title" maxlength="120" value="${value('signatory_title')}" placeholder="Director" ${disabled}></label>
      <label class="ct-wide">Email for legal notices<input name="notices_email" type="email" maxlength="254" value="${value('notices_email')}" ${disabled}></label>
    </div>
    ${legal?.updated_at ? `<p class="ct-meta">Last updated ${esc(shortDate(legal.updated_at))}${legal.updated_by ? ` by ${esc(legal.updated_by)}` : ''}</p>` : ''}
    ${canEdit ? '<button class="pages-account-button" type="submit">Save legal details</button>' : ''}
  </form>`;
}

function templateCard(template, canEdit) {
  const state = templateDeleteState(template);
  const chips = [
    template.is_system ? '<span class="ct-chip">GoWorkora standard</span>' : '',
    template.is_default ? '<span class="ct-chip gold">Default</span>' : '',
    template.status === 'archived' ? '<span class="ct-chip muted">Archived</span>' : '',
  ].join('');
  const actions = template.is_system
    ? `<a href="${PATH}?template=${esc(template.id)}" data-account-route="${PATH}?template=${esc(template.id)}">Read</a>${canEdit ? `<button type="button" class="pages-account-button" data-ct-customise="${esc(template.id)}">Customise</button>` : ''}`
    : `<a href="${PATH}?template=${esc(template.id)}" data-account-route="${PATH}?template=${esc(template.id)}">${canEdit ? 'Edit' : 'Read'}</a>${canEdit ? `<button type="button" data-ct-duplicate="${esc(template.id)}">Duplicate</button>${template.status === 'active' && !template.is_default ? `<button type="button" data-ct-default="${esc(template.id)}">Set as default</button>` : ''}${template.status === 'active' ? `<button type="button" data-ct-archive="${esc(template.id)}">Archive</button>` : `<button type="button" data-ct-restore="${esc(template.id)}">Restore</button>`}<button type="button" class="danger" data-ct-delete="${esc(template.id)}" ${state.canDelete ? '' : `aria-describedby="ct-usage-${esc(template.id)}"`}>Delete</button>` : ''}`;
  return `<article class="ct-card${template.status === 'archived' ? ' archived' : ''}" data-template-id="${esc(template.id)}">
    <header><div class="ct-chips">${chips}</div><h3>${esc(template.name)}</h3></header>
    ${template.description ? `<p>${esc(template.description)}</p>` : ''}
    <p class="ct-meta">Version ${esc(String(template.version))}${template.updated_at && !template.is_system ? ` · updated ${esc(shortDate(template.updated_at))}${template.updated_by ? ` by ${esc(template.updated_by)}` : ''}` : ''}</p>
    <p class="ct-usage${state.canDelete || template.is_system ? '' : ' in-use'}" id="ct-usage-${esc(template.id)}">${esc(templateUsageLabel(template))}</p>
    <div class="ct-actions">${actions}</div>
  </article>`;
}

function listMarkup(settings) {
  const canEdit = Boolean(settings.account?.can_edit);
  const templates = settings.templates || [];
  const own = templates.filter((item) => !item.is_system);
  const hasDefault = own.some((item) => item.is_default);
  const system = templates.filter((item) => item.is_system).map((item) => ({ ...item, is_default: !hasDefault }));
  const active = own.filter((item) => item.status === 'active');
  const archived = own.filter((item) => item.status === 'archived');
  return `${disclaimerMarkup()}
    ${legalFormMarkup(settings.legal, canEdit)}
    <section class="pages-account-panel ct-templates" aria-labelledby="ct-templates-title">
      <div class="ct-section-head"><div><span>Agreements</span><h2 id="ct-templates-title">Contract templates</h2><p>Pick one when you send an offer. The freelancer reads it and agrees before the contract starts. Editing a template never changes agreements already sent or signed.</p></div>
      ${canEdit ? `<a class="pages-account-button" href="${PATH}?template=new" data-account-route="${PATH}?template=new" ${own.length >= MAX_TEMPLATES ? 'aria-disabled="true" data-ct-full' : ''}>New template</a>` : ''}</div>
      ${canEdit ? '' : '<div class="pages-account-status">Only the account owner or a company administrator can change templates. You can use them when sending offers.</div>'}
      <div class="ct-list">${system.map((item) => templateCard(item, canEdit)).join('')}${active.map((item) => templateCard(item, canEdit)).join('')}</div>
      ${active.length ? '' : '<p class="ct-empty">You have no templates of your own yet. Customise the standard agreement to make it yours, or start a new one.</p>'}
      ${archived.length ? `<details class="ct-archived"><summary>Archived templates (${archived.length})</summary><p>Archived templates are hidden when sending offers. Contracts that used them keep their signed text.</p><div class="ct-list">${archived.map((item) => templateCard(item, canEdit)).join('')}</div></details>` : ''}
      <p class="ct-meta">${own.length} of ${MAX_TEMPLATES} templates used.</p>
    </section>`;
}

function editorMarkup(template, canEdit, isNew) {
  const readOnly = template.is_system || !canEdit;
  const body = template.body || '';
  return `${disclaimerMarkup()}
    <p class="ct-back"><a href="${PATH}" data-account-route="${PATH}">← All templates</a></p>
    <form id="ct-editor" class="pages-account-panel pages-account-form ct-editor" data-no-discard novalidate>
      <div class="ct-section-head"><div><span>${template.is_system ? 'GoWorkora standard · read-only' : isNew ? 'New template' : `Version ${esc(String(template.version))}`}</span><h2>${esc(isNew ? 'New template' : template.name)}</h2></div>
      ${template.is_system && canEdit ? `<button type="button" class="pages-account-button" data-ct-customise="${esc(template.id)}">Customise</button>` : ''}</div>
      ${readOnly ? '' : `<div class="pages-account-form-grid">
        <label>Name<input name="name" maxlength="120" required value="${esc(template.name || '')}"></label>
        <label>Description <small>(optional)</small><input name="description" maxlength="500" value="${esc(template.description || '')}"></label>
      </div>`}
      <div class="ct-workbench${readOnly ? ' read-only' : ''}">
        ${readOnly ? '' : `<div class="ct-pane">
          <div class="ct-toolbar"><label><span class="sr-only">Insert a merge field</span><select id="ct-field-picker" data-guard-ignore>${mergeFieldOptions()}</select></label><span id="ct-bytes" class="ct-meta" aria-live="polite"></span></div>
          <label class="ct-body-label"><span>Agreement text</span><textarea name="body" id="ct-body" rows="24" spellcheck="true">${esc(body)}</textarea></label>
          <p class="ct-help">Use "# " and "## " for headings, numbered clauses like "4.2", "- " for bullet points and **bold**. Fields such as {{client.legal_name}} are filled in when you send an offer.</p>
          <div id="ct-unknown" class="ct-unknown" role="alert" hidden></div>
        </div>`}
        <div class="ct-pane ct-preview-pane"><div class="ct-preview-head"><span>${readOnly ? 'Agreement text with sample details' : 'Live preview with sample details'}</span></div><article class="ag-doc" id="ct-preview">${agreementHtml(renderMergeFields(body, SAMPLE_MERGE_VALUES))}</article></div>
      </div>
      ${readOnly ? '' : `<label class="ct-check"><input type="checkbox" name="is_default" ${template.is_default ? 'checked' : ''}> Set as default for new offers</label>
      <div class="form-actions-row ct-save-row"><a href="${PATH}" data-account-route="${PATH}">Cancel</a><button class="pages-account-button" type="submit">${isNew ? 'Create template' : 'Save template'}</button></div>`}
    </form>`;
}

async function loadSettings(supabase) {
  const { data, error } = await supabase.rpc('get_contract_settings');
  return { settings: data, error };
}

function bindLegalForm(root, context, status, rerender) {
  root.querySelector('#ct-legal-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const button = event.currentTarget.querySelector('button[type=submit]');
    const details = Object.fromEntries(['legal_name', 'entity_type', 'registration_number', 'tax_id', 'registered_address', 'country_code', 'region', 'governing_law', 'signatory_name', 'signatory_title', 'notices_email'].map((key) => [key, String(form.get(key) || '').trim()]));
    if (Object.values(details).some((value) => value.includes('{{') || value.includes('}}'))) { status(root, 'Legal details cannot contain {{ or }}.', 'error'); return; }
    if (details.notices_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(details.notices_email)) { status(root, 'Enter a valid email for legal notices.', 'error'); return; }
    button.disabled = true;
    status(root, 'Saving legal details…');
    const { error } = await context.supabase.rpc('save_client_legal_details', { p_details: details });
    button.disabled = false;
    if (error) { status(root, agreementError(error, 'Legal details could not be saved. Try again.'), 'error'); return; }
    notice = ['Legal details saved. New offers will use them.', 'success'];
    await rerender();
  });
}

async function chooseArchiveInstead(context, template, reason) {
  const archive = await confirmDialog({
    title: 'This template is in use',
    message: `${reason}. It can’t be deleted while those agreements are live, but you can archive it: it disappears from new offers and the signed agreements stay exactly as they are.`,
    confirmLabel: 'Archive instead',
    cancelLabel: 'Keep it',
  });
  if (!archive) return null;
  return context.supabase.rpc('set_contract_template_archived', { p_template_id: template.id, p_archived: true });
}

function bindList(root, context, settings, status, rerender) {
  const find = (id) => (settings.templates || []).find((item) => item.id === id);
  const act = async (button, call, success) => {
    button.disabled = true;
    const { data, error } = await call();
    button.disabled = false;
    if (error) { status(root, agreementError(error), 'error'); return null; }
    notice = success ? [success, 'success'] : null;
    return data ?? true;
  };
  root.querySelectorAll('[data-ct-customise]').forEach((button) => button.addEventListener('click', async () => {
    const created = await act(button, () => context.supabase.rpc('duplicate_contract_template', { p_source_id: button.dataset.ctCustomise, p_name: 'My freelance agreement' }), 'Your copy of the standard agreement is ready to edit.');
    if (created?.id) context.onNavigate(`${PATH}?template=${created.id}`);
  }));
  root.querySelectorAll('[data-ct-duplicate]').forEach((button) => button.addEventListener('click', async () => {
    const created = await act(button, () => context.supabase.rpc('duplicate_contract_template', { p_source_id: button.dataset.ctDuplicate }), 'Template duplicated.');
    if (created?.id) context.onNavigate(`${PATH}?template=${created.id}`);
  }));
  root.querySelectorAll('[data-ct-default]').forEach((button) => button.addEventListener('click', async () => {
    if (await act(button, () => context.supabase.rpc('set_default_contract_template', { p_template_id: button.dataset.ctDefault }), `“${find(button.dataset.ctDefault)?.name}” is now preselected for new offers.`)) await rerender();
  }));
  root.querySelectorAll('[data-ct-archive]').forEach((button) => button.addEventListener('click', async () => {
    if (await act(button, () => context.supabase.rpc('set_contract_template_archived', { p_template_id: button.dataset.ctArchive, p_archived: true }), 'Template archived. It no longer appears when sending offers.')) await rerender();
  }));
  root.querySelectorAll('[data-ct-restore]').forEach((button) => button.addEventListener('click', async () => {
    if (await act(button, () => context.supabase.rpc('set_contract_template_archived', { p_template_id: button.dataset.ctRestore, p_archived: false }), 'Template restored.')) await rerender();
  }));
  root.querySelectorAll('[data-ct-delete]').forEach((button) => button.addEventListener('click', async () => {
    const template = find(button.dataset.ctDelete);
    if (!template) return;
    const state = templateDeleteState(template);
    if (!state.canDelete) {
      const result = await chooseArchiveInstead(context, template, state.reason);
      if (result?.error) status(root, agreementError(result.error), 'error');
      else if (result) { notice = ['Template archived. It no longer appears when sending offers.', 'success']; await rerender(); }
      return;
    }
    if (!await confirmDialog({ title: `Delete “${template.name}”?`, message: 'It is not used by any pending offer or active contract. Agreements made from it earlier keep their signed text. This cannot be undone.', confirmLabel: 'Delete template', cancelLabel: 'Keep it', tone: 'danger' })) return;
    button.disabled = true;
    const { error } = await context.supabase.rpc('delete_contract_template', { p_template_id: template.id });
    button.disabled = false;
    if (error && /used by/i.test(error.message || '')) {
      const result = await chooseArchiveInstead(context, template, taskWording(String(error.message).split('.')[0]));
      if (result && !result.error) { notice = ['Template archived. It no longer appears when sending offers.', 'success']; await rerender(); }
      return;
    }
    if (error) { status(root, agreementError(error), 'error'); return; }
    notice = ['Template deleted.', 'success'];
    await rerender();
  }));
  root.querySelector('[data-ct-full]')?.addEventListener('click', (event) => { event.preventDefault(); event.stopImmediatePropagation(); status(root, `You can keep up to ${MAX_TEMPLATES} templates. Delete one you no longer use first.`, 'error'); }, true);
}

function bindEditor(root, context, template, isNew, status) {
  const form = root.querySelector('#ct-editor');
  const textarea = root.querySelector('#ct-body');
  const preview = root.querySelector('#ct-preview');
  if (!form || !textarea) return;
  const unknownBox = root.querySelector('#ct-unknown');
  const bytes = root.querySelector('#ct-bytes');
  let timer = null;
  const refresh = () => {
    preview.innerHTML = agreementHtml(renderMergeFields(textarea.value, SAMPLE_MERGE_VALUES));
    const unknown = unknownMergeFields(textarea.value);
    unknownBox.hidden = !unknown.length;
    unknownBox.textContent = unknown.length ? `Unknown merge fields: ${unknown.map((item) => `{{${item}}}`).join(', ')}. Fix or remove them before saving; the field picker lists every field.` : '';
    const size = byteLength(textarea.value);
    bytes.textContent = `${(size / 1024).toFixed(1)} KB of ${MAX_TEMPLATE_BYTES / 1024} KB`;
    bytes.classList.toggle('over', size > MAX_TEMPLATE_BYTES);
  };
  refresh();
  textarea.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(refresh, 120); });
  root.querySelector('#ct-field-picker')?.addEventListener('change', (event) => {
    const key = event.target.value;
    if (!key) return;
    insertAtCursor(textarea, `{{${key}}}`);
    event.target.value = '';
  });
  const guard = createUnsavedGuard({ form, title: 'Leave without saving this template?', message: 'Your changes to this template will be lost.' });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const draft = { name: String(data.get('name') || ''), description: String(data.get('description') || ''), body: textarea.value };
    const errors = validateTemplateDraft(draft);
    if (errors.length) { status(root, errors.join(' '), 'error'); refresh(); return; }
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    status(root, 'Saving template…');
    const { data: saved, error } = await context.supabase.rpc('save_contract_template', {
      p_template_id: isNew ? null : template.id,
      p_name: draft.name.trim(),
      p_description: draft.description.trim(),
      p_body: draft.body,
      p_expected_version: isNew ? null : template.version,
    });
    if (error) { button.disabled = false; status(root, agreementError(error, 'The template could not be saved. Try again.'), 'error'); return; }
    const wantsDefault = data.has('is_default');
    if (wantsDefault !== Boolean(template.is_default)) {
      const result = await context.supabase.rpc('set_default_contract_template', { p_template_id: wantsDefault ? saved.id : null });
      if (result.error) { button.disabled = false; status(root, agreementError(result.error), 'error'); return; }
    }
    guard.markClean?.();
    disposeUnsavedGuard();
    notice = [isNew ? 'Template created.' : `Saved as version ${saved.version}. Agreements already sent keep their text.`, 'success'];
    context.onNavigate(PATH);
  });
}

/** Client: /app/settings/contracts (list, legal details and ?template=<id|new> editor). */
export async function renderContractSettingsPage(context, { shell, bindRoutes, status }) {
  const { root, supabase, role, path, onNavigate } = context;
  const params = new URLSearchParams(context.search || '');
  const templateParam = params.get('template');
  disposeUnsavedGuard();
  swapView(root, shell('Contract templates', 'Agreements and legal details', '<div class="pages-account-status">Loading your templates…</div>', { role, path }));
  const { settings, error } = await loadSettings(supabase);
  if (error || !settings) {
    swapView(root, shell('Contract templates', 'Agreements and legal details', `<section class="pages-account-panel"><p>${esc(/company role/i.test(error?.message || '') ? 'Your company role does not include contract templates. Ask a company owner or administrator for access.' : 'Contract templates could not be loaded. Refresh to try again.')}</p></section>`, { role, path }));
    bindRoutes(root, onNavigate);
    return;
  }
  const canEdit = Boolean(settings.account?.can_edit);
  const rerender = () => renderContractSettingsPage(context, { shell, bindRoutes, status });
  if (templateParam) {
    const isNew = templateParam === 'new';
    const template = isNew ? { name: '', description: '', body: BLANK_BODY, version: 1, is_default: false } : (settings.templates || []).find((item) => item.id === templateParam);
    if (!template || (isNew && !canEdit)) {
      swapView(root, shell('Contract templates', 'Agreements and legal details', `<section class="pages-account-panel"><p>That template is not available.</p><p><a href="${PATH}" data-account-route="${PATH}">← All templates</a></p></section>`, { role, path }));
      bindRoutes(root, onNavigate);
      return;
    }
    swapView(root, shell(isNew ? 'New template' : template.name, template.is_system ? 'GoWorkora standard agreement' : 'Contract template', editorMarkup(template, canEdit, isNew), { role, path }));
    bindRoutes(root, onNavigate);
    bindList(root, context, settings, status, rerender);
    if (!template.is_system && canEdit) bindEditor(root, context, template, isNew, status);
  } else {
    swapView(root, shell('Contract templates', 'Agreements and legal details', listMarkup(settings), { role, path }));
    bindRoutes(root, onNavigate);
    bindLegalForm(root, context, status, rerender);
    bindList(root, context, settings, status, rerender);
  }
  if (notice) { status(root, notice[0], notice[1]); notice = null; }
}

/** Freelancer: /app/settings/legal. */
export async function renderFreelancerLegalPage(context, { shell, bindRoutes, status }) {
  const { root, supabase, role, path, onNavigate } = context;
  swapView(root, shell('Legal details', 'Agreements', '<div class="pages-account-status">Loading your legal details…</div>', { role, path }));
  const { data: legal, error } = await supabase.rpc('get_my_freelancer_legal_details');
  if (error) {
    swapView(root, shell('Legal details', 'Agreements', '<section class="pages-account-panel"><p>Your legal details could not be loaded. Refresh to try again.</p></section>', { role, path }));
    bindRoutes(root, onNavigate);
    return;
  }
  const value = (key) => esc(legal?.[key] || '');
  swapView(root, shell('Legal details', 'Agreements', `
    <form id="fl-legal-form" class="pages-account-panel pages-account-form ct-legal">
      <span>Optional</span><h2>Your details for written agreements</h2>
      <p>When a client sends an offer with a written agreement, these details fill in the freelancer part of it. Leave them blank and your display name is used. They are never shown on your public profile. A client sees them only in an agreement you accept.</p>
      <div class="pages-account-form-grid">
        <label>Legal name<input name="legal_name" maxlength="200" value="${value('legal_name')}"></label>
        <label>Business name <small>(if you trade under one)</small><input name="business_name" maxlength="200" value="${value('business_name')}"></label>
        <label>Tax ID <small>(for example ABN, VAT or EIN)</small><input name="tax_id" maxlength="80" value="${value('tax_id')}"></label>
        <label>Country<select name="country_code">${countryOptions(legal?.country_code, 'Not specified')}</select></label>
        <label class="ct-wide">Address<input name="address" maxlength="500" value="${value('address')}"></label>
      </div>
      ${legal?.updated_at ? `<p class="ct-meta">Last updated ${esc(shortDate(legal.updated_at))}</p>` : ''}
      <button class="pages-account-button" type="submit">Save legal details</button>
    </form>`, { role, path }));
  bindRoutes(root, onNavigate);
  if (notice) { status(root, notice[0], notice[1]); notice = null; }
  root.querySelector('#fl-legal-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const details = Object.fromEntries(['legal_name', 'business_name', 'tax_id', 'address', 'country_code'].map((key) => [key, String(form.get(key) || '').trim()]));
    if (Object.values(details).some((item) => item.includes('{{') || item.includes('}}'))) { status(root, 'Legal details cannot contain {{ or }}.', 'error'); return; }
    const button = event.currentTarget.querySelector('button[type=submit]');
    button.disabled = true;
    status(root, 'Saving legal details…');
    const { error: saveError } = await supabase.rpc('save_freelancer_legal_details', { p_details: details });
    button.disabled = false;
    if (saveError) { status(root, agreementError(saveError, 'Your legal details could not be saved. Try again.'), 'error'); return; }
    notice = ['Legal details saved. Agreements you accept from now on will use them.', 'success'];
    await renderFreelancerLegalPage(context, { shell, bindRoutes, status });
  });
}
