// QUALITY GATES. A gate that never fails is decoration, so these tests plant real violations in throwaway
// directories and check that each gate catches them, and that it passes on clean input.
// Scripts under test: scripts/check-secrets.mjs, check-migrations.mjs, check-routes.mjs, run-db-tests.mjs, auth-e2e.mjs.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const ROOT = resolve(new URL("..", import.meta.url).pathname);
const script = (name) => join(ROOT, "scripts", name);
const node = (args, cwd, env = {}) => spawnSync(process.execPath, args, { cwd, env: { ...process.env, ...env }, encoding: "utf8" });
const tmp = () => mkdtempSync(join(tmpdir(), "gw-gate-"));
const git = (cwd, ...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd, encoding: "utf8" });

// Secret-shaped values are built at run time so this file itself never contains one.
const fake = {
  aws: () => ["AKIA", "IOSFODNN7EXAMPLE"].join(""),
  stripeLive: () => ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc"].join("_"),
  privateKey: () => ["-----BEGIN ", "PRIVATE KEY-----"].join(""),
  serviceJwt: () => ["eyJhbGciOiJIUzI1NiJ9", Buffer.from(JSON.stringify({ role: "service_role", iss: "x" })).toString("base64url"), "c2lnbmF0dXJlMTIzNDU"].join("."),
  anonJwt: () => ["eyJhbGciOiJIUzI1NiJ9", Buffer.from(JSON.stringify({ role: "anon", iss: "x" })).toString("base64url"), "c2lnbmF0dXJlMTIzNDU"].join("."),
  dbUrl: () => ["postgresql://app:", "S3cretPassw0rd", "@db.example.com:5432/app"].join(""),
};

function repoWith(files) {
  const dir = tmp();
  git(dir, "init", "-q");
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "fixture");
  return dir;
}

test("secret scan: finds AWS keys, live Stripe keys, private keys, service-role JWTs and database passwords, and redacts them", () => {
  const dir = repoWith({
    "a.js": `const k = "${fake.aws()}";`,
    "b.txt": `STRIPE=${fake.stripeLive()}`,
    "c.pem": `${fake.privateKey()}\nabc`,
    "d.json": JSON.stringify({ key: fake.serviceJwt() }),
    "e.env": `DATABASE_URL=${fake.dbUrl()}`,
  });
  const run = node([script("check-secrets.mjs")], dir);
  assert.equal(run.status, 1, run.stdout);
  for (const name of ["aws-access-key-id", "stripe-live-secret", "private-key-block", "service-role-jwt", "database-url-with-password"]) assert.match(run.stdout, new RegExp(name));
  assert.doesNotMatch(run.stdout, new RegExp(fake.stripeLive().slice(8, 20)), "a found value is never printed in full");
  rmSync(dir, { recursive: true, force: true });
});

test("secret scan: passes on clean code, publishable keys, localhost database URLs and placeholders", () => {
  const dir = repoWith({
    "ok.js": `const anon = "${fake.anonJwt()}"; const local = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"; const p = "postgresql://user:[YOUR-PASSWORD]@host/db";`,
  });
  const run = node([script("check-secrets.mjs")], dir);
  assert.equal(run.status, 0, run.stdout);
  rmSync(dir, { recursive: true, force: true });
});

test("secret scan: an allow-list entry with a reason silences one known-safe value and nothing else", () => {
  const dir = repoWith({
    "fixture.js": `const k = "${fake.aws()}"; const other = "${fake.stripeLive()}";`,
    ".secret-scan-allow.json": JSON.stringify({ allow: [{ path: "fixture.js", pattern: "aws-access-key-id", reason: "documented AWS example key" }] }),
  });
  const run = node([script("check-secrets.mjs")], dir);
  assert.equal(run.status, 1);
  assert.doesNotMatch(run.stdout, /aws-access-key-id/);
  assert.match(run.stdout, /stripe-live-secret/);
  rmSync(dir, { recursive: true, force: true });
});

test("secret scan: --history finds a secret that was committed and then deleted", () => {
  const dir = repoWith({ "clean.txt": "hello" });
  writeFileSync(join(dir, "leak.txt"), `token=${fake.stripeLive()}`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "oops");
  git(dir, "rm", "-q", "leak.txt");
  git(dir, "commit", "-q", "-m", "remove it");
  assert.equal(node([script("check-secrets.mjs")], dir).status, 0, "gone from the working tree");
  const history = node([script("check-secrets.mjs"), "--history"], dir);
  assert.equal(history.status, 1, "but still in history");
  assert.match(history.stdout, /stripe-live-secret/);
  rmSync(dir, { recursive: true, force: true });
});

function migrationRepo({ applied = {}, added = {}, edit = {}, remove = [] }) {
  const dir = tmp();
  mkdirSync(join(dir, "supabase/migrations"), { recursive: true });
  const write = (set) => Object.entries(set).forEach(([n, c]) => writeFileSync(join(dir, "supabase/migrations", n), c));
  write(applied);
  const run = (...a) => node([script("check-migrations.mjs"), ...a], dir);
  assert.equal(run("--update-baseline").status, 0);
  write(edit);
  remove.forEach((n) => rmSync(join(dir, "supabase/migrations", n)));
  write(added);
  return { dir, check: () => run() };
}
const OLD = { "20260101000000_one.sql": "create table public.a (id int);\nalter table public.a enable row level security;\n" };

