#!/usr/bin/env node
// Runs every pgTAP file in supabase/tests against a database and compares the result with
// supabase/tests/baseline.json, a "no new failures" ratchet.
//
//   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres node scripts/run-db-tests.mjs   (CI, needs psql)
//   DB_CONTAINER=supabase_db_x DB_NAME=mydb node scripts/run-db-tests.mjs                                  (docker exec)
//   node scripts/run-db-tests.mjs --write-baseline     record the current state (then edit the reasons by hand)
//
// The database must already have every migration applied (a fresh `supabase start` does that). Every test file
// runs inside a transaction that it rolls back, so nothing persists. Never point this at production.
//
// A file passes only if: it printed a plan, every planned test ran and passed, and there were no SQL errors, EXCEPT
// failures and errors that baseline.json lists by name with a reason. Anything new fails the run. A baseline entry
// that no longer fails is reported so it can be removed.

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";

const DIR = "supabase/tests";
const BASELINE = `${DIR}/baseline.json`;
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();

const url = process.env.DATABASE_URL;
const container = process.env.DB_CONTAINER;
if (!url && !container) {
  console.error("Set DATABASE_URL (psql) or DB_CONTAINER and DB_NAME (docker exec). Never use a production database.");
  process.exit(2);
}
if (url && /supabase\.co|pooler\.supabase/i.test(url)) {
  console.error("Refusing to run against a hosted Supabase database. These tests are for a disposable local database.");
  process.exit(2);
}

function runFile(file) {
  const sql = readFileSync(`${DIR}/${file}`, "utf8");
  const flags = ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=0"];
  const result = container
    ? spawnSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", ...flags, "-d", process.env.DB_NAME || "postgres"], { input: sql, encoding: "utf8", maxBuffer: 1 << 26, timeout: 180_000 })
    : spawnSync("psql", [...flags, url], { input: sql, encoding: "utf8", maxBuffer: 1 << 26, timeout: 180_000 });
  const out = `${result.stdout || ""}\n${result.stderr || ""}`;
  const passed = [];
  const failed = [];
  for (const line of out.split("\n")) {
    const ok = line.match(/^ok \d+ - (.*)$/);
    const bad = line.match(/^not ok \d+ - (.*)$/);
    if (ok) passed.push(ok[1].trim());
    else if (bad) failed.push(bad[1].trim());
  }
  const errors = (out.match(/ERROR:/g) || []).length;
  const plan = Number(out.match(/^1\.\.(\d+)/m)?.[1] ?? NaN);
  return { file, passed, failed, errors, plan, crashed: result.status === null || (result.error && !out.trim()) };
}

const results = files.map((f) => runFile(f.replace(/\.sql$/, "") && f));
const key = (f) => f.replace(/\.sql$/, "");

if (process.argv.includes("--write-baseline")) {
  const out = { note: "Known failures in supabase/tests. A ratchet: new failures fail CI. Fix an entry's cause, then delete it. Never add an entry without a real reason.", files: {} };
  for (const r of results) {
    const entry = { passing_min: r.passed.length };
    if (r.failed.length) entry.known_failures = r.failed;
    if (r.errors) entry.errors_allowed = true;
    if (r.failed.length || r.errors) entry.reason = "TODO: classify (defect | test-rot | environment)";
    out.files[key(r.file)] = entry;
  }
  writeFileSync(BASELINE, `${JSON.stringify(out, null, 2)}\n`);
  console.log(`Baseline written for ${results.length} files. Edit the reasons before committing.`);
  process.exit(0);
}

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")).files : {};
let failures = 0;
const notes = [];
let totalOk = 0;
let totalKnown = 0;
for (const r of results) {
  const name = key(r.file);
  const b = baseline[name] || {};
  const known = new Set(b.known_failures || []);
  const problems = [];
  totalOk += r.passed.length;
  if (r.crashed) problems.push("psql did not run");
  if (Number.isNaN(r.plan) && !b.errors_allowed) problems.push("no test plan was printed");
  const newFailures = r.failed.filter((d) => !known.has(d));
  if (newFailures.length) problems.push(`new failing test(s): ${newFailures.map((d) => `"${d}"`).join("; ")}`);
  if (r.errors && !b.errors_allowed) problems.push(`${r.errors} SQL error(s)`);
  if (r.passed.length < (b.passing_min ?? 0)) problems.push(`only ${r.passed.length} tests passed, the baseline expects at least ${b.passing_min}`);
  if (!Number.isNaN(r.plan) && r.passed.length + r.failed.length < r.plan && !b.errors_allowed) problems.push(`planned ${r.plan} tests but only ${r.passed.length + r.failed.length} ran`);
  for (const d of known) {
    if (r.passed.includes(d)) notes.push(`${name}: "${d}" now passes. Remove it from baseline.json.`);
  }
  if (b.errors_allowed && !r.errors) notes.push(`${name}: no longer errors. Remove errors_allowed from baseline.json.`);
  totalKnown += r.failed.filter((d) => known.has(d)).length;
  const status = problems.length ? "FAIL" : r.failed.length || r.errors ? "KNOWN" : "ok  ";
  console.log(`${status} ${name.padEnd(42)} passed=${String(r.passed.length).padStart(3)} failed=${r.failed.length} errors=${r.errors}`);
  for (const p of problems) console.log(`       ${p}`);
  if (problems.length) failures++;
}
console.log(`\nDatabase tests: ${results.length} files, ${totalOk} assertions passed, ${totalKnown} known failures (see baseline.json), ${failures} file(s) with NEW problems.`);
for (const n of notes) console.log(`  note: ${n}`);
if (failures) {
  console.log("Result: FAILED. Fix the new problem. Do not add it to baseline.json unless it is an understood, documented defect.");
  process.exit(1);
}
console.log("Result: passed (no new failures).");
