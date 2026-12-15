import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { workBoard } from "../public/goworkora/features/contracts/workflow.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("a contract with one approved milestone and one not yet begun is on track, not 'Not started'", () => {
  const board = workBoard({
    milestones: [
      { id: "a", title: "Drafts", status: "released", amount_minor: 120000 },
      { id: "b", title: "Final", status: "funded", amount_minor: 100000 },
    ],
  });
  assert.equal(board.health, "on_track");
  assert.equal(workBoard({ milestones: [{ id: "b", title: "Final", status: "funded", amount_minor: 1 }] }).health, "not_started");
});

test("job editor skills follow the category and budget fields follow the engagement", async () => {
  const source = await read("public/goworkora/features/jobs/experience.js");
  assert.match(source, /data-skill-category="\$\{esc\(canonicalCategory\(skill\.category\)\)\}"/);
  assert.match(source, /const visible=Boolean\(chosen\)&&\(label\.dataset\.skillCategory===chosen\|\|input\.checked\)/, "a chosen skill is never hidden silently");
  assert.match(source, /label\.hidden=\(label\.dataset\.budgetKind==='hourly'\)!==hourly/);
});

test("allowed countries are chosen from a list, not typed as codes", async () => {
  const source = await read("public/goworkora/features/jobs/experience.js");
  assert.doesNotMatch(source, /Allowed country codes/);
  assert.match(source, /<select id="wj-country-add" data-memory-ignore data-guard-ignore aria-labelledby="wj-country-label">\$\{countryOptions\(/);
  assert.match(source, /allowed_countries:\[\.\.\.new Set\(values\.allowedCountries\.split\(','\)/);
});

test("a client can hide the engagement type and budget on the job post", async () => {
  const migration = await read("supabase/migrations/20261129100000_job_post_display_options.sql");
  assert.match(migration, /add column if not exists show_engagement boolean not null default true/);
  assert.match(migration, /add column if not exists show_budget boolean not null default true/);
  const jobs = await read("public/goworkora/features/jobs/experience.js");
  const account = await read("public/goworkora/pages/account-pages.js");
  const home = await read("public/goworkora/pages/homepage-preview.js");
  for (const source of [jobs, account, home]) assert.match(source, /show_budget ?=== ?false/);
  assert.match(jobs, /\$\{job\.show_engagement===false\?'':/);
});

test("form values survive in-app navigation, clear on refresh, and never outlive a sign-out", async () => {
  const memory = await read("public/goworkora/shared/form-memory.js");
  assert.match(memory, /const memory = new Map\(\);/, "kept in memory only, so a refresh starts fresh");
  assert.doesNotMatch(memory, /localStorage|sessionStorage|indexedDB/);
  assert.match(memory, /input\.type !== 'password'/, "passwords are never remembered");
  const main = await read("public/goworkora/main.js");
  assert.match(main, /if\(event==='SIGNED_OUT'\)\{forgetAllForms\(\);/);
  const guard = await read("public/goworkora/features/jobs/unsaved-guard.js");
  assert.match(guard, /if \(keepsDraft \|\| !dirty \|\| bypass/);
});

test("edit forms without a way out get Discard changes; search, sign-in and dialogs are left alone", async () => {
  const actions = await read("public/goworkora/shared/form-actions.js");
  assert.match(actions, /const EXIT_LABEL = \/\\b\(cancel\|discard\|undo\|clear\|reset\|back\|close\|keep editing\)\\b\/i;/);
  assert.match(actions, /form\.closest\('\[data-no-discard\], \[role=dialog\], dialog, \.gw-confirm-backdrop'\)/, "the sign-in dialog and other dialogs keep their own controls");
  assert.match(actions, /form\.querySelector\('input\[type=search\]'\)/);
  assert.match(actions, /\[autocomplete=one-time-code\]'\)\]\.some\(\(input\) => !input\.closest\('\[hidden\]'\)\)/);
  assert.match(actions, /window\.dispatchEvent\(new CustomEvent\('gw:refresh-route'\)\)/);
  const main = await read("public/goworkora/main.js");
  assert.match(main, /window\.addEventListener\('gw:refresh-route',\(\)=>\{void renderCanonicalRoute\(\)\}\);\n    startFormActions\(\);/);
  const editor = await read("public/goworkora/features/jobs/experience.js");
  assert.match(editor, /<button class="btn btn-ghost" type="button" id="wj-cancel">Cancel<\/button>/);
});

test("the late stylesheet loads after every other stylesheet", async () => {
  const html = await read("public/goworkora/index.html");
  const links = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\.\/styles\/([^"?]+)/g)].map((match) => match[1]);
  const fixes = links.indexOf("app-fixes.css");
  assert.ok(fixes > 0, "app-fixes.css is linked");
  assert.ok(links.slice(fixes + 1).every((link) => /^features\/fl-[a-z-]+\.css$/.test(link)), "only the freelancer page sheets load after it");
});

test("a page is drawn once on load: the start-up session event and token refreshes do not redraw it", async () => {
  const main = await read("public/goworkora/main.js");
  assert.match(main, /if\(event==='INITIAL_SESSION'\|\|event==='TOKEN_REFRESHED'\)return;\n      if\(currentUser&&event==='SIGNED_IN'&&verificationSubmitting\)return;/);
});
