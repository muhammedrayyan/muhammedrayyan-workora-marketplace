import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const MIGRATIONS = new URL("../supabase/migrations/", import.meta.url);
const MIGRATION = "20261119101851_launch_security_blockers.sql";

async function migrations() {
  const names = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql")).sort();
  return Promise.all(names.map(async (name) => ({ name, sql: await readFile(new URL(name, MIGRATIONS), "utf8") })));
}

// The definition that wins is the last `create or replace function` across
// migrations applied in filename order.
async function effectiveFunctions() {
  const functions = new Map();
  for (const { name, sql } of await migrations()) {
    for (const match of sql.matchAll(/create or replace function (public\.[a-z_]+)\([\s\S]*?\n\$\$;/g)) {
      functions.set(match[1], { name, body: match[0] });
    }
  }
  return functions;
}

test("every effective guard treats a never-set workora flag as off", async () => {
  const unguarded = [];
  for (const [fn, { name, body }] of await effectiveFunctions()) {
    for (const line of body.split("\n")) {
      if (/current_setting\('workora\.[a-z_]+', true\)\s*<>/.test(line)) unguarded.push(`${fn} (${name}): ${line.trim()}`);
    }
  }
  assert.deepEqual(unguarded, [], "NULL <> 'on' is NULL, so these guards would silently pass");
});

test("the freelancer proposal insert policy only admits unpaid drafts", async () => {
  let policy = "";
  for (const { sql } of await migrations()) {
    const match = sql.match(/create policy proposals_insert_freelancer[\s\S]*?\n\);/);
    if (match) policy = match[0];
  }
  assert.match(policy, /status = 'draft'/);
  assert.match(policy, /submitted_at is null/);
  assert.match(policy, /gosparks_spent = 0/);
  assert.match(policy, /freelancer_user_id = auth\.uid\(\)/);
});

test("releases and refunds for one milestone are mutually exclusive", async () => {
  const sql = await readFile(new URL(MIGRATION, MIGRATIONS), "utf8");
  assert.match(sql, /before insert on public\.payment_transactions\s+for each row execute function public\.guard_milestone_payout_exclusivity\(\)/);
  assert.match(sql, /conflicting_type := case new\.transaction_type when 'release' then 'refund' else 'release' end/);
  assert.match(sql, /existing\.status in \('pending', 'processing', 'succeeded'\)/);
  assert.match(sql, /revoke all on function public\.guard_milestone_payout_exclusivity\(\) from public, anon, authenticated/);

  // The guard relies on both prepare RPCs locking the milestone before inserting.
  const functions = await effectiveFunctions();
  for (const fn of ["public.prepare_milestone_release", "public.prepare_milestone_refund"]) {
    assert.match(functions.get(fn).body, /from public\.milestones where id = p_milestone_id for update/, `${fn} locks the milestone`);
  }
});
