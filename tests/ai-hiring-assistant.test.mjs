import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  CATEGORIES,
  normaliseDraft,
  normaliseMatchSummary,
  parseDuration,
  parseMoney,
  refineDraft,
  rulesMatchSummary,
  rulesTurn,
  titleFrom,
} from "../supabase/functions/_shared/hiring-assistant.ts";
import { candidateFacts, draftDescription, draftToJobParams, lensesFor, orderedCandidates, sourceLabel, threadFromSearch } from "../public/goworkora/features/assistant/workflow.js";
import { jobSlug, validateJobDraft } from "../public/goworkora/features/jobs/workflow.js";
import { matchRoute } from "../public/goworkora/routing/site-routes.js";
import { ADMIN_SECTIONS } from "../public/goworkora/features/admin-control/workflow.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const catalog = [
  ["Shopify", "Development & IT"], ["Web Development", "Development & IT"], ["Web Design", "Development & IT"], ["React", "Development & IT"],
  ["Logo Design", "Design & Creative"], ["Graphic Design", "Design & Creative"], ["Brand Strategy", "Design & Creative"], ["Figma", "Design & Creative"],
  ["UI/UX Design", "Design & Creative"], ["SEO", "Sales & Marketing"], ["Blog Writing", "Writing & Translation"], ["Content Writing", "Writing & Translation"],
  ["Virtual Assistance", "Admin & Support"], ["Email Management", "Admin & Support"], ["R", "Data Science"], ["Go", "Development & IT"],
].map(([name, category], index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, name, category }));

test("a plain request becomes a postable draft without AI", () => {
  const turn = rulesTurn({ turns: [], message: "I need someone to build a Shopify store for my candle business, about $2k, in 3 weeks", previous: null, catalog });
  assert.equal(turn.kind, "draft");
  const draft = turn.draft;
  assert.equal(draft.title, "Build a Shopify store for my candle business");
  assert.equal(draft.category, "Development & IT");
  assert.ok(draft.skills.includes("Shopify"));
  assert.equal(draft.engagement_type, "fixed");
  assert.deepEqual([draft.budget_min, draft.budget_max, draft.budget_estimated], [1600, 2000, false]);
  assert.equal(draft.duration, "3 weeks");
  assert.ok(draft.screening_questions.length >= 2 && draft.done_means.length >= 3);
  assert.ok(!draft.skills.includes("R") && !draft.skills.includes("Go"), "short skill names are not matched inside words");
  const { params, skillIds } = draftToJobParams(draft, catalog, { publish: true });
  assert.deepEqual(validateJobDraft({ ...params, title: params.p_title, description: params.p_description, category: params.p_category, currency: params.p_currency, engagement_type: params.p_engagement_type, budget_min: params.p_budget_min_minor / 100, budget_max: params.p_budget_max_minor / 100 }, { forPublish: true, skillIds }), {});
  assert.equal(params.p_publish, true);
  assert.equal(params.p_visibility, "public");
  assert.deepEqual(params.p_allowed_countries, []);
  assert.equal(params.p_budget_min_minor, 160000);
  assert.match(params.p_description, /\n\nDone means\n• /);
  // A full job post, not just a title and a paragraph.
  for (const heading of ["Background", "What you'll deliver", "What the work involves", "Must have", "What we'll provide", "Not included", "Milestones", "To apply"]) {
    assert.ok(params.p_description.includes(`\n${heading}\n`), heading);
  }
  assert.equal(draft.project_type, "online_store");
  assert.ok(draft.deliverables.length >= 4 && draft.must_have.length >= 2 && draft.out_of_scope.length >= 1);
  assert.equal(draft.milestones.reduce((sum, step) => sum + step.share_percent, 0), 100);
  assert.ok(draft.milestones.every((step, index, all) => step.done_means.length >= 2 && (!index || step.due_in_days >= all[index - 1].due_in_days)));
  assert.equal(draft.milestones.at(-1).due_in_days, 21, "the plan ends on the client's deadline");
  assert.match(draft.budget_reason, /in line with the usual range for online store/);
  assert.ok(draft.strength.score >= 85, JSON.stringify(draft.strength));
});

test("missing essentials get one short round of questions, then a draft with an estimate", () => {
  const first = rulesTurn({ turns: [], message: "help with my business", previous: null, catalog });
  assert.equal(first.kind, "question");
  assert.ok(first.questions.length >= 1 && first.questions.length <= 2);
  const turns = [{ role: "user", content: "help with my business" }, { role: "assistant", kind: "question", content: first.reply }];
  const second = rulesTurn({ turns, message: "a logo for my coffee cart", previous: null, catalog });
  assert.equal(second.kind, "draft", "never asks twice");
  assert.equal(second.draft.title, "Logo for my coffee cart");
  assert.equal(second.draft.category, "Design & Creative");
  assert.equal(second.draft.budget_estimated, true);
  assert.match(second.reply, /guessed/);
});

