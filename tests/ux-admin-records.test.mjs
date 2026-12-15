import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  adminControlMarkup,
  contractAgreementBody,
  parseCreditAmount,
  resourceEmptyState,
  resourceHeadline,
} from "../public/goworkora/features/admin-control/experience.js";
import { parseAdminControlRoute } from "../public/goworkora/features/admin-control/workflow.js";
import { renderFoundingSection } from "../public/goworkora/features/admin-control/founding.js";

const esc = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
const context = (permissions) => ({ permissions, role: "super_admin", aal: "aal2", recent_mfa: true });
const markup = (hash, payload, permissions = ["marketplace.read", "marketplace.moderate", "settings.read", "settings.manage", "users.read", "search.use"]) =>
  adminControlMarkup({ route: parseAdminControlRoute(hash), view: { context: context(permissions), payload, triage: null }, esc });

const contract = {
  id: "0fbd17f4-d0c5-43df-9440-3c01df278084", title: "Ferry <b>posters</b>", status: "pending_funding",
  client_user_id: "11111111-1111-4111-8111-111111111111", freelancer_user_id: "22222222-2222-4222-8222-222222222222",
  contract_type: "fixed", currency: "USD", created_at: "2026-11-30T05:11:36Z",
};

test("each record leads with its kind, name and status, and the facts follow", () => {
  const head = resourceHeadline("contracts", contract);
  assert.equal(head.titleField, "title");
  assert.deepEqual(head.status, { field: "status", text: "Pending funding", tone: "warning" });
  assert.ok(!head.facts.includes("title") && !head.facts.includes("status"));
  const payment = resourceHeadline("payments", { transaction_type: "escrow_funding", amount_minor: 30000, currency: "USD", status: "succeeded" });
  assert.equal(payment.titleText, "Escrow funding · $300.00");
  assert.ok(!payment.facts.includes("amount_minor"));
  assert.deepEqual(resourceHeadline("feature-flags", { flag_key: "x", enabled: false }).status, { field: "enabled", text: "Off", tone: "neutral" });

  const html = markup("#admin/contracts", { rows: [contract], total: 107 });
  assert.match(html, /<header class="admin-resource-head">.*<strong class="admin-resource-title">Ferry &lt;b&gt;posters&lt;\/b&gt;<\/strong><span class="admin-status warning">Pending funding<\/span><\/header>/s);
  assert.doesNotMatch(html, /<b>posters/);
  assert.match(html, /Showing 1–1 of 107 contracts/);
  // The agreement panel is on every contract, closed until opened; filtered to one contract it opens.
  assert.match(html, /<details class="admin-agreement-box" data-agreement-contract="0fbd17f4-d0c5-43df-9440-3c01df278084" ><summary>Agreement<\/summary>/);
  assert.match(markup(`#admin/contracts?q=${contract.id}`, { rows: [contract], total: 1 }), /data-agreement-contract="[^"]+" open>/);
});

test("empty lists say whether filters hide records and how to clear them", () => {
  const filtered = resourceEmptyState("contracts", parseAdminControlRoute('#admin/contracts?q=<x>&status=active'), esc);
  assert.match(filtered, /No contracts match “&lt;x&gt;” with the status Active/);
  assert.match(filtered, /href="\/app\/admin\/contracts"[^>]*>Clear filters/);
  const empty = resourceEmptyState("disputes", parseAdminControlRoute("#admin/disputes"), esc);
  assert.match(empty, /No disputes yet/);
  assert.match(empty, /when a client or freelancer opens a dispute/);
  assert.doesNotMatch(empty, /Clear filters/);
});

test("the filter bar offers a status only where records have one", () => {
  const settings = markup("#admin/settings", { rows: [], total: 0 });
  assert.match(settings, /id="admin-filter-form"/);
  assert.doesNotMatch(settings, /name="status"|Any status/);
  assert.doesNotMatch(settings, />Clear</);
  const contracts = markup("#admin/contracts?status=active", { rows: [], total: 0 });
  assert.match(contracts, /<select name="status">.*<option value="active" selected>Active<\/option>/s);
  assert.match(contracts, />Clear<\/a>/);
  const search = markup("#admin/search?q=priya", []);
  assert.match(search, /<span>Search everything<\/span>/);
  assert.match(search, /<button type="submit">Search<\/button>/);
  // Founding pages filter status with tabs; a search keeps the chosen tab.
  const talent = markup("#admin/talent-requests?status=new", { rows: [], counts: {} }, ["founding.read"]);
  assert.match(talent, /<input type="hidden" name="status" value="new">/);
});

test("the settings editor is labelled and shows the current value", () => {
  const html = markup("#admin/settings", { rows: [{ key: "contracts.auto_release_days", value: 7, description: "Days a client has", is_public: true, updated_at: "2026-11-29T00:00:00Z" }], total: 1 });
  assert.match(html, /<label for="setting-value-contracts.auto_release_days">New value<\/label>/);
  assert.match(html, /Now: <code>7<\/code>/);
  assert.match(html, /aria-describedby="setting-value-hint-contracts.auto_release_days"/);
});

