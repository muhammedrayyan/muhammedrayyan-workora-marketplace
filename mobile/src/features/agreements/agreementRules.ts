// Written agreements on mobile: the offer template picker's rules and the
// legal details forms. Mirrors the website (features/contracts/agreements.js,
// offer-agreement.js, agreement-settings.js). The database stays the
// authority (supabase/migrations/20261201100000_contract_templates.sql): it
// fills merge fields, refuses unknown ones and stores the signed text.

import { taskWording } from "@/utils/taskWording";

/** Merge fields: keep in step with agreement_merge_field_keys() in the migration. */
export const MERGE_FIELDS = Object.freeze([
  { key: "client.legal_name", group: "Client", label: "Legal name" },
  { key: "client.entity_type", group: "Client", label: "Entity type" },
  { key: "client.registration_number", group: "Client", label: "Registration number" },
  { key: "client.tax_id", group: "Client", label: "Tax ID" },
  { key: "client.address", group: "Client", label: "Registered address" },
  { key: "client.country", group: "Client", label: "Country" },
  { key: "client.signatory_name", group: "Client", label: "Signatory name" },
  { key: "client.signatory_title", group: "Client", label: "Signatory title" },
  { key: "client.notices_email", group: "Client", label: "Email for legal notices" },
  { key: "client.display_name", group: "Client", label: "Display name" },
  { key: "freelancer.legal_name", group: "Freelancer", label: "Legal name" },
  { key: "freelancer.business_name", group: "Freelancer", label: "Business name" },
  { key: "freelancer.tax_id", group: "Freelancer", label: "Tax ID" },
  { key: "freelancer.address", group: "Freelancer", label: "Address" },
  { key: "freelancer.country", group: "Freelancer", label: "Country" },
  { key: "freelancer.display_name", group: "Freelancer", label: "Display name" },
  { key: "contract.title", group: "Contract", label: "Contract title" },
  { key: "contract.type", group: "Contract", label: "Contract type" },
  { key: "contract.total", group: "Contract", label: "Total price" },
  { key: "contract.currency", group: "Contract", label: "Currency" },
  { key: "contract.start_date", group: "Contract", label: "Start date" },
  { key: "contract.duration", group: "Contract", label: "Expected duration" },
  { key: "task.title", group: "Task", label: "Task title" },
  { key: "task.description", group: "Task", label: "Task description" },
  { key: "task.deliverables", group: "Task", label: "Deliverables" },
  { key: "task.done_means", group: "Task", label: "Done means" },
  { key: "milestones.table", group: "Payment", label: "Milestones" },
  { key: "auto_release_days", group: "Payment", label: "Automatic release period" },
  { key: "platform.fee", group: "Payment", label: "GoWorkora fee" },
  { key: "governing_law", group: "Legal", label: "Governing law" },
  { key: "effective_date", group: "Legal", label: "Agreement date" },
] as const);

export const MERGE_FIELD_KEYS: readonly string[] = MERGE_FIELDS.map((field) => field.key);
const KNOWN = new Set(MERGE_FIELD_KEYS);

export const MAX_AGREEMENT_BYTES = 102400;
export const AGREEMENT_DISCLAIMER = "This template is a starting point, not legal advice. Have a lawyer review it for your situation.";
export const NO_AGREEMENT = "none";

/** Every {{...}} whose trimmed contents is not a known merge field, sorted and unique (agreement_unknown_fields in SQL). */
export function unknownMergeFields(body: string | null | undefined): string[] {
  const unknown = new Set<string>();
  for (const match of String(body ?? "").matchAll(/\{\{([^{}]*)\}\}/g)) {
    const inner = (match[1] ?? "").trim();
    if (!KNOWN.has(inner)) unknown.add(inner);
  }
  return [...unknown].sort();
}

export const unknownFieldsText = (fields: string[]) => fields.map((item) => `{{${item}}}`).join(", ");

