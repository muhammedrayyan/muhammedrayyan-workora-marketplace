import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("usd everywhere: leftover amounts are relabelled and every currency column only allows USD", async () => {
  const sql = await read("supabase/migrations/20261202120000_usd_everywhere.sql");
  assert.match(sql, /column_name in \('currency', 'preferred_currency'\)/);
  assert.match(sql, /set %I = ''USD'' where %I is distinct from ''USD''/);
  assert.match(sql, /alter column %I set default ''USD''/);
  assert.match(sql, /_usd_only/);
  assert.match(sql, /disable trigger user[\s\S]*enable trigger user/, "guard triggers are switched back on");
});

test("usd everywhere: no screen offers another currency", async () => {
  const [web, mobileJobs, mobileTalent, jobEditor, talentSearch] = await Promise.all([
    read("public/goworkora/features/jobs/experience.js"),
    read("mobile/src/features/client/jobs/jobRules.ts"),
    read("mobile/src/features/client/talent/talentRules.ts"),
    read("mobile/src/features/client/jobs/JobEditorScreen.tsx"),
    read("mobile/src/features/client/talent/TalentSearchScreen.tsx"),
  ]);
  assert.match(web, /<input type="hidden" data-field="currency" value="USD">/);
  assert.match(web, /Minimum budget \(USD\)/);
  assert.match(mobileJobs, /JOB_CURRENCIES = \["USD"\] as const/);
  assert.match(mobileTalent, /TALENT_CURRENCIES = \["USD"\]/);
  assert.doesNotMatch(jobEditor, /label="Currency"/);
  assert.doesNotMatch(talentSearch, /label="Rate currency"/);
});