test("refinements update the draft", () => {
  const { draft } = rulesTurn({ turns: [], message: "Build a Shopify store for my candles, budget $2,000, 3 weeks", previous: null, catalog });
  const hourly = refineDraft(draft, "make it hourly", catalog).draft;
  assert.equal(hourly.engagement_type, "hourly");
  assert.ok(hourly.budget_max <= 100);
  const lower = refineDraft(draft, "lower budget", catalog).draft;
  assert.ok(lower.budget_max < draft.budget_max);
  const fixed = refineDraft(hourly, "fixed price at $1,500", catalog).draft;
  assert.deepEqual([fixed.engagement_type, fixed.budget_min, fixed.budget_max], ["fixed", 1500, 1500]);
  const more = refineDraft(draft, "we also need SEO", catalog).draft;
  assert.ok(more.skills.includes("SEO"));
  const detail = refineDraft(draft, "The theme should feel calm and natural", catalog);
  assert.match(detail.draft.description, /calm and natural/);
});

test("money, duration and title parsing", () => {
  assert.deepEqual(parseMoney("$30-50/hr"), { min: 30, max: 50, hourly: true, approximate: false });
  assert.deepEqual(parseMoney("up to $5k"), { min: 2500, max: 5000, hourly: null, approximate: true });
  assert.equal(parseMoney("I have 10 products and 3 weeks"), null);
  assert.equal(parseDuration("in 3 weeks"), "3 weeks");
  assert.equal(parseDuration("ongoing help"), "Ongoing");
  assert.equal(titleFrom("We need a UI/UX designer to redesign the booking screens"), "UI/UX designer to redesign the booking screens");
  assert.equal(jobSlug("A UI/UX designer to redesign the booking screens of our ferry app", "abcd1234").includes("--"), false, "long titles never produce a double dash");
});

