import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

// Regression tests for the administrator-over-member permission QA pass
// (migration 20261129170000_admin_member_permission_gaps.sql).
const MIGRATIONS = new URL("../supabase/migrations/", import.meta.url);
const MIGRATION = "20261129170000_admin_member_permission_gaps.sql";
const REFUND_FUNCTION = new URL("../supabase/functions/stripe-refund-milestone/index.ts", import.meta.url);

async function migrations() {
  const names = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql")).sort();
  return Promise.all(names.map(async (name) => ({ name, sql: await readFile(new URL(name, MIGRATIONS), "utf8") })));
}

// The definition that wins is the last one across migrations in filename order.
async function effective(pattern) {
  const found = new Map();
  for (const { name, sql } of await migrations()) {
    for (const match of sql.matchAll(pattern)) found.set(match[1], { name, body: match[0] });
  }
  return found;
}
const effectiveFunctions = () => effective(/create or replace function (public\.[a-z_]+)\([\s\S]*?\n\$\$;/g);
const effectivePolicies = () => effective(/create policy ([a-z_]+) on public\.[a-z_]+[\s\S]*?;/g);

test("full-account restrictions open the moderation workflow and never target administrators", async () => {
  const functions = await effectiveFunctions();
  const apply = functions.get("public.admin_apply_restriction");
  const release = functions.get("public.admin_release_restriction");
  assert.equal(apply.name, MIGRATION);
  assert.equal(release.name, MIGRATION);
  for (const { body } of [apply, release]) {
    assert.match(body, /perform public\.require_admin_permission\('users\.restrict', true\)/);
    // The profile guards refuse account_status changes outside this workflow.
    assert.match(body, /set_config\('workora\.allow_admin_moderation', 'on', true\);\s+update public\.profiles/);
    assert.match(body, /set_config\('workora\.allow_admin_moderation', 'off', true\)/);
    assert.match(body, /perform public\.append_admin_action\(/);
  }
  assert.match(apply.body, /if p_user_id = auth\.uid\(\) then/);
  assert.match(apply.body, /from public\.admin_memberships where user_id = p_user_id and status = 'active'/);
  assert.match(apply.body, /Administrator access is managed from the Admin team page\./);
});

test("the legacy status RPC goes through the User 360 access checks", async () => {
  const { name, body } = (await effectiveFunctions()).get("public.admin_set_user_status");
  assert.equal(name, MIGRATION);
  assert.match(body, /perform public\.admin_set_account_access\(p_user_id, p_status, p_reason, null::text\)/);
  assert.doesNotMatch(body, /public\.is_admin\(\)/);
  assert.doesNotMatch(body, /update public\.profiles/);
});

test("money, settings and audit tables need the matching permission, not just any administrator", async () => {
  const policies = await effectivePolicies();
  const expectations = {
    payment_transactions_select_parties: [/admin_has_permission\('finance\.read'\)/],
    ledger_entries_select_owner_admin: [/admin_has_permission\('finance\.read'\)/],
    connected_accounts_select_owner_admin: [/admin_has_permission\('finance\.read'\)/],
    webhook_events_select_admin: [/admin_has_permission\('finance\.read'\)/, /admin_has_permission\('system\.read'\)/],
    settings_select_public_admin: [/is_public/, /admin_has_permission\('settings\.read'\)/],
    admin_actions_select_admin: [/admin_has_permission\('audit\.read'\)/, /admin_user_id = \(select auth\.uid\(\)\)/],
    audit_logs_select_admin: [/admin_has_permission\('audit\.read'\)/, /actor_user_id = \(select auth\.uid\(\)\)/],
  };
  for (const [policy, patterns] of Object.entries(expectations)) {
    const found = policies.get(policy);
    assert.ok(found, `${policy} exists`);
    assert.equal(found.name, MIGRATION, `${policy} is redefined by the QA migration`);
    assert.match(found.body, /has_recent_admin_verification\(\)/, `${policy} keeps the MFA freshness check`);
    for (const pattern of patterns) assert.match(found.body, pattern, `${policy} ${pattern}`);
  }
});

test("administrator refunds need finance.adjust, fresh MFA, a reason and an audit entry", async () => {
  const functions = await effectiveFunctions();
  const prepare = functions.get("public.prepare_milestone_refund");
  assert.equal(prepare.name, MIGRATION);
  assert.match(prepare.body, /join public\.admin_memberships membership on membership\.user_id = profile\.id and membership\.status = 'active'/);
  assert.match(prepare.body, /allowed\.permission_key = 'finance\.adjust'/);
  assert.match(prepare.body, /from public\.milestones where id = p_milestone_id for update/, "still locks the milestone");

  const authorize = functions.get("public.admin_authorize_milestone_refund");
  assert.match(authorize.body, /perform public\.require_admin_permission\('finance\.adjust', true\)/);
  assert.match(authorize.body, /public\.append_admin_action\(\s*'refund\.requested'/);

  const sql = await readFile(new URL(MIGRATION, MIGRATIONS), "utf8");
  assert.match(sql, /revoke all on function public\.admin_authorize_milestone_refund\(uuid, text\) from public, anon;/);
  assert.match(sql, /grant execute on function public\.admin_authorize_milestone_refund\(uuid, text\) to authenticated;/);
  assert.match(sql, /revoke all on function public\.prepare_milestone_refund\(uuid, uuid, bigint, text\) from public, anon, authenticated;/);

  const edge = await readFile(REFUND_FUNCTION, "utf8");
  assert.match(edge, /if \(role === "admin"\) \{\s+requireMfaSession\(request\);/);
  assert.match(edge, /refund_reason_required/);
  // The check runs as the administrator (their JWT), so auth.uid() and MFA claims are real.
  assert.match(edge, /SUPABASE_ANON_KEY[\s\S]+Authorization: request\.headers\.get\("authorization"\)/);
  assert.match(edge, /asAdmin\.rpc\("admin_authorize_milestone_refund"/);
  assert.ok(edge.indexOf("admin_authorize_milestone_refund") < edge.indexOf("prepare_milestone_refund"), "authorize before preparing");
});

test("a read-only view-as session cannot change the member's email, metadata or authenticators", async () => {
  const sql = await readFile(new URL(MIGRATION, MIGRATIONS), "utf8");
  assert.match(sql, /create trigger block_identity_change_during_admin_view\s+before update of email, email_change, phone, phone_change, raw_user_meta_data on auth\.users/);
  assert.match(sql, /create trigger block_mfa_change_during_admin_view\s+before insert or update or delete on auth\.mfa_factors/);
  const functions = await effectiveFunctions();
  assert.match(functions.get("public.admin_view_open_for").body, /view_session\.ended_at is null\s+and view_session\.expires_at > now\(\)/);
  assert.match(functions.get("public.block_auth_identity_change_during_admin_view").body, /- 'email_verified'/, "signing the view in may still set email_verified");
  for (const fn of ["admin_view_open_for", "block_auth_identity_change_during_admin_view", "block_mfa_change_during_admin_view"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${fn}\\([a-z]*\\) from public, anon, authenticated;`));
  }
});

test("audit rows for jobs, contracts, timesheets, support and companies name the member", async () => {
  const sql = await readFile(new URL(MIGRATION, MIGRATIONS), "utf8");
  assert.match(sql, /create trigger aa_fill_admin_action_target_user\s+before insert on public\.admin_actions/);
  const { body } = (await effectiveFunctions()).get("public.fill_admin_action_target_user");
  for (const table of ["job", "contract", "work_diary", "support", "company", "message_report"]) {
    assert.match(body, new RegExp(`when '${table}' then`), table);
  }
  assert.match(body, /if new\.target_user_id is null and new\.target_record_id is not null then/);
});

test("job, timesheet and company guards accept the moderation permissions, not only super administrators", async () => {
  const functions = await effectiveFunctions();
  const job = functions.get("public.enforce_job_company_write_access");
  assert.equal(job.name, MIGRATION);
  assert.match(job.body, /coalesce\(current_setting\('workora\.allow_admin_moderation', true\), ''\) = 'on'\s+and public\.admin_has_permission\('marketplace\.moderate'\)/);
  assert.match(job.body, /Your company role cannot modify this job/, "members are still refused");

  const diary = functions.get("public.guard_work_diary_entry");
  assert.match(diary.body, /new\.status = 'void' and old\.status <> 'void'\s+and public\.admin_has_permission\('marketplace\.moderate'\)/);
  assert.match(diary.body, /\(to_jsonb\(new\) - 'status' - 'updated_at'\) = \(to_jsonb\(old\) - 'status' - 'updated_at'\)/, "moderators may only void");
  assert.match(diary.body, /Only the freelancer owner can record contract time/);

  const company = functions.get("public.guard_company_verification");
  assert.match(company.body, /public\.admin_has_permission\('companies\.manage'\)/);
  assert.match(company.body, /Company verification is managed by GoWorkora administrators/);
});
