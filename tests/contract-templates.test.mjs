import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  AGREE_LABEL,
  AGREEMENT_DISCLAIMER,
  MERGE_FIELD_KEYS,
  SAMPLE_MERGE_VALUES,
  agreementDocumentMarkup,
  agreementHtml,
  byteLength,
  renderMergeFields,
  templateDeleteState,
  templateUsageLabel,
  unknownMergeFields,
  validateTemplateDraft,
} from "../public/goworkora/features/contracts/agreements.js";
import { matchRoute } from "../public/goworkora/routing/site-routes.js";

const text = (path) => readFile(new URL(path, import.meta.url), "utf8");
const MIGRATION = "../supabase/migrations/20261201100000_contract_templates.sql";

test("merge fields render in one pass and leave unknown or unfilled fields alone", () => {
  const body = "Between {{client.legal_name}} and {{ freelancer.legal_name }} for {{contract.total}}. {{nope.field}}";
  const out = renderMergeFields(body, { "client.legal_name": "Acme {{freelancer.legal_name}}", "contract.total": "USD 1,500.00" });
  // A value is never scanned again, so it cannot pull in another field.
  assert.equal(out, "Between Acme {{freelancer.legal_name}} and {{ freelancer.legal_name }} for USD 1,500.00. {{nope.field}}");
  assert.equal(renderMergeFields("$& $1 {{task.title}}", { "task.title": "$& $' $1" }), "$& $1 $& $' $1", "replacement patterns are literal");
  assert.equal(renderMergeFields(null, {}), "");
  // Every field has a sample, so the editor preview fills everything.
  assert.equal(unknownMergeFields(renderMergeFields(MERGE_FIELD_KEYS.map((key) => `{{${key}}}`).join(" "), SAMPLE_MERGE_VALUES)).length, 0);
  assert.doesNotMatch(renderMergeFields(MERGE_FIELD_KEYS.map((key) => `{{${key}}}`).join(" "), SAMPLE_MERGE_VALUES), /\{\{/);
});

test("unknown merge fields are flagged, including wrong case and empty braces", () => {
  assert.deepEqual(unknownMergeFields("{{client.legal_name}} {{ client.legal_nam }} {{Client.Legal_Name}} {{}} {{client.legal_nam}}"), ["", "Client.Legal_Name", "client.legal_nam"]);
  assert.deepEqual(unknownMergeFields("{{\n  task.title\t}}"), [], "whitespace inside the braces is trimmed");
  assert.deepEqual(unknownMergeFields("{ {not a field} } and {single}"), []);
  const errors = validateTemplateDraft({ name: "A", description: "", body: "Hello {{x.y}}" });
  assert.ok(errors.some((error) => /name/.test(error)));
  assert.ok(errors.some((error) => /Unknown merge fields: \{\{x\.y\}\}/.test(error)));
  assert.deepEqual(validateTemplateDraft({ name: "Mine", body: "# Title\n\n1.1 {{client.legal_name}}" }), []);
  assert.ok(validateTemplateDraft({ name: "Big", body: "é".repeat(51201) }).some((error) => /100 KB/.test(error)), "the limit counts UTF-8 bytes");
  assert.equal(byteLength("é"), 2);
});

test("agreement text is escaped before any formatting is applied", () => {
  const html = agreementHtml('# Title <img src=x onerror=alert(1)>\n\n## 2. Scope\n\n2.1 The **Freelancer** will <script>alert(1)</script> work.\n\n- item "one" & <b>two</b>\n- {{client.legal_name}}\n\nPlain [link](javascript:alert(1)) text\nsecond line');
  assert.doesNotMatch(html, /<script|<img|<b>|onerror=alert\(1\)>/);
  assert.match(html, /<h2>Title &lt;img src=x onerror=alert\(1\)&gt;<\/h2>/);
  assert.match(html, /<h3>2\. Scope<\/h3>/);
  assert.match(html, /<p class="ag-clause"><span class="ag-num">2\.1<\/span> The <strong>Freelancer<\/strong> will &lt;script&gt;/);
  assert.match(html, /<ul><li>item &quot;one&quot; &amp; &lt;b&gt;two&lt;\/b&gt;<\/li><li><mark class="ag-field">\{\{client\.legal_name\}\}<\/mark><\/li><\/ul>/);
  assert.match(html, /<p>Plain \[link\]\(javascript:alert\(1\)\) text<br>second line<\/p>/);
  assert.doesNotMatch(agreementHtml("{{a}}", { highlightFields: false }), /<mark/);
  const doc = agreementDocumentMarkup({ body: "1. <x>", template_name: "<T>", template_version: 2, accepted_at: "2026-12-01T00:00:00Z", sha256: "a".repeat(64), sent_by: "<s>", accepted_by: "F", client_party: { legal_name: "<c>" }, freelancer_party: { legal_name: "F", tax_id: "Not provided" } }, { printable: true });
  assert.doesNotMatch(doc, /<x>|<T>|<s>|<c>/);
  assert.match(doc, /data-ag-print/);
  assert.match(doc, /SHA-256 of this text/);
  assert.doesNotMatch(doc, /Not provided/, "missing party details are left out of the signature block");
});

test("delete is refused for templates in use; archive is offered with the count", () => {
  assert.deepEqual(templateDeleteState({ usage: { pending_offers: 0, active_contracts: 0, finished: 3 } }), { canDelete: true, reason: "" });
  assert.deepEqual(templateDeleteState({ usage: { pending_offers: 0, active_contracts: 2 } }), { canDelete: false, reason: "Used by 2 active contracts" });
  assert.deepEqual(templateDeleteState({ usage: { pending_offers: 1, active_contracts: 1 } }), { canDelete: false, reason: "Used by 1 active contract and 1 pending offer" });
  assert.equal(templateDeleteState({ is_system: true }).canDelete, false);
  assert.equal(templateUsageLabel({ usage: { finished: 1 } }), "Not in use · 1 finished agreement");
  assert.equal(templateUsageLabel({ usage: {} }), "Not used yet");
  assert.match(AGREEMENT_DISCLAIMER, /starting point, not legal advice\. Have a lawyer review it for your situation\./);
  assert.equal(AGREE_LABEL, "I have read and agree to this agreement");
});

test("the migration keeps the merge field list, RLS and the in-use rule in the database", async () => {
  const sql = await text(MIGRATION);
  const keys = sql.match(/create or replace function public\.agreement_merge_field_keys\(\)[\s\S]*?\]::text\[\]/)[0].match(/'([a-z_.]+)'/g).map((item) => item.slice(1, -1));
  assert.deepEqual([...keys].sort(), [...MERGE_FIELD_KEYS].sort(), "SQL and JS merge field lists match");
  for (const table of ["client_legal_details", "freelancer_legal_details", "contract_templates", "contract_agreements"]) {
    assert.match(sql, new RegExp(`alter table public\\.${table} force row level security`));
    assert.match(sql, new RegExp(`create trigger zz_guard_admin_view_session after insert or update or delete on public\\.${table}`));
  }
  assert.match(sql, /revoke all on public\.client_legal_details, public\.freelancer_legal_details, public\.contract_templates, public\.contract_agreements from public, anon, authenticated;\ngrant select on/);
  // Every security definer function pins its search path.
  const definers = sql.match(/security definer\n(?:set search_path = ''|[^\n]*)/g);
  assert.ok(definers.length > 20);
  for (const definer of definers) assert.match(definer, /security definer\nset search_path = ''/);
  // Re-runnable.
  assert.doesNotMatch(sql, /create table public\.|create index (?!if not exists)|create policy (?![a-z_]+ on)/);
  assert.equal((sql.match(/create policy/g) || []).length, (sql.match(/drop policy if exists/g) || []).length);
  assert.match(sql, /on conflict \(system_key\) do update/);
  // Limits.
  assert.match(sql, /octet_length\(body\) between 1 and 102400/);
  assert.match(sql, /if account_count >= 50 then/);
  // In use: pending offers and unfinished contracts; enforced by a trigger too.
  assert.match(sql, /'pending_offers', count\(\*\) filter \(where offer\.status = 'pending'\)/);
  assert.match(sql, /contract\.status in \('pending_funding', 'active', 'paused', 'disputed'\)/);
  assert.match(sql, /create trigger guard_contract_templates before insert or update or delete on public\.contract_templates/);
  assert.match(sql, /This template is in use and cannot be deleted\. Archive it instead\./);
  assert.match(sql, /raise exception 'Used by %\. Archive it instead/);
  // Snapshot: immutable once signed, template deletion only clears the id.
  assert.match(sql, /template_id uuid references public\.contract_templates\(id\) on delete set null/);
  assert.match(sql, /A signed agreement cannot be changed/);
  // Acceptance is atomic with the offer and checks the hash the freelancer read.
  const respond = sql.slice(sql.indexOf("create or replace function public.respond_to_proposal_offer("));
  assert.match(respond, /p_agreement_sha256 text default null/);
  assert.ok(respond.indexOf("The agreement changed since you opened it") < respond.indexOf("update public.proposal_offers set status = 'accepted'"));
  assert.ok(respond.indexOf("create_contract_atomically") < respond.indexOf("accepted_at = now(), contract_id = new_contract_id"));
  assert.match(sql, /drop function if exists public\.respond_to_proposal_offer\(uuid, text\);/);
  assert.match(sql, /drop function if exists public\.send_proposal_offer\(uuid, bigint, bigint, text, text\);/);
  assert.match(sql, /grant execute on function public\.send_proposal_offer\(uuid, bigint, bigint, text, text, uuid, text\) to authenticated;/);
  // Company roles: owners/admins edit; hiring managers read and pick.
  assert.match(sql, /case when p_edit then array\['owner', 'admin'\]::text\[\] else array\['owner', 'admin', 'hiring_manager'\]::text\[\] end/);
  // Administrators read through a permission-checked function only.
  assert.match(sql, /admin_has_permission\('trust\.read'\) or public\.admin_has_permission\('marketplace\.read'\)/);
  assert.match(sql, /not \(select public\.is_admin\(\)\)/);
  // The standard agreement covers every required topic and stays consistent with the platform terms.
  const standard = sql.slice(sql.indexOf("$template$"), sql.lastIndexOf("$template$"));
  for (const heading of ["Parties", "Services and scope", "Deliverables", "Price and payment", "Timeline", "Change requests", "Revisions and acceptance", "Intellectual property", "Confidentiality", "Data protection", "Independent contractor", "Warranties", "Limitation of liability", "Termination", "Disputes", "Working through GoWorkora", "Notices", "Entire agreement and precedence", "Signatures and acceptance"]) {
    assert.match(standard, new RegExp(`## \\d+\\. ${heading}\\n`), heading);
  }
  assert.deepEqual(unknownMergeFields(standard.replace("$template$", "")), []);
  assert.match(standard, /\{\{auto_release_days\}\}/);
  assert.match(standard, /Terms of Service[\s\S]*prevail/);
  assert.match(standard, /neither party will ask for, make or accept payment outside GoWorkora/);
  const terms = await text("../public/goworkora/pages/legal-content.js");
  assert.match(terms, /GoWorkora is not a party to it, is not the employer of any freelancer/);
  assert.match(standard, /GoWorkora is not a party to this agreement and is not the employer of the Freelancer/);
});

test("settings, routes, offer flow, contract page, admin and mobile use the agreements", async () => {
  const [accountPages, main, settings, offer, jobs, contracts, aiTrust, chrome, index, mobileApi, mobileScreen] = await Promise.all([
    text("../public/goworkora/pages/account-pages.js"),
    text("../public/goworkora/main.js"),
    text("../public/goworkora/features/contracts/agreement-settings.js"),
    text("../public/goworkora/features/contracts/offer-agreement.js"),
    text("../public/goworkora/features/jobs/experience.js"),
    text("../public/goworkora/features/contracts/experience.js"),
    text("../public/goworkora/features/admin-control/ai-trust.js"),
    text("../public/goworkora/shared/client-chrome.js"),
    text("../public/goworkora/index.html"),
    text("../mobile/src/api/proposals.ts"),
    text("../mobile/src/features/freelancer/screens/ProposalDetailScreen.tsx"),
  ]);
  assert.deepEqual(matchRoute("/app/settings/contracts")?.roles, ["client"]);
  assert.deepEqual(matchRoute("/app/settings/legal")?.roles, ["freelancer"]);
  assert.match(main, /'\/app\/settings\/contracts','\/app\/settings\/legal'/);
  assert.match(accountPages, /renderContractSettingsPage\(context, \{ shell, bindRoutes, status \}\)/);
  assert.match(chrome, /\["Contract templates", "\/app\/settings\/contracts", "contracts"\]/);
  assert.match(index, /styles\/features\/agreements\.css\?v=fl-pages-20261129/);
  for (const rpc of ["get_contract_settings", "save_client_legal_details", "save_contract_template", "duplicate_contract_template", "set_default_contract_template", "set_contract_template_archived", "delete_contract_template", "save_freelancer_legal_details"]) assert.match(settings, new RegExp(`'${rpc}'`), rpc);
  assert.match(settings, /createUnsavedGuard/);
  assert.match(settings, /Archive instead/);
  for (const rpc of ["list_offer_templates", "preview_offer_agreement", "get_offer_agreement"]) assert.match(offer, new RegExp(`'${rpc}'`), rpc);
  assert.match(offer, /No written agreement — platform terms only/);
  assert.match(jobs, /p_template_id:agreement\.templateId,p_agreement_body:agreement\.body/);
  assert.match(jobs, /p_agreement_sha256:accepting\?agreementHash:null/);
  assert.match(contracts, /\['agreement', 'Agreement'\]/);
  assert.match(contracts, /get_contract_agreement/);
  assert.match(aiTrust, /admin_contract_agreement/);
  assert.match(mobileApi, /get_offer_agreement/);
  assert.match(mobileApi, /p_agreement_sha256: decision === "accepted" \? agreementSha256 : null/);
  assert.match(mobileScreen, /<CheckRow label=\{AGREE_LABEL\}/);
  assert.match(mobileScreen, /disabled=\{!agreed\}/);
});
