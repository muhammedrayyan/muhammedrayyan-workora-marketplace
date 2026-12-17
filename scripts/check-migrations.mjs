#!/usr/bin/env node
// Database migration gate. Dependency-free.
//
//   node scripts/check-migrations.mjs                 validate (CI)
//   node scripts/check-migrations.mjs --audit-all     also lint the already-applied files, report only
//   node scripts/check-migrations.mjs --update-baseline   record newly SHIPPED migrations (a reviewed, deliberate step)
//
// Rules (see docs/development-safeguards.md):
//  1. File names are YYYYMMDDHHMMSS_snake_case.sql, versions are unique.
//  2. A migration that is in supabase/migration-baseline.json has been applied to production.
//     Its bytes must never change and it must never be deleted or renamed. Fix forward with a new file.
//  3. A new migration must have a version later than every baseline migration.
//  4. A new migration may not contain a destructive statement unless the line is preceded by a comment
//     "-- destructive-ok: <reason>". Destructive = drop table/column/schema/type/function/policy, truncate,
//     delete without where, disable row level security, alter column type, rename.
//  5. Every table a new migration creates in public must enable row level security in the same file.
//  6. A new migration may not grant anything on public objects to anon unless preceded by "-- anon-ok: <reason>".
//  7. A new SECURITY DEFINER function must set search_path.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";

const DIR = "supabase/migrations";
const BASELINE = "supabase/migration-baseline.json";
const NAME = /^(\d{14})_([a-z0-9_]+)\.sql$/;
const sha = (s) => createHash("sha256").update(s).digest("hex");

const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")).migrations : {};
const errors = [];
const notes = [];

function statements(text) {
  // Drop line comments but remember them: a justification comment applies to the statement after it.
  const out = [];
  let pendingReason = new Set();
  let buffer = "";
  for (const raw of text.split("\n")) {
    const comment = raw.match(/^\s*--\s*(destructive-ok|anon-ok):/i);
    if (comment) pendingReason.add(comment[1].toLowerCase());
    const line = raw.replace(/--.*$/, "");
    buffer += `${line}\n`;
    if (/;\s*$/.test(line)) {
      out.push({ sql: buffer.trim(), reasons: pendingReason });
      buffer = "";
      pendingReason = new Set();
    }
  }
  if (buffer.trim()) out.push({ sql: buffer.trim(), reasons: pendingReason });
  return out;
}

