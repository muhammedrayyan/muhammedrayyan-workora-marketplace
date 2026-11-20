import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { LEGACY_CATEGORY_MAP, MARKETPLACE_CATEGORIES, canonicalCategory } from "../public/goworkora/shared/categories.js";
import { JOB_CATEGORIES, filterAndSortJobs } from "../public/goworkora/features/jobs/workflow.js";
import { HIRING_CATEGORIES } from "../public/goworkora/features/profile/onboarding.js";
import { badgeDescription, badgeText } from "../public/goworkora/shared/unread-badges.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("jobs, hiring preferences and skills share one category list", () => {
  assert.deepEqual([...JOB_CATEGORIES], [...MARKETPLACE_CATEGORIES]);
  assert.deepEqual([...HIRING_CATEGORIES], [...MARKETPLACE_CATEGORIES]);
  assert.ok(MARKETPLACE_CATEGORIES.includes("Development & IT"));
  assert.ok(!MARKETPLACE_CATEGORIES.includes("Software Development"));
});

test("legacy category names map onto the unified list", () => {
  assert.equal(canonicalCategory("Software Development"), "Development & IT");
  assert.equal(canonicalCategory(" data & analytics "), "Data Science");
  assert.equal(canonicalCategory("Healthcare Administration"), "Healthcare");
  assert.equal(canonicalCategory("development & it"), "Development & IT");
  assert.equal(canonicalCategory("Something new"), "Something new");
  assert.equal(canonicalCategory(null), "");
  for (const target of Object.values(LEGACY_CATEGORY_MAP)) assert.ok(MARKETPLACE_CATEGORIES.includes(target), target);
});

test("the JS mapping mirrors the database mapping", async () => {
  const migration = await read("../supabase/migrations/20261120151142_unify_marketplace_categories.sql");
  for (const [legacy, target] of Object.entries(LEGACY_CATEGORY_MAP)) {
    assert.ok(migration.includes(`when '${legacy}' then '${target}'`), `${legacy} -> ${target}`);
  }
  assert.match(migration, /marketplace_category_remap_log/);
});

test("the category filter matches jobs stored under a legacy name", () => {
  const jobs = [
    { id: "a", title: "API", description: "", category: "Software Development", published_at: "2026-11-01" },
    { id: "b", title: "Logo", description: "", category: "Design & Creative", published_at: "2026-11-02" },
  ];
  assert.deepEqual(filterAndSortJobs(jobs, { category: "Development & IT" }).map((job) => job.id), ["a"]);
});

test("unread badges stay compact and readable", () => {
  assert.equal(badgeText(0), "0");
  assert.equal(badgeText(7), "7");
  assert.equal(badgeText(120), "99+");
  assert.equal(badgeDescription("messages", 1), "1 unread message");
  assert.equal(badgeDescription("notifications", 3), "3 unread notifications");
});

test("the workspace shell syncs unread badges and messaging announces reads", async () => {
  const shell = await read("../public/goworkora/index.html");
  const messaging = await read("../public/goworkora/features/messaging/experience.js");
  const badges = await read("../public/goworkora/shared/unread-badges.js");
  assert.match(shell, /import \{ syncUnreadBadges \} from '\.\/shared\/unread-badges\.js/);
  assert.match(shell, /syncUnreadBadges\(\{supabase,userId:/);
  assert.match(badges, /rpc\("get_unread_counts"\)/);
  assert.match(badges, /table: "notifications", filter: `user_id=eq\.\$\{userId\}`/);
  assert.equal((messaging.match(/announceUnreadChange\(\)/g) || []).length, 3);
});

test("saved jobs keep closed listings and the detail page can save", async () => {
  const jobs = await read("../public/goworkora/features/jobs/experience.js");
  assert.match(jobs, /rpc\('list_saved_jobs'\)/);
  assert.match(jobs, /No longer accepting proposals/);
  assert.match(jobs, /id="wj-save-detail" aria-pressed=/);
  assert.match(jobs, /function bindDetailSave/);
});

test("opening an application marks it viewed without a manual button", async () => {
  const jobs = await read("../public/goworkora/features/jobs/experience.js");
  assert.doesNotMatch(jobs, /Mark viewed/);
  assert.match(jobs, /if\(isClient&&job&&proposal\.status==='submitted'\)\{const viewed=await supabase\.rpc\('change_proposal_status',\{p_proposal_id:proposal\.id,p_new_status:'viewed'\}\)/);
});
