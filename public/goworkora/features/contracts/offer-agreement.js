// The written agreement in the hiring flow: the client picks a template (or
// "No written agreement"), previews it filled in for this offer and can edit
// it for this offer only; the freelancer reads it and ticks "I have read and
// agree" before accepting. The database fills the merge fields, stores the
// snapshot and checks the SHA-256 the freelancer read (send_proposal_offer,
// get_offer_agreement, respond_to_proposal_offer).
import {
  AGREE_LABEL,
  AGREEMENT_DISCLAIMER,
  agreementDocumentMarkup,
  agreementError,
  agreementHtml,
  bindAgreementPrint,
  escapeHtml as esc,
  insertAtCursor,
  mergeFieldOptions,
  unknownMergeFields,
} from './agreements.js?v=fl-pages-20261129';

export const NO_AGREEMENT = 'none';

/** Placeholder inside the offer form; mountOfferAgreementPicker fills it. */
export function offerAgreementSlotMarkup() {
  return '<div class="ag-offer" id="ag-offer-slot" data-guard-ignore><p class="ag-offer-note">Loading agreement templates…</p></div>';
}

/** The agreement attached to an offer, or null (no agreement or not allowed). */
export async function loadOfferAgreement(supabase, offerId) {
  if (!offerId) return null;
  const { data, error } = await supabase.rpc('get_offer_agreement', { p_offer_id: offerId });
  return error ? null : data || null;
}

/** Offer panel content for a loaded agreement. Freelancers get the agree checkbox while the offer is pending. */
// Said next to "I agree" so the fee is never a surprise after accepting.
export const OFFER_FEE_NOTE = 'GoWorkora keeps 10% of each payment released to you. For example, a $1,000 milestone pays you $900.';

export function offerAgreementPanelMarkup(agreement, { isClient, pending }) {
  if (!agreement) return '';
  if (!isClient && pending) {
    return `<div class="ag-accept">${agreementDocumentMarkup(agreement, { heading: 'Agreement for this offer', id: 'ag-offer-document', printable: true })}<p class="ag-offer-note">Your legal details from Settings → Legal details are filled in above. The client sees them only if you accept. <a href="/app/settings/legal" data-route="/app/settings/legal">Update your legal details</a></p><p class="ag-offer-fee"><strong>Service fee:</strong> ${esc(OFFER_FEE_NOTE)}</p><label class="ag-agree"><input type="checkbox" id="ag-agree" data-agreement-hash="${esc(agreement.sha256 || '')}"> ${esc(AGREE_LABEL)}</label></div>`;
  }
  return `<div class="ag-accept">${agreementDocumentMarkup(agreement, { heading: agreement.accepted_at ? 'Signed agreement' : 'Agreement sent with this offer', id: 'ag-offer-document', printable: Boolean(agreement.accepted_at) })}${isClient && pending ? '<p class="ag-offer-note">Freelancer details are filled in from their legal details when they accept.</p>' : ''}</div>`;
}

/** Accept buttons stay disabled until the freelancer ticks the agreement box. */
export function bindOfferAgreementPanel(root) {
  bindAgreementPrint(root);
  const box = root.querySelector('#ag-agree');
  if (!box) return;
  const accept = root.querySelector('[data-offer-response="accepted"]');
  const sync = () => {
    if (!accept) return;
    accept.disabled = !box.checked;
    accept.title = box.checked ? '' : 'Tick “I have read and agree to this agreement” first';
  };
  box.addEventListener('change', sync);
  sync();
}

/** The SHA-256 the freelancer agreed to, or null when there is no agreement. Throws when the box is unticked. */
export function agreedHash(root) {
  const box = root.querySelector('#ag-agree');
  if (!box) return null;
  if (!box.checked) throw new Error('Tick “I have read and agree to this agreement” before accepting.');
  return box.dataset.agreementHash || null;
}

/**
 * Template picker, preview and one-off edits inside the client's offer form.
 * getOffer() returns { rateMinor, budgetMinor, duration } for the preview.
 * Returns { selection() } -> { templateId, body } or throws with a message.
 */