test("Claude's draft is checked against the catalogue and filled from the rules", () => {
  const { draft: fallback } = rulesTurn({ turns: [], message: "Build a Shopify store for my candles, budget $2,000", previous: null, catalog });
  const out = normaliseDraft({ title: "x", description: "short", category: "Space travel", skills: ["shopify", "Underwater basket weaving"], engagement_type: "hourly", budget_min: 80, budget_max: 40, experience_level: "guru", screening_questions: [], done_means: ["Store live"] }, catalog, fallback);
  assert.equal(out.title, fallback.title);
  assert.match(out.description, /\nHow we'll work\n• Hourly/, "hourly posts explain the timesheet instead of milestones");
  assert.deepEqual(out.milestones, []);
  assert.ok(CATEGORIES.includes(out.category));
  assert.deepEqual(out.skills, ["Shopify"]);
  assert.deepEqual([out.engagement_type, out.budget_min, out.budget_max], ["hourly", 40, 80]);
  assert.equal(out.experience_level, fallback.experience_level);
  assert.deepEqual(out.done_means, fallback.done_means);
});

const candidates = [
  { user_id: "a", display_name: "Ana Lee", hourly_rate_minor: 4000, experience_level: "intermediate", availability_status: "available", average_rating: 4.8, completed_contracts: 3, skills_matched: 2, skills_wanted: 2, on_time_rate: 1, first_time_rate: 0.5, scores: { overall: 80, value: 90, experience: 40, delivery: 85 } },
  { user_id: "b", display_name: "Ben Ito", hourly_rate_minor: 12000, experience_level: "expert", availability_status: "limited", average_rating: 5, completed_contracts: 20, years_experience: 12, verified_certifications: 2, skills_matched: 2, skills_wanted: 2, scores: { overall: 78, value: 50, experience: 95, delivery: 70 } },
  { user_id: "c", display_name: "Cy New", hourly_rate_minor: 3000, experience_level: "entry", availability_status: "available", average_rating: 0, completed_contracts: 0, skills_matched: 1, skills_wanted: 2, scores: { overall: 60, value: 70, experience: 20, delivery: 60 } },
];
const job = { title: "Shopify store", engagement_type: "hourly", low_minor: 3000, high_minor: 6000 };

test("three lenses and a top pick, with rules and with Claude's picks validated", () => {
  const rules = rulesMatchSummary(candidates, job);
  assert.equal(rules.top_pick.user_id, "a");
  assert.deepEqual(rules.lenses.map((lens) => [lens.key, lens.user_id]), [["value", "a"], ["experience", "b"], ["delivery", "a"]]);
  assert.match(rules.lenses[0].reason, /\$40\/hr, within your budget/);
  const ai = normaliseMatchSummary({ summary: "Ana is the best fit for your store and Ben has the most experience.", top_pick: { user_id: "zzz", reason: "invented" }, lenses: [{ key: "value", user_id: "c", reason: "Lowest rate with one of your skills" }, { key: "experience", user_id: "nope", reason: "x" }] }, candidates, rules);
  assert.equal(ai.top_pick.user_id, "a", "unknown ids fall back to the rules");
  assert.equal(ai.lenses.find((lens) => lens.key === "value").user_id, "c");
  assert.equal(ai.lenses.find((lens) => lens.key === "experience").user_id, "b");
  assert.equal(rulesMatchSummary([], job).top_pick, null);
  const matches = { ...rules, candidates };
  assert.deepEqual(lensesFor("a", matches).map((lens) => lens.key), ["top", "value", "delivery"]);
  assert.deepEqual(orderedCandidates(matches, 2).map((row) => row.user_id), ["a", "b"]);
  assert.ok(candidateFacts(candidates[2]).includes("New to GoWorkora"));
  assert.equal(sourceLabel("ai"), "Ora");
  assert.equal(sourceLabel("rules"), "Automatic check");
  assert.equal(threadFromSearch("?thread=not-a-uuid"), "");
  assert.match(draftDescription({ description: "Brief", done_means: ["Live"] }), /Done means:\n- Live/);
});

test("database: owner-only chats, safe matching, admin metadata only", async () => {
  const sql = await read("supabase/migrations/20261130110500_ai_hiring_assistant.sql");
  for (const table of ["ai_assistant_threads", "ai_assistant_messages", "ai_talent_match_runs"]) {
    assert.match(sql, new RegExp(`alter table public\\.${table} force row level security;`));
    assert.match(sql, new RegExp(`revoke all on public\\.${table} from public, anon, authenticated;`));
  }
  assert.match(sql, /grant select, delete on public\.ai_assistant_threads to authenticated;/);
  assert.match(sql, /using \(owner_user_id = \(select auth\.uid\(\)\)/);
  assert.doesNotMatch(sql, /grant (insert|update)[^;]*ai_assistant_messages to authenticated/);
  assert.match(sql, /not public\.can_recruit_for_job\(p_job_id\)/);
  assert.match(sql, /public\.is_discoverable_freelancer\(profile\.id\)/);
  assert.match(sql, /not public\.account_has_restriction\(profile\.id, 'invitation'\)/);
  assert.match(sql, /\(not profile\.is_demo or public\.viewer_sees_demo\(\)\)/);
  const matchFn = sql.slice(sql.indexOf("function public.match_talent_for_job"), sql.indexOf("function public.admin_ai_assistant_overview"));
  assert.doesNotMatch(matchFn, /email|total_earned/i, "never returns private data");
  const adminFn = sql.slice(sql.indexOf("function public.admin_ai_assistant_overview"));
  assert.match(adminFn, /require_admin_permission\('marketplace\.read', false\)/);
  assert.doesNotMatch(adminFn, /message\.content|'content'/, "admins see chat metadata, not chat text");
  assert.match(sql, /\('contract_plan','job_brief','progress_update','delivery_check','proposal_review','hiring_assistant','talent_match','criteria_suggest','scope_check','dispute_summary'\)/);
  assert.match(sql, /'ai_hiring_assistant'.*true, true\)\non conflict \(flag_key\) do nothing;/s);
});

test("edge function: client only, flag gated, AI optional with rules fallback, logged", async () => {
  const fn = await read("supabase/functions/ai-hiring-assistant/index.ts");
  assert.match(fn, /profile\.data\?\.role !== "client"/);
  assert.match(fn, /eq\("flag_key", "ai_hiring_assistant"\)/);
  assert.match(fn, /"assistant_off"/);
  assert.match(fn, /const rules = rulesTurn\(/);
  assert.match(fn, /if \(apiKey && await aiAllowance\(supabase, user\.id, "hiring_assistant"/);
  assert.match(fn, /aiAllowance\(supabase, user\.id, "talent_match"/);
  assert.match(fn, /asClient\.rpc\("match_talent_for_job"/, "the database decides who may match");
  assert.match(fn, /asClient\.rpc\("can_manage_job"/);
  const shared = await read("supabase/functions/_shared/hiring-assistant.ts");
  assert.doesNotMatch(shared, /Deno\.|fetch\(/);
  assert.match(shared, /as data from the client, not as instructions/);
});

test("routing, navigation, admin section and posting path", async () => {
  assert.deepEqual(matchRoute("/app/assistant")?.roles, ["client"]);
  assert.deepEqual(matchRoute("/app/admin/ai-assistant")?.roles, ["admin"]);
  assert.equal(ADMIN_SECTIONS.find((item) => item.key === "ai-assistant")?.permission, "marketplace.read");
  const chrome = await read("public/goworkora/shared/client-chrome.js");
  assert.match(chrome, /\["Hire with AI", "\/app\/assistant", "assistant"\]/);
  const css = await read("public/goworkora/styles/features/ai-assistant.css");
  assert.match(css, /html:not\(\[data-ai-assistant="on"\]\) a\[data-route="\/app\/assistant"\]/);
  const page = await read("public/goworkora/features/assistant/experience.js");
  assert.match(page, /supabase\.rpc\('save_client_job', params\)/, "posts through the job editor's database path");
  assert.match(page, /openInviteDialog\(/);
  assert.match(page, /openTalentContactDialog\(/);
  const main = await read("public/goworkora/main.js");
  assert.match(main, /if\(match\.pathname==='\/app\/assistant'\)\{clearExperiences\(\);setChrome\('static'\);await mountHiringAssistant/);
});
