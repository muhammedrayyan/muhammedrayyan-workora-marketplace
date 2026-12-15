// Written agreements between a client and a freelancer: merge fields, the
// safe renderer for agreement text, and the shared agreement document view.
//
// The database is the authority (supabase/migrations/20261201100000_contract_templates.sql):
// it fills merge fields when an offer is sent and when the freelancer accepts,
// refuses unknown fields and stores the signed text with its SHA-256. The
// helpers here mirror its rules for the template editor's live preview and
// for showing agreements. Agreement text is written by members, so it is
// always escaped before any formatting is applied.
import { taskWording } from '../../shared/server-text.js?v=fl-pages-20261129';

/** Merge fields: keep in step with agreement_merge_field_keys() in the migration. */
export const MERGE_FIELDS = Object.freeze([
  { key: 'client.legal_name', group: 'Client', label: 'Legal name', sample: 'Harbourline Studio Pty Ltd' },
  { key: 'client.entity_type', group: 'Client', label: 'Entity type', sample: 'Company' },
  { key: 'client.registration_number', group: 'Client', label: 'Registration number', sample: 'ACN 123 456 789' },
  { key: 'client.tax_id', group: 'Client', label: 'Tax ID', sample: 'ABN 12 345 678 901' },
  { key: 'client.address', group: 'Client', label: 'Registered address', sample: '1 Harbour Street, Sydney NSW 2000, New South Wales, Australia' },
  { key: 'client.country', group: 'Client', label: 'Country', sample: 'Australia' },
  { key: 'client.signatory_name', group: 'Client', label: 'Signatory name', sample: 'Clara Client' },
  { key: 'client.signatory_title', group: 'Client', label: 'Signatory title', sample: 'Director' },
  { key: 'client.notices_email', group: 'Client', label: 'Email for legal notices', sample: 'legal@harbourline.example' },
  { key: 'client.display_name', group: 'Client', label: 'Display name', sample: 'Harbourline Studio' },
  { key: 'freelancer.legal_name', group: 'Freelancer', label: 'Legal name', sample: 'Daniel Okafor' },
  { key: 'freelancer.business_name', group: 'Freelancer', label: 'Business name', sample: 'Okafor Design' },
  { key: 'freelancer.tax_id', group: 'Freelancer', label: 'Tax ID', sample: 'ABN 98 765 432 109' },
  { key: 'freelancer.address', group: 'Freelancer', label: 'Address', sample: '22 Queen Street, Melbourne, Australia' },
  { key: 'freelancer.country', group: 'Freelancer', label: 'Country', sample: 'Australia' },
  { key: 'freelancer.display_name', group: 'Freelancer', label: 'Display name', sample: 'Daniel Okafor' },
  { key: 'contract.title', group: 'Contract', label: 'Contract title', sample: 'Brand identity for a harbour café' },
  { key: 'contract.type', group: 'Contract', label: 'Contract type', sample: 'fixed price' },
  { key: 'contract.total', group: 'Contract', label: 'Total price', sample: 'USD 1,500.00' },
  { key: 'contract.currency', group: 'Contract', label: 'Currency', sample: 'USD' },
  { key: 'contract.start_date', group: 'Contract', label: 'Start date', sample: '8 December 2026' },
  { key: 'contract.duration', group: 'Contract', label: 'Expected duration', sample: '3 weeks' },
  { key: 'task.title', group: 'Task', label: 'Task title', sample: 'Brand identity for a harbour café' },
  { key: 'task.description', group: 'Task', label: 'Task description', sample: 'Design a logo and a small brand kit for a new café by the harbour.' },
  { key: 'task.deliverables', group: 'Task', label: 'Deliverables', sample: '- 3 logo concepts: distinct initial directions to choose from\n- Final logo files: SVG, PDF and PNG plus source files' },
  { key: 'task.done_means', group: 'Task', label: 'Done means', sample: '- Every deliverable listed in the task is handed over\n- Final files in SVG, PDF and PNG plus source files' },
  { key: 'milestones.table', group: 'Payment', label: 'Milestones', sample: '- Milestone 1: Initial concepts — USD 600.00 (due about 6 days after work starts)\n- Milestone 2: Final logo and brand pack — USD 900.00 (due about 14 days after work starts)' },
  { key: 'auto_release_days', group: 'Payment', label: 'Automatic release period', sample: '7 days' },
  { key: 'platform.fee', group: 'Payment', label: 'GoWorkora fee', sample: '10% of each released milestone (at least USD 1.00), deducted from the amount paid to the Freelancer' },
  { key: 'governing_law', group: 'Legal', label: 'Governing law', sample: 'New South Wales, Australia' },
  { key: 'effective_date', group: 'Legal', label: 'Agreement date', sample: '1 December 2026' },
].map((field) => Object.freeze(field)));

