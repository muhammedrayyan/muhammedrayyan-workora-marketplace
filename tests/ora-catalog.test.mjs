import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { CATALOG, catalogEntry, changeLines, checkArgs, findActions } from "../supabase/functions/_shared/ora-catalog.ts";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const ID = "28980e70-b208-4d67-a81c-e443017ed47c";

test("every catalog entry is well formed and named once", () => {
  const names = new Set();
  for (const entry of CATALOG) {
    assert.ok(!names.has(entry.name), `${entry.name} is listed twice`);
    names.add(entry.name);
    assert.ok(entry.roles.length, `${entry.name} has no roles`);
    assert.ok(entry.says.length > 10 && entry.says.length < 200, `${entry.name} needs a short description`);
    for (const key of entry.required) assert.ok(entry.params[key], `${entry.name} requires unknown ${key}`);
    if (["update", "delete"].includes(entry.via)) assert.ok(entry.key || entry.owner, `${entry.name} must say which row it changes`);
    if (["insert", "update", "delete"].includes(entry.via)) assert.equal(entry.change, true, `${entry.name} changes data`);
    if (entry.roles.includes("admin")) assert.ok(entry.permission, `${entry.name} must name its admin permission`);
    if (entry.via === "select") {
      assert.equal(entry.change, false, `${entry.name}: table reads never change data`);
      for (const column of entry.filters) assert.ok(entry.columns.includes(column) || column === "id", `${entry.name}: filter ${column} isn't a readable column`);
    }
  }
});

test("the catalog never offers internal, money-moving or admin-role functions to clients and freelancers", () => {
  const banned = /^(admin_|process_|record_|provision_|require_|is_|can_|current_|workora_|agreement_|attach_|accept_proposal|create_contract_atomically|choose_account_role)/;
  for (const entry of CATALOG.filter((item) => !item.roles.includes("admin"))) assert.doesNotMatch(entry.name, banned, `${entry.name} must not be offered`);
});

test("find_actions searches plain words and only shows the person's own role", () => {
  assert.ok(findActions("how many hours were logged on my timesheet", "client").some((item) => item.name === "work_diary_entries"));
  assert.ok(findActions("download my receipts", "client").some((item) => item.name === "payment_transactions"));
  assert.ok(findActions("open a dispute", "client").some((item) => item.name === "open_contract_dispute"));
  assert.ok(!findActions("invite a colleague to my company team", "freelancer").some((item) => item.name === "invite_company_member"));
  assert.equal(catalogEntry("invite_company_member", "freelancer"), null);
  assert.equal(catalogEntry("admin_restrict_account", "client"), null);
  assert.equal(catalogEntry("not_a_thing", "client"), null);
});

test("arguments are checked before anything runs", () => {
  const dispute = catalogEntry("open_contract_dispute", "client");
  assert.match(checkArgs(dispute, { p_contract_id: ID }).problem, /Missing p_category, p_description/);
  assert.match(checkArgs(dispute, { p_contract_id: "the site one", p_category: "scope", p_description: "x" }).problem, /must be an id/);
  assert.match(checkArgs(dispute, { p_contract_id: ID, p_category: "angry", p_description: "x" }).problem, /must be one of/);
  assert.match(checkArgs(dispute, { p_contract_id: ID, p_category: "scope", p_description: "x", p_user_id: ID }).problem, /doesn't take p_user_id/);
  assert.deepEqual(checkArgs(dispute, { p_contract_id: ID, p_category: "scope", p_description: "Asked for a shop", p_milestone_id: null }).args, { p_contract_id: ID, p_category: "scope", p_description: "Asked for a shop" });

  const hours = catalogEntry("work_diary_entries", "client");
  assert.match(checkArgs(hours, { filters: { freelancer_user_id: ID } }).problem, /can't be used as a filter/);
  assert.match(checkArgs(hours, { filters: { contract_id: { or: "1=1" } } }).problem, /single value/);
  assert.deepEqual(checkArgs(hours, { filters: { contract_id: ID }, limit: 500 }).args, { filters: { contract_id: ID }, limit: 50 });
});

test("the confirm card shows amounts in dollars", () => {
  const change = catalogEntry("propose_contract_change_request", "client");
  const lines = changeLines(change, { p_contract_id: ID, p_title: "Online shop", p_description: "40 products", p_amount_minor: 125000 });
  assert.deepEqual(lines.find((line) => line.label === "Price of the extra work"), { label: "Price of the extra work", value: "$1250.00" });
});

test("Ora runs catalog actions with the person's own session and confirms every change", async () => {
  const source = await read("supabase/functions/ask-ora/index.ts");
  assert.match(source, /async function readCatalog[\s\S]{0,200}account\.db\.from\(entry\.table!\)/, "table reads use the person's session");
  assert.match(source, /async catalog_action\(account, payload\)[\s\S]{0,500}writeCatalog\(account, entry, checked\.args\)/, "confirmed changes go through writeCatalog");
  const writer = source.match(/async function writeCatalog[\s\S]*?\n}\n/)[0];
  assert.doesNotMatch(writer, /account\.service/, "changes never use the service role");
  assert.match(writer, /if \(entry\.owner\) query = query\.eq\(entry\.owner, account\.userId\)/, "updates and deletes stay on the person's own rows");
  assert.match(source, /if \(!entry\.change\) return[\s\S]{0,200}await createPending\(account, conversationId, "catalog_action"/, "every change becomes a confirm button");
  assert.doesNotMatch(source.match(/async function catalogTool[\s\S]*?\n}\n/)[0], /account\.service/, "the catalog never uses the service role");
});

test("admins only find actions their permissions allow, and never money or role changes", () => {
  const support = new Set(["support.manage"]);
  const found = findActions("restrict suspend account", "admin", 8, support).map((item) => item.name);
  assert.ok(!found.includes("admin_restrict_account"), "users.restrict isn't in this admin's role");
  for (const name of ["admin_authorize_milestone_refund", "admin_issue_credit", "admin_reverse_credit", "admin_add_admin", "admin_set_role_permissions", "admin_update_membership", "admin_set_client_ai_access", "admin_view_as_prepare"]) {
    assert.equal(catalogEntry(name, "admin"), null, `${name} must stay out of Admin Ora`);
  }
  assert.equal(catalogEntry("admin_user_360", "client"), null);
});