function lint(file, text) {
  const found = [];
  const stmts = statements(text);
  const created = [];
  const rlsOn = new Set();
  // Replacing a policy, function or trigger (drop then create the same name in the same file) is routine,
  // not a loss. Dropping one with no replacement removes a protection or an API, so it needs a reason.
  const norm = (s) => s.replace(/\s+/g, " ").toLowerCase();
  const creates = new Set();
  for (const { sql } of stmts) {
    const s = norm(sql);
    const policy = s.match(/^create policy "?([a-z0-9_ ]+?)"? on (?:public\.)?"?([a-z0-9_]+)/);
    if (policy) creates.add(`policy:${policy[1]}:${policy[2]}`);
    const fn = s.match(/^create (?:or replace )?function (?:public\.)?"?([a-z0-9_]+)/);
    if (fn) creates.add(`function:${fn[1]}`);
    const trg = s.match(/^create (?:or replace )?(?:constraint )?trigger "?([a-z0-9_]+)"?/);
    if (trg) creates.add(`trigger:${trg[1]}`);
  }
  const replaced = (s) => {
    const policy = s.match(/^drop policy (?:if exists )?"?([a-z0-9_ ]+?)"? on (?:public\.)?"?([a-z0-9_]+)/);
    if (policy) return creates.has(`policy:${policy[1]}:${policy[2]}`);
    const fn = s.match(/^drop function (?:if exists )?(?:public\.)?"?([a-z0-9_]+)/);
    if (fn) return creates.has(`function:${fn[1]}`);
    const trg = s.match(/^drop trigger (?:if exists )?"?([a-z0-9_]+)"?/);
    if (trg) return creates.has(`trigger:${trg[1]}`);
    return false;
  };
  for (const { sql, reasons } of stmts) {
    const s = norm(sql);
    const loss =
      /^drop (table|column|schema|type)\b/.test(s) ||
      /^alter table .* drop column\b/.test(s) ||
      /^truncate\b/.test(s) ||
      (/^delete from\b/.test(s) && !/\bwhere\b/.test(s)) ||
      /disable row level security/.test(s) ||
      /no force row level security/.test(s) ||
      /alter column .* type\b/.test(s) ||
      /^alter table .* rename\b/.test(s);
    const unreplaced = /^drop (policy|function|trigger)\b/.test(s) && !replaced(s);
    if ((loss || unreplaced) && !reasons.has("destructive-ok")) found.push(`${unreplaced ? "protection or API dropped with no replacement" : "destructive statement"} without a "-- destructive-ok: reason" comment: ${s.slice(0, 90)}`);
    if (/^grant\b.*\bto\b.*\banon\b/.test(s) && !reasons.has("anon-ok")) found.push(`grant to anon without a "-- anon-ok: reason" comment: ${s.slice(0, 90)}`);
    const create = s.match(/^create table (?:if not exists )?(?:public\.)?"?([a-z0-9_]+)"?/);
    if (create && !/^create table (?:if not exists )?(?!public\.)[a-z_]+\./.test(s)) created.push(create[1]);
    const rls = s.match(/^alter table (?:only )?(?:if exists )?(?:public\.)?"?([a-z0-9_]+)"? (?:enable|force) row level security/);
    if (rls) rlsOn.add(rls[1]);
    if (/^create (or replace )?function\b/.test(s) && /security definer/.test(s) && !/set search_path/.test(s)) found.push(`SECURITY DEFINER function without "set search_path": ${s.slice(0, 90)}`);
  }
  for (const t of created) if (!rlsOn.has(t)) found.push(`table public.${t} is created without "enable row level security" in the same migration`);
  return found;
}

// 1. names and uniqueness
const versions = new Set();
for (const f of files) {
  const m = f.match(NAME);
  if (!m) {
    errors.push(`${f}: file name must look like 20261231235959_snake_case.sql`);
    continue;
  }
  if (versions.has(m[1])) errors.push(`${f}: duplicate version ${m[1]}`);
  versions.add(m[1]);
}

// --update-baseline: record every current file. Run only after a migration has been applied to production.
if (process.argv.includes("--update-baseline")) {
  const migrations = Object.fromEntries(files.map((f) => [f, sha(readFileSync(`${DIR}/${f}`, "utf8"))]));
  writeFileSync(BASELINE, `${JSON.stringify({ note: "SHA-256 of every migration applied to production. Never edit these files. Update only after a release, in a reviewed commit.", migrations }, null, 2)}\n`);
  console.log(`Baseline updated: ${files.length} migrations recorded in ${BASELINE}.`);
  process.exit(0);
}

// 2. applied migrations are immutable
const baselineNames = Object.keys(baseline);
for (const name of baselineNames) {
  if (!files.includes(name)) errors.push(`${name}: was applied to production but is missing or renamed. Restore it.`);
  else if (sha(readFileSync(`${DIR}/${name}`, "utf8")) !== baseline[name]) errors.push(`${name}: was applied to production and has been edited. Never change an applied migration; add a new one.`);
}

// 3 to 7. new migrations
const lastApplied = baselineNames.map((n) => n.slice(0, 14)).sort().at(-1) || "0";
const fresh = files.filter((f) => !baseline[f]);
for (const f of fresh) {
  if (f.slice(0, 14) <= lastApplied) errors.push(`${f}: version must be later than the last applied migration (${lastApplied})`);
  for (const problem of lint(f, readFileSync(`${DIR}/${f}`, "utf8"))) errors.push(`${f}: ${problem}`);
}

if (process.argv.includes("--audit-all")) {
  for (const f of files.filter((x) => baseline[x])) for (const problem of lint(f, readFileSync(`${DIR}/${f}`, "utf8"))) notes.push(`${f}: ${problem}`);
}

console.log(`Migration check: ${files.length} files, ${baselineNames.length} in the applied baseline, ${fresh.length} new.`);
for (const n of notes) console.log(`  note (applied, not enforced) ${n}`);
if (!errors.length) {
  console.log("Migrations OK.");
  process.exit(0);
}
for (const e of errors) console.log(`  ERROR ${e}`);
process.exit(1);