export const MERGE_FIELD_KEYS = Object.freeze(MERGE_FIELDS.map((field) => field.key));
export const SAMPLE_MERGE_VALUES = Object.freeze(Object.fromEntries(MERGE_FIELDS.map((field) => [field.key, field.sample])));
export const MAX_TEMPLATE_BYTES = 102400;
export const MAX_TEMPLATES = 50;
export const AGREEMENT_DISCLAIMER = 'This template is a starting point, not legal advice. Have a lawyer review it for your situation.';
export const AGREE_LABEL = 'I have read and agree to this agreement';
export const ENTITY_TYPES = Object.freeze([
  ['individual', 'Individual'], ['sole_trader', 'Sole trader'], ['company', 'Company'],
  ['partnership', 'Partnership'], ['non_profit', 'Non-profit organisation'], ['other', 'Other'],
]);

// Same patterns as agreement_render() and agreement_unknown_fields() in SQL.
const TOKEN_PATTERN = /\{\{\s*([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*)\s*\}\}/g;
const ANY_TOKEN_PATTERN = /\{\{([^{}]*)\}\}/g;
const KNOWN = new Set(MERGE_FIELD_KEYS);

/** Every {{...}} whose trimmed contents is not a known merge field, sorted and unique. */
export function unknownMergeFields(body) {
  const unknown = new Set();
  for (const match of String(body ?? '').matchAll(ANY_TOKEN_PATTERN)) {
    const inner = match[1].trim();
    if (!KNOWN.has(inner)) unknown.add(inner);
  }
  return [...unknown].sort();
}

/** Single pass, like the database: values are never scanned again. */
export function renderMergeFields(body, values = {}) {
  return String(body ?? '').replace(TOKEN_PATTERN, (whole, key) => (Object.hasOwn(values, key) ? String(values[key] ?? '') : whole));
}

/** UTF-8 size, the unit of the 100 KB limit. */
export function byteLength(text) {
  return new TextEncoder().encode(String(text ?? '')).length;
}

/** Problems that stop a template being saved. */
export function validateTemplateDraft({ name = '', description = '', body = '' } = {}) {
  const errors = [];
  const cleanName = String(name).trim();
  if (cleanName.length < 2 || cleanName.length > 120) errors.push('Give the template a name (2 to 120 characters).');
  if (String(description).trim().length > 500) errors.push('Keep the description under 500 characters.');
  if (!String(body).trim()) errors.push('The agreement text is empty.');
  if (byteLength(body) > MAX_TEMPLATE_BYTES) errors.push('The agreement text is longer than 100 KB.');
  const unknown = unknownMergeFields(body);
  if (unknown.length) errors.push(`Unknown merge fields: ${unknown.map((item) => `{{${item}}}`).join(', ')}. Use the field picker to insert a field.`);
  return errors;
}

export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

// **bold** inside an already escaped line.
const inline = (escaped) => escaped.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');

/**
 * Agreement text to HTML. Supports "# ", "## " and "### " headings, numbered
 * clauses ("1.", "4.2", "12.3.1") that keep their number, "- " bullets,
 * **bold** and paragraphs. Everything is escaped first, so the text can never
 * add markup, links or scripts. Unfilled {{fields}} are highlighted.
 */
export function agreementHtml(text, { highlightFields = true } = {}) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let list = null;
  let paragraph = [];
  const flushParagraph = () => { if (paragraph.length) { out.push(`<p>${paragraph.join('<br>')}</p>`); paragraph = []; } };
  const flushList = () => { if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; } };
  const format = (line) => {
    let html = inline(escapeHtml(line));
    if (highlightFields) html = html.replace(/\{\{([^{}]*)\}\}/g, '<mark class="ag-field">{{$1}}</mark>');
    return html;
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { flushParagraph(); flushList(); continue; }
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      flushParagraph(); flushList();
      const level = heading[1].length + 1;
      out.push(`<h${level}>${format(heading[2])}</h${level}>`);
      continue;
    }
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      flushParagraph();
      (list ||= []).push(`<li>${format(bullet[1])}</li>`);
      continue;
    }
    const clause = line.match(/^(\d+(?:\.\d+)*\.?)\s+(.*)$/);
    if (clause) {
      flushParagraph(); flushList();
      out.push(`<p class="ag-clause"><span class="ag-num">${escapeHtml(clause[1])}</span> ${format(clause[2])}</p>`);
      continue;
    }
    flushList();
    paragraph.push(format(line.trim()));
  }
  flushParagraph(); flushList();
  return out.join('');
}