test("migration gate: a clean additive migration passes", () => {
  const { dir, check } = migrationRepo({ applied: OLD, added: { "20260201000000_two.sql": "alter table public.a add column note text;\n" } });
  const r = check();
  assert.equal(r.status, 0, r.stdout);
  rmSync(dir, { recursive: true, force: true });
});

test("migration gate: editing, deleting or renaming an already-applied migration fails", () => {
  const edited = migrationRepo({ applied: OLD, edit: { "20260101000000_one.sql": "-- changed\ncreate table public.a (id int);\nalter table public.a enable row level security;\n" } });
  assert.match(edited.check().stdout, /was applied to production and has been edited/);
  const removed = migrationRepo({ applied: OLD, remove: ["20260101000000_one.sql"] });
  assert.match(removed.check().stdout, /missing or renamed/);
  rmSync(edited.dir, { recursive: true, force: true });
  rmSync(removed.dir, { recursive: true, force: true });
});

test("migration gate: a new migration dated before the last applied one fails", () => {
  const { dir, check } = migrationRepo({ applied: OLD, added: { "20250101000000_back_dated.sql": "select 1;\n" } });
  assert.match(check().stdout, /must be later than the last applied migration/);
  rmSync(dir, { recursive: true, force: true });
});

test("migration gate: destructive statements, missing row level security, anon grants and unsafe definer functions fail", () => {
  const bad = {
    "20260301000000_drop.sql": "drop table public.a;\n",
    "20260301000001_truncate.sql": "truncate public.a;\n",
    "20260301000002_delete_all.sql": "delete from public.a;\n",
    "20260301000003_no_rls.sql": "create table public.b (id int);\n",
    "20260301000004_anon.sql": "grant select on public.a to anon;\n",
    "20260301000005_definer.sql": "create function public.f() returns int language sql security definer as $$ select 1 $$;\n",
    "20260301000006_rls_off.sql": "alter table public.a disable row level security;\n",
    "20260301000007_policy_gone.sql": "drop policy if exists p on public.a;\n",
  };
  const { dir, check } = migrationRepo({ applied: OLD, added: bad });
  const out = check();
  assert.equal(out.status, 1);
  for (const name of Object.keys(bad)) assert.match(out.stdout, new RegExp(name), `${name} should be flagged`);
  rmSync(dir, { recursive: true, force: true });
});

test("migration gate: a written justification lets a deliberate destructive change through, and replacing a policy needs none", () => {
  const ok = {
    "20260301000000_drop.sql": "-- destructive-ok: column unused since the 2026-11 release, data exported\nalter table public.a drop column note;\n",
    "20260301000001_replace_policy.sql": 'drop policy if exists "p" on public.a;\ncreate policy "p" on public.a for select using (true);\n',
    "20260301000002_definer.sql": "create function public.g() returns int language sql security definer set search_path = '' as $$ select 1 $$;\n",
  };
  const { dir, check } = migrationRepo({ applied: OLD, added: ok });
  const r = check();
  assert.equal(r.status, 0, r.stdout);
  rmSync(dir, { recursive: true, force: true });
});

test("migration gate: the real repository's applied migrations are unchanged", () => {
  const r = node([script("check-migrations.mjs")], ROOT);
  assert.equal(r.status, 0, r.stdout);
});

test("route gate: passes on the real site and catches a link to a page that does not exist", () => {
  const real = node([script("check-routes.mjs")], ROOT);
  assert.equal(real.status, 0, real.stdout);
  const dir = tmp();
  mkdirSync(join(dir, "public/goworkora"), { recursive: true });
  writeFileSync(join(dir, "public/goworkora/page.js"), 'export const x = `<a data-route="/definitely-not-a-page">Go</a>`;');
  const broken = node([script("check-routes.mjs")], dir);
  assert.equal(broken.status, 1, broken.stdout);
  assert.match(broken.stdout, /\/definitely-not-a-page/);
  rmSync(dir, { recursive: true, force: true });
});

test("database test runner and end-to-end test refuse to run against a hosted Supabase project", () => {
  const db = node([script("run-db-tests.mjs")], ROOT, { DATABASE_URL: "postgresql://postgres:pw@db.abcdefghij.supabase.co:5432/postgres" });
  assert.equal(db.status, 2);
  assert.match(db.stderr, /Refusing/);
  const e2e = node([script("auth-e2e.mjs")], ROOT, { E2E_API_URL: "https://abcdefghij.supabase.co", E2E_ANON_KEY: "a", E2E_SERVICE_ROLE_KEY: "b", E2E_MAILPIT_URL: "http://127.0.0.1:54324" });
  assert.equal(e2e.status, 2);
  assert.match(e2e.stderr, /not a local address/);
});

test("the database baseline records a reason for every known failure and tracks every test file", () => {
  const baseline = JSON.parse(readFileSync(join(ROOT, "supabase/tests/baseline.json"), "utf8")).files;
  for (const file of readdirSync(join(ROOT, "supabase/tests")).filter((f) => f.endsWith(".sql"))) assert.ok(baseline[file.replace(/\.sql$/, "")], `${file} is missing from supabase/tests/baseline.json`);
  for (const [name, entry] of Object.entries(baseline)) {
    if (entry.known_failures || entry.errors_allowed) {
      assert.ok(entry.reason && !/^TODO/.test(entry.reason), `${name} needs a real reason in the baseline`);
      assert.match(entry.reason, /^(DEFECT|test-rot|environment)/i, `${name}: start the reason with DEFECT, test-rot or environment`);
    }
  }
});