export async function mountOfferAgreementPicker({ supabase, proposalId, container, getOffer }) {
  if (!container) return { selection: () => ({ templateId: null, body: null }) };
  const { data, error } = await supabase.rpc('list_offer_templates', { p_proposal_id: proposalId });
  if (error || !data) {
    container.innerHTML = '<p class="ag-offer-note">Agreement templates could not be loaded. The offer will use the platform terms only.</p>';
    return { selection: () => ({ templateId: null, body: null }) };
  }
  const templates = data.templates || [];
  const byId = new Map(templates.map((item) => [item.id, item]));
  let edited = null; // one-off body for this offer, or null to use the template as saved
  let previewTimer = null;
  container.innerHTML = `<header><span>Written agreement</span><h4>Agreement for this offer</h4></header>
    <label><span>Template</span><select id="ag-template">${templates.map((item) => `<option value="${esc(item.id)}" ${item.id === data.default_template_id ? 'selected' : ''}>${esc(item.name)}${item.is_system ? ' (GoWorkora standard)' : ''}${item.id === data.default_template_id ? ' · default' : ''}</option>`).join('')}<option value="${NO_AGREEMENT}">No written agreement — platform terms only</option></select></label>
    <p class="ag-offer-note" id="ag-template-note"></p>
    <div class="ag-offer-actions"><button type="button" id="ag-preview-toggle" aria-expanded="false" aria-controls="ag-preview">Preview the filled agreement</button><button type="button" id="ag-edit-toggle" aria-expanded="false" aria-controls="ag-edit">Edit for this offer</button></div>
    <div id="ag-edit" hidden><label><span>Agreement text for this offer only</span><select id="ag-field-picker">${mergeFieldOptions()}</select><textarea id="ag-edit-body" rows="14" spellcheck="true"></textarea></label><p class="ag-offer-note">Changes here apply to this offer only. Your saved template stays as it is. <button type="button" id="ag-edit-reset" class="ag-linkish">Undo my edits</button></p><div id="ag-edit-unknown" class="ct-unknown" role="alert" hidden></div></div>
    <div id="ag-preview" hidden><article class="ag-doc" aria-live="polite"><p>Preparing preview…</p></article></div>
    <p class="ag-offer-note">${esc(AGREEMENT_DISCLAIMER)} ${data.can_edit_templates ? '<a href="/app/settings/contracts" data-route="/app/settings/contracts">Manage templates</a>' : ''}</p>`;
  const select = container.querySelector('#ag-template');
  const note = container.querySelector('#ag-template-note');
  const previewBox = container.querySelector('#ag-preview');
  const previewToggle = container.querySelector('#ag-preview-toggle');
  const editBox = container.querySelector('#ag-edit');
  const editToggle = container.querySelector('#ag-edit-toggle');
  const editBody = container.querySelector('#ag-edit-body');
  const unknownBox = container.querySelector('#ag-edit-unknown');
  const current = () => byId.get(select.value) || null;
  const syncNote = () => {
    const template = current();
    const none = !template;
    container.querySelector('.ag-offer-actions').hidden = none;
    if (none) { previewBox.hidden = true; editBox.hidden = true; }
    note.textContent = none
      ? 'The freelancer accepts the offer on GoWorkora’s Terms of Service only. No written agreement is attached.'
      : `${template.is_system ? 'GoWorkora standard agreement' : 'Your template'} · version ${template.version}${edited !== null ? ' · edited for this offer' : ''}. The freelancer must read and agree to it before accepting.`;
  };
  const refreshPreview = async () => {
    const template = current();
    if (!template || previewBox.hidden) return;
    const offer = getOffer();
    const article = previewBox.querySelector('.ag-doc');
    const result = await supabase.rpc('preview_offer_agreement', {
      p_proposal_id: proposalId, p_template_id: template.id, p_body: edited,
      p_offered_rate_minor: offer.rateMinor ?? null, p_offered_budget_minor: offer.budgetMinor ?? null,
      p_estimated_duration: offer.duration || null,
    });
    if (result.error) { article.innerHTML = `<p>${esc(agreementError(result.error, 'The preview could not be prepared.'))}</p>`; return; }
    article.innerHTML = agreementHtml(result.data?.body || '');
  };
  const schedulePreview = () => { clearTimeout(previewTimer); previewTimer = setTimeout(() => { void refreshPreview(); }, 350); };
  const syncUnknown = () => {
    const unknown = edited === null ? [] : unknownMergeFields(edited);
    unknownBox.hidden = !unknown.length;
    unknownBox.textContent = unknown.length ? `Unknown merge fields: ${unknown.map((item) => `{{${item}}}`).join(', ')}` : '';
  };
  select.addEventListener('change', () => {
    edited = null;
    editBody.value = current()?.body || '';
    syncUnknown(); syncNote(); schedulePreview();
  });
  previewToggle.addEventListener('click', () => {
    previewBox.hidden = !previewBox.hidden;
    previewToggle.setAttribute('aria-expanded', String(!previewBox.hidden));
    previewToggle.textContent = previewBox.hidden ? 'Preview the filled agreement' : 'Hide the preview';
    void refreshPreview();
  });
  editToggle.addEventListener('click', () => {
    editBox.hidden = !editBox.hidden;
    editToggle.setAttribute('aria-expanded', String(!editBox.hidden));
    if (!editBox.hidden && !editBody.value) editBody.value = edited ?? current()?.body ?? '';
    if (!editBox.hidden) editBody.focus();
  });
  editBody.addEventListener('input', () => {
    edited = editBody.value === (current()?.body ?? '') ? null : editBody.value;
    syncUnknown(); syncNote(); schedulePreview();
  });
  container.querySelector('#ag-field-picker').addEventListener('change', (event) => {
    if (!event.target.value) return;
    insertAtCursor(editBody, `{{${event.target.value}}}`);
    event.target.value = '';
  });
  container.querySelector('#ag-edit-reset').addEventListener('click', () => {
    edited = null;
    editBody.value = current()?.body || '';
    syncUnknown(); syncNote(); schedulePreview();
  });
  container.closest('form')?.addEventListener('input', (event) => { if (!container.contains(event.target)) schedulePreview(); });
  syncNote();
  return {
    selection() {
      const template = current();
      if (!template) return { templateId: null, body: null };
      if (edited !== null) {
        const unknown = unknownMergeFields(edited);
        if (unknown.length) throw new Error(`Fix the unknown merge fields in the agreement first: ${unknown.map((item) => `{{${item}}}`).join(', ')}.`);
        if (!edited.trim()) throw new Error('The agreement text is empty. Undo your edits or choose “No written agreement”.');
      }
      return { templateId: template.id, body: edited };
    },
  };
}