/** Why a template can or cannot be deleted. usage: { pending_offers, active_contracts }. */
export function templateDeleteState(template) {
  if (!template || template.is_system) return { canDelete: false, reason: 'The GoWorkora standard agreement is read-only.' };
  const active = Number(template.usage?.active_contracts || 0);
  const pending = Number(template.usage?.pending_offers || 0);
  if (!active && !pending) return { canDelete: true, reason: '' };
  const parts = [];
  if (active) parts.push(`${active} active contract${active === 1 ? '' : 's'}`);
  if (pending) parts.push(`${pending} pending offer${pending === 1 ? '' : 's'}`);
  return { canDelete: false, reason: `Used by ${parts.join(' and ')}` };
}

/** Short usage line for a template card. */
export function templateUsageLabel(template) {
  if (template?.is_system) return 'Read-only · available to every client';
  const { canDelete, reason } = templateDeleteState(template);
  const finished = Number(template?.usage?.finished || 0);
  if (!canDelete) return reason;
  return finished ? `Not in use · ${finished} finished agreement${finished === 1 ? '' : 's'}` : 'Not used yet';
}

/** Insert text at the textarea's caret and keep the caret after it. */
export function insertAtCursor(textarea, text) {
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? start;
  textarea.setRangeText(text, start, end, 'end');
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  textarea.focus();
}

/** <option> groups for the merge-field picker. */
export function mergeFieldOptions() {
  const groups = new Map();
  MERGE_FIELDS.forEach((field) => { if (!groups.has(field.group)) groups.set(field.group, []); groups.get(field.group).push(field); });
  return `<option value="">Insert a field…</option>${[...groups].map(([group, fields]) => `<optgroup label="${escapeHtml(group)}">${fields.map((field) => `<option value="${escapeHtml(field.key)}">${escapeHtml(field.label)} · {{${escapeHtml(field.key)}}}</option>`).join('')}</optgroup>`).join('')}`;
}