test("people rows label which status is which", () => {
  const html = markup("#admin/users", [{ user_id: "33333333-3333-4333-8333-333333333333", display_name: "Ana", email: "ana@example.com", marketplace_role: "freelancer", account_status: "active", profile_review_status: "approved", active_contracts: 1, risk_flags: 2, total_count: 1 }]);
  assert.match(html, /Account: Active/);
  assert.match(html, /Profile: Approved/);
  assert.match(html, /1 active contract</);
  assert.match(html, /class="admin-row-alert">2 active restrictions/);
  assert.match(html, /1 account</);
});

test("the contract agreement panel shows version, acceptance and the SHA-256 fingerprint", () => {
  const html = contractAgreementBody({
    id: "a1", template_name: "Harbour <i>agreement</i>", template_version: 2, edited_for_offer: true,
    sent_by: "Daniel", sent_at: "2026-11-30T05:11:29Z", accepted_by: "Priya", accepted_at: "2026-11-30T05:11:36Z",
    sha256: "3769a14de47e9a0bb2985537c2d7f505e65cec585c4cd5b16a4072c4d5f8cbb5", body: "1. Scope <script>", client_party: {}, freelancer_party: {},
  }, esc);
  assert.match(html, /Harbour &lt;i&gt;agreement&lt;\/i&gt; · version 2 · edited for this offer/);
  assert.match(html, /<dt>Accepted by<\/dt><dd>Priya · /);
  assert.match(html, /<dt>SHA-256 fingerprint<\/dt><dd><code>3769a14d[0-9a-f]{56}<\/code> <button type="button" data-copy-fingerprint=/);
  assert.match(html, /Read the agreement text/);
  assert.doesNotMatch(html, /<script>|<i>agreement/);
  assert.match(contractAgreementBody(null, esc), /No written agreement/);
});

test("the agreement is read through the permission-checked admin function", async () => {
  const js = await readFile(new URL("../public/goworkora/features/admin-control/experience.js", import.meta.url), "utf8");
  assert.match(js, /supabase\.rpc\('admin_contract_agreement', \{ p_contract_id: box\.dataset\.agreementContract \}\)/);
  const sql = await readFile(new URL("../supabase/migrations/20261201100000_contract_templates.sql", import.meta.url), "utf8");
  const fn = sql.slice(sql.indexOf("create or replace function public.admin_contract_agreement"), sql.indexOf("grant execute on function public.admin_contract_agreement"));
  assert.match(fn, /security definer\s+set search_path = ''/);
  assert.match(fn, /admin_has_permission\('trust\.read'\) or public\.admin_has_permission\('marketplace\.read'\)/);
});

test("credit amounts: whole Sparks, or US dollars sent as cents", () => {
  assert.equal(parseCreditAmount("20", "application"), 20);
  assert.equal(parseCreditAmount("2.5", "application"), null);
  assert.equal(parseCreditAmount("25.00", "promotional"), 2500);
  assert.equal(parseCreditAmount("$1,250.5", "client_spending"), 125050);
  assert.equal(parseCreditAmount("0", "promotional"), null);
  assert.equal(parseCreditAmount("ten", "promotional"), null);
});

test("founding records lead with the person and confirm switching an invite off", async () => {
  const requests = renderFoundingSection({ section: "talent-requests", status: null, query: "", page: 1 }, {
    can_manage: true, total: 1, counts: { new: 1 },
    rows: [{ id: "r1", reference_code: "TR-1", full_name: "Ada", email: "ada@example.com", need: "A bookkeeper", status: "new", created_at: "2026-11-25T10:00:00Z" }],
  }, esc);
  assert.match(requests, /<strong class="admin-resource-title">Ada<\/strong><span class="admin-status warning">New<\/span><\/header>\s*<p class="admin-founding-need">A bookkeeper<\/p>/);
  assert.match(requests, /<label class="admin-row-note" for="talent-note-r1"><span>Team note/);
  const invites = renderFoundingSection({ section: "beta-invites", page: 1 }, {
    can_manage: true, total: 1, rows: [{ id: "i1", code: "ABCDEFGH23", role: "client", max_uses: 5, use_count: 1, state: "active", expires_at: "2026-12-25T10:00:00Z", created_at: "2026-11-25T10:00:00Z" }],
  }, esc, "https://www.goworkora.com/");
  assert.match(invites, /data-revoke-invite="i1" data-invite-code="ABCDEFGH23">Switch off link…/);
  const js = await readFile(new URL("../public/goworkora/features/admin-control/founding.js", import.meta.url), "utf8");
  assert.match(js, /const confirmed = await confirmDialog\(\{\s*title: `Switch off invite/);
});

test("phone width: records, system tiles and tables never stretch the page", async () => {
  const css = await readFile(new URL("../public/goworkora/styles/features/admin-control.css", import.meta.url), "utf8");
  assert.match(css, /html body \.admin-control \.admin-resource-row \{ align-items: start; gap: 12px; grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(css, /html body \.admin-control \.admin-system-grid \{ grid-template-columns: repeat\(auto-fill, minmax\(min\(100%, 200px\), 1fr\)\); \}/);
  assert.match(css, /html body \.admin-control \.admin-table-wrap \{ max-width: 100%; overflow-x: auto; \}/);
});