/** UTF-8 size, the unit of the 100 KB limit. */
export function byteLength(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Field picker rows: "Client · Legal name". */
export const MERGE_FIELD_OPTIONS = MERGE_FIELDS.map((field) => ({ value: field.key, label: `${field.group} · ${field.label}` }));

/** Puts `insert` in place of the selected range and returns the new text and caret. */
export function insertAtSelection(text: string, insert: string, selection: { start: number; end: number } | null): { text: string; caret: number } {
  const start = Math.max(0, Math.min(selection?.start ?? text.length, text.length));
  const end = Math.max(start, Math.min(selection?.end ?? start, text.length));
  return { text: text.slice(0, start) + insert + text.slice(end), caret: start + insert.length };
}

// ---------------------------------------------------------------------------
// Offer template picker (website mountOfferAgreementPicker)

export type OfferTemplate = { id: string; name: string; version: number; is_system: boolean; body: string; description?: string | null };
export type OfferTemplateList = { default_template_id: string | null; can_edit_templates: boolean; templates: OfferTemplate[] };

/** Picker rows: the account's templates (default marked) and "No written agreement" last. */
export function offerTemplateOptions(list: OfferTemplateList): { value: string; label: string }[] {
  return [
    ...list.templates.map((item) => ({
      value: item.id,
      label: `${item.name}${item.is_system ? " (GoWorkora standard)" : ""}${item.id === list.default_template_id ? " · default" : ""}`,
    })),
    { value: NO_AGREEMENT, label: "No written agreement — platform terms only" },
  ];
}

/** The preselected choice: the default template when it is still listed, else the first one, else none. */
export function initialTemplateChoice(list: OfferTemplateList): string {
  if (list.default_template_id && list.templates.some((item) => item.id === list.default_template_id)) return list.default_template_id;
  return list.templates[0]?.id ?? NO_AGREEMENT;
}

/** One line under the picker saying what the freelancer will get. */
export function templateNote(template: OfferTemplate | null, edited: boolean): string {
  if (!template) return "The freelancer accepts the offer on GoWorkora’s Terms of Service only. No written agreement is attached.";
  return `${template.is_system ? "GoWorkora standard agreement" : "Your template"} · version ${template.version}${edited ? " · edited for this offer" : ""}. The freelancer must read and agree to it before accepting.`;
}

/** The one-off body to send: null when the text matches the saved template. */
export function editedBodyFor(text: string, template: OfferTemplate | null): string | null {
  return template && text !== template.body ? text : null;
}

/** What send_proposal_offer gets. Throws a plain message when the edited text cannot be sent. */
export function offerAgreementSelection(template: OfferTemplate | null, edited: string | null): { templateId: string | null; body: string | null } {
  if (!template) return { templateId: null, body: null };
  if (edited !== null) {
    const unknown = unknownMergeFields(edited);
    if (unknown.length) throw new Error(`Fix the unknown merge fields in the agreement first: ${unknownFieldsText(unknown)}.`);
    if (!edited.trim()) throw new Error("The agreement text is empty. Undo your edits or choose “No written agreement”.");
    if (byteLength(edited) > MAX_AGREEMENT_BYTES) throw new Error("The agreement text is longer than 100 KB. Shorten it before sending.");
  }
  return { templateId: template.id, body: edited };
}

// Written-agreement messages come from the database in plain words; screens show them as they are.
const AGREEMENT_PASSTHROUGH =
  /unknown merge fields|read the agreement|agreement changed since|choose one of your active templates|choose the template this agreement|agreement text is|tick .i have read and agree|fix the unknown merge fields|legal details cannot contain|only the account owner or a company administrator/i;

export function agreementPassthrough(message: string): string | null {
  if (!AGREEMENT_PASSTHROUGH.test(message)) return null;
  const text = taskWording(message);
  return text.length <= 400 ? text : `${text.slice(0, 397)}…`;
}

// ---------------------------------------------------------------------------
// Legal details (website renderFreelancerLegalPage / legalFormMarkup)

export const ENTITY_TYPES = Object.freeze([
  { value: "", label: "Not specified" },
  { value: "individual", label: "Individual" },
  { value: "sole_trader", label: "Sole trader" },
  { value: "company", label: "Company" },
  { value: "partnership", label: "Partnership" },
  { value: "non_profit", label: "Non-profit organisation" },
  { value: "other", label: "Other" },
]);

export const FREELANCER_LEGAL_KEYS = ["legal_name", "business_name", "tax_id", "address", "country_code"] as const;
export const CLIENT_LEGAL_KEYS = [
  "legal_name",
  "entity_type",
  "registration_number",
  "tax_id",
  "registered_address",
  "country_code",
  "region",
  "governing_law",
  "signatory_name",
  "signatory_title",
  "notices_email",
] as const;

export type FreelancerLegalDetails = Record<(typeof FREELANCER_LEGAL_KEYS)[number], string>;
export type ClientLegalDetails = Record<(typeof CLIENT_LEGAL_KEYS)[number], string>;

/** Same limits as the table's check constraints. */
export const LEGAL_MAX_LENGTH: Record<string, number> = {
  legal_name: 200,
  business_name: 200,
  entity_type: 40,
  registration_number: 80,
  tax_id: 80,
  address: 500,
  registered_address: 500,
  country_code: 2,
  region: 120,
  governing_law: 200,
  signatory_name: 120,
  signatory_title: 120,
  notices_email: 254,
};

/** Every key present, as a trimmed string (null and missing become ""). */
export function legalForm<K extends string>(keys: readonly K[], row: Partial<Record<string, unknown>> | null | undefined): Record<K, string> {
  return Object.fromEntries(keys.map((key) => [key, String(row?.[key] ?? "").trim()])) as Record<K, string>;
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** The first problem that stops legal details being saved, or null. */
export function legalDetailsError(details: Record<string, string>): string | null {
  const values = Object.entries(details);
  if (values.some(([, value]) => value.includes("{{") || value.includes("}}"))) return "Legal details cannot contain {{ or }}.";
  const tooLong = values.find(([key, value]) => value.trim().length > (LEGAL_MAX_LENGTH[key] ?? 500));
  if (tooLong) return `Shorten “${legalFieldLabel(tooLong[0])}” to ${LEGAL_MAX_LENGTH[tooLong[0]] ?? 500} characters or fewer.`;
  if (details.notices_email && !EMAIL.test(details.notices_email.trim())) return "Enter a valid email for legal notices.";
  return null;
}

const LABELS: Record<string, string> = {
  legal_name: "Legal name",
  business_name: "Business name",
  entity_type: "Entity type",
  registration_number: "Registration number",
  tax_id: "Tax ID",
  address: "Address",
  registered_address: "Registered address",
  country_code: "Country",
  region: "State or region",
  governing_law: "Governing law",
  signatory_name: "Authorised signatory",
  signatory_title: "Signatory title",
  notices_email: "Email for legal notices",
};

export const legalFieldLabel = (key: string) => LABELS[key] ?? key;

/** Plain message for a failed legal details load or save. */
export function legalDetailsErrorMessage(error: unknown, fallback: string): string {
  const message = String((error as { message?: unknown } | null)?.message ?? error ?? "");
  if (/view of the account|workora_view_only/i.test(message)) return "This is a read-only view. Changes are disabled while an administrator is viewing the account.";
  if (/company role cannot view contract templates/i.test(message)) return "Your company role does not include agreements. Ask a company owner or administrator for access.";
  const passthrough = agreementPassthrough(message);
  if (passthrough) return passthrough;
  if (/network|fetch|timed out|timeout|offline/i.test(message)) return "The connection was interrupted. Check your internet connection and try again.";
  if (/permission|not authorized|42501|account is required/i.test(message)) return "Your account cannot make that change.";
  return fallback;
}