const when = (value) => (value ? new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const PARTY_ROWS = {
  client: [['legal_name', 'Name'], ['entity_type', 'Type'], ['registration_number', 'Registration number'], ['tax_id', 'Tax ID'], ['address', 'Address'], ['signatory_name', 'Signed by'], ['signatory_title', 'Title']],
  freelancer: [['legal_name', 'Name'], ['business_name', 'Business name'], ['tax_id', 'Tax ID'], ['address', 'Address']],
};

function partyMarkup(title, party, kind) {
  if (!party) return `<div class="ag-party"><h4>${escapeHtml(title)}</h4><p class="ag-muted">Details are added when the freelancer accepts.</p></div>`;
  const rows = PARTY_ROWS[kind].filter(([key]) => party[key] && party[key] !== 'Not provided');
  return `<div class="ag-party"><h4>${escapeHtml(title)}</h4><dl>${rows.map(([key, label]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(party[key])}</dd></div>`).join('')}</dl></div>`;
}

/**
 * The agreement document with its acceptance record. agreement is the JSON
 * from get_offer_agreement / get_contract_agreement / admin_contract_agreement.
 * options.printable adds the Print / Save as PDF button.
 */
export function agreementDocumentMarkup(agreement, { printable = false, heading = 'Agreement', id = 'ag-document' } = {}) {
  if (!agreement) return '';
  const signed = Boolean(agreement.accepted_at);
  const source = `${agreement.template_name} · version ${agreement.template_version}${agreement.edited_for_offer ? ' · edited for this offer' : ''}`;
  const record = signed
    ? `<div class="ag-record" role="note"><strong>Signed on GoWorkora</strong><dl><div><dt>Sent by the client</dt><dd>${escapeHtml(agreement.sent_by || 'Client')} · ${escapeHtml(when(agreement.sent_at))}</dd></div><div><dt>Accepted by the freelancer</dt><dd>${escapeHtml(agreement.accepted_by || 'Freelancer')} · ${escapeHtml(when(agreement.accepted_at))}</dd></div><div><dt>SHA-256 of this text</dt><dd><code class="ag-hash">${escapeHtml(agreement.sha256 || '')}</code></dd></div><div><dt>Template</dt><dd>${escapeHtml(source)}</dd></div></dl></div>`
    : `<div class="ag-record pending" role="note"><strong>${agreement.offer_status === 'pending' ? 'Waiting for the freelancer to accept' : 'Not accepted'}</strong><dl><div><dt>Sent by the client</dt><dd>${escapeHtml(agreement.sent_by || 'Client')} · ${escapeHtml(when(agreement.sent_at))}</dd></div><div><dt>Template</dt><dd>${escapeHtml(source)}</dd></div></dl></div>`;
  const parties = signed ? `<div class="ag-parties">${partyMarkup('Client', agreement.client_party, 'client')}${partyMarkup('Freelancer', agreement.freelancer_party, 'freelancer')}</div>` : '';
  return `<section class="ag-doc-wrap" id="${escapeHtml(id)}" aria-labelledby="${escapeHtml(id)}-title"><header class="ag-doc-head"><div><span>${signed ? 'Signed agreement' : 'Written agreement'}</span><h2 id="${escapeHtml(id)}-title">${escapeHtml(heading)}</h2></div>${printable ? '<button type="button" class="ag-print" data-ag-print>Print / Save as PDF</button>' : ''}</header>${record}<article class="ag-doc">${agreementHtml(agreement.body, { highlightFields: false })}</article>${parties}</section>`;
}

/**
 * Print only the agreement: a copy goes into #ag-print-root at the top of the
 * page and the print styles hide every other part of the page.
 */
export function printAgreement(section) {
  if (!section) return;
  document.querySelector('#ag-print-root')?.remove();
  const holder = document.createElement('div');
  holder.id = 'ag-print-root';
  const copy = section.cloneNode(true);
  copy.removeAttribute('id');
  copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  holder.append(copy);
  document.body.append(holder);
  document.body.classList.add('ag-printing');
  const done = () => { document.body.classList.remove('ag-printing'); holder.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

export function bindAgreementPrint(root) {
  root?.querySelectorAll('[data-ag-print]').forEach((button) => button.addEventListener('click', () => printAgreement(button.closest('.ag-doc-wrap'))));
}

/** Plain messages for the database's agreement errors. */
export function agreementError(error, fallback = 'That did not work. Try again.') {
  const message = String(error?.message || '');
  if (/view of the account|workora_view_only/i.test(message + (error?.hint || ''))) return 'This is a read-only view. Changes are disabled while an administrator is viewing the account.';
  if (/unknown merge fields|used by|cannot be deleted|read-only|up to 50 templates|longer than 100 KB|agreement text is empty|give the template a name|description under|reload to see|agreement changed|read the agreement|choose one of your active templates|choose the template|cannot contain|only the account owner|company role cannot|restore an archived/i.test(message)) return taskWording(message);
  if (/permission|not authorized|42501/i.test(message)) return 'Your account cannot make that change.';
  return fallback;
}
