// PROTECTION MANIFEST. The claim "area X is protected" is only allowed to exist if an automated check for it
// exists, is registered here, and is actually wired into CI. This test keeps the register, the files, the npm
// scripts, the CI workflow and AGENTS.md from drifting apart.

import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const manifest = JSON.parse(read("tests/auth-protection-manifest.json"));
const baseline = JSON.parse(read("supabase/tests/baseline.json")).files;
const pkg = JSON.parse(read("package.json"));
const areas = Object.entries(manifest.areas);

test("every protected area names at least one automated check", () => {
  for (const [name, area] of areas) {
    const checks = ["node", "sql", "e2e", "gate"].flatMap((k) => area[k] || []);
    assert.ok(checks.length > 0, `${name} has no automated check, so it must not be described as protected`);
    assert.ok(area.what && area.what.length > 20, `${name} needs a description`);
  }
});

test("every check named in the manifest exists", () => {
  for (const [name, area] of areas) {
    for (const f of [...(area.node || []), ...(area.e2e || []), ...(area.gate || [])]) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), `${name}: ${f} does not exist`);
    for (const s of area.sql || []) {
      assert.ok(existsSync(new URL(`../supabase/tests/${s}.sql`, import.meta.url)), `${name}: supabase/tests/${s}.sql does not exist`);
      assert.ok(baseline[s], `${name}: ${s} is not tracked in supabase/tests/baseline.json, so CI would not run it`);
    }
  }
});

test("every auth regression test file is registered in the manifest", () => {
  const registered = new Set(areas.flatMap(([, a]) => a.node || []));
  for (const f of readdirSync(new URL("../tests", import.meta.url)).filter((x) => /^auth-regression-.*\.test\.mjs$/.test(x))) assert.ok(registered.has(`tests/${f}`), `tests/${f} is not in tests/auth-protection-manifest.json`);
});

test("the npm scripts for every gate exist", () => {
  for (const s of ["check:secrets", "check:migrations", "check:routes", "audit:deps", "test:auth", "test:db", "test:auth:e2e", "gates", "test:run", "typecheck", "lint", "build", "static:check"]) assert.ok(pkg.scripts[s], `package.json is missing the script "${s}"`);
});

test("the CI workflow runs every gate and the deploy workflow cannot run without it", () => {
  const gates = read(".github/workflows/quality-gates.yml");
  for (const needle of ["npm run static:check", "npm run lint", "npm run typecheck", "npm run build", "npm run test:run", "npm run audit:deps", "check-secrets.mjs --history", "npm run check:migrations", "npm run check:routes", "npm run test:auth", "scripts/run-db-tests.mjs", "scripts/auth-e2e.mjs"]) {
    assert.ok(gates.includes(needle), `quality-gates.yml no longer runs: ${needle}`);
  }
  assert.match(gates, /workflow_call:/, "the gates are a reusable workflow");
  const quality = read(".github/workflows/quality.yml");
  assert.match(quality, /uses:\s*\.\/\.github\/workflows\/quality-gates\.yml/, "quality.yml must call the shared gates");
  const deploy = read(".github/workflows/deploy-aws.yml");
  assert.match(deploy, /gates:\s*\n\s*uses:\s*\.\/\.github\/workflows\/quality-gates\.yml/, "deploy-aws.yml must run the gates");
  assert.match(deploy, /needs:\s*gates/, "the deploy job must wait for the gates");
});

test("AGENTS.md exists, names every protected area, and does not overclaim", () => {
  const agents = read("AGENTS.md");
  for (const phrase of ["Supabase authentication", "email OTP", "Email verification", "Session handling", "Role assignment", "Administrator provisioning", "MFA", "RLS", "Financial records", "Audit logs"]) {
    assert.match(agents, new RegExp(phrase, "i"), `AGENTS.md does not mention: ${phrase}`);
  }
  assert.match(agents, /explicit (deployment )?approval/i);
  assert.match(agents, /never (reset|truncate)/i);
  assert.match(agents, /remaining limitations/i);
});

test("documented known failures are real: every baseline entry has a reason and the docs list them", () => {
  const docs = read("docs/development-safeguards.md");
  for (const [name, entry] of Object.entries(baseline)) {
    if (entry.known_failures || entry.errors_allowed) assert.ok(docs.includes(name), `docs/development-safeguards.md does not mention the known failure in ${name}`);
  }
});

test("a rollback procedure exists and covers the website, functions, database and flags", () => {
  const doc = read("docs/rollback-procedure.md");
  for (const phrase of ["website", "Edge Function", "database", "feature flag", "approval"]) assert.match(doc, new RegExp(phrase, "i"), `rollback-procedure.md does not cover: ${phrase}`);
});
