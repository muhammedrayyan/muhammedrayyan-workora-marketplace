import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { budgetReason, buildBrief, composeDescription, detectProjectType, estimateBudget, featuresFrom, normaliseBrief, parseLocation, parseQuantity, planMilestones } from "../supabase/functions/_shared/job-brief.ts";
import { normaliseDraft, parseDuration, refineDraft, rulesTurn } from "../supabase/functions/_shared/hiring-assistant.ts";
import { planFromBrief } from "../supabase/functions/_shared/ai-plan.ts";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const catalog = [
  ["Shopify", "Development & IT"], ["Web Development", "Development & IT"], ["Web Design", "Development & IT"], ["WordPress", "Development & IT"],
  ["Logo Design", "Design & Creative"], ["Graphic Design", "Design & Creative"], ["Blog Writing", "Writing & Translation"], ["Content Writing", "Writing & Translation"],
  ["Virtual Assistance", "Admin & Support"], ["Email Management", "Admin & Support"], ["iOS Development", "Development & IT"], ["React Native", "Development & IT"],
].map(([name, category], index) => ({ id: `s${index}`, name, category }));

test("the kind of project, its size and the right engagement are read from plain words", () => {
  assert.equal(detectProjectType("build a Shopify store for my candles").key, "online_store");
  assert.equal(detectProjectType("a logo for my coffee cart").key, "logo_brand");
  assert.equal(detectProjectType("fix my wordpress site, the form is broken").key, "website_fixes");
  assert.equal(detectProjectType("10 blog articles about solar").key, "content_writing");
  assert.equal(detectProjectType("illustrations for children's books"), null, "\"books\" alone is not bookkeeping");
  assert.equal(parseQuantity("We need 10 blog articles", detectProjectType("blog articles")), 10, "words between the number and the unit");
  assert.equal(parseQuantity("40 products. Actually we have 80 products", detectProjectType("shopify")), 80, "the latest number wins");
  assert.equal(parseQuantity("translate 5,000 words", detectProjectType("translate")), 5000);
  assert.equal(parseDuration("10 hours a week, ongoing"), "Ongoing");
  assert.equal(parseDuration("VA for 10 hours a week"), null, "a workload is not a deadline");
  assert.equal(parseDuration("in 3 weeks"), "3 weeks");
  const va = rulesTurn({ turns: [], message: "Need a VA for inbox and calendar, 10 hours a week, based in Australia, $15/hr", previous: null, catalog }).draft;
  assert.deepEqual([va.engagement_type, va.duration, va.weekly_hours, va.allowed_countries, va.milestones.length], ["hourly", "Ongoing", 10, ["AU"], 0]);
});

test("location limits who can apply only when the client asks for it", () => {
  assert.deepEqual(parseLocation("freelancer based in New Zealand please"), { location_type: "remote", allowed_countries: ["NZ"] });
  assert.deepEqual(parseLocation("we ship to the US and Canada"), { location_type: "remote", allowed_countries: [] });
  assert.equal(parseLocation("must work on site at our office in Sydney").location_type, "onsite");
  assert.equal(parseLocation("hybrid role").location_type, "hybrid");
});

test("budget advice compares the client's budget with the usual range for that scope", () => {
  const store = detectProjectType("shopify store");
  const [low, high] = estimateBudget(store, 80, "intermediate", "fixed");
  assert.ok(low > 800 && high > low, "more products cost more");
  assert.match(budgetReason({ type: store, quantity: 80, level: "intermediate", engagement: "fixed", min: 300, max: 400, estimated: false }), /below the usual range/);
  assert.match(budgetReason({ type: store, quantity: 20, level: "intermediate", engagement: "fixed", min: 1500, max: 1800, estimated: false }), /in line with/);
  assert.match(budgetReason({ type: store, quantity: 20, level: "intermediate", engagement: "fixed", min: 0, max: 0, estimated: true }), /^Estimated from typical/);
  assert.ok(estimateBudget(store, 20, "expert", "fixed")[0] > estimateBudget(store, 20, "entry", "fixed")[0]);
});

test("milestones add up to 100%, never go backwards and end on the deadline", () => {
  const plan = planMilestones(detectProjectType("website"), 28);
  assert.equal(plan.reduce((sum, step) => sum + step.share_percent, 0), 100);
  assert.equal(plan.at(-1).due_in_days, 28);
  const fixed = normaliseBrief({ milestones: [{ title: "Design", share_percent: 70, due_in_days: 20, done_means: ["Approved"] }, { title: "Build", share_percent: 70, due_in_days: 5, done_means: [] }] }, buildBrief("website", { level: "intermediate", engagement: "fixed", duration: "4 weeks", category: "Development & IT" }), "fixed");
  assert.equal(fixed.milestones.reduce((sum, step) => sum + step.share_percent, 0), 100);
  assert.ok(fixed.milestones[1].due_in_days >= fixed.milestones[0].due_in_days);
});

test("chat refinements update the sections and keep what the client edited by hand", () => {
  const { draft } = rulesTurn({ turns: [], message: "Build a Shopify store for my candle business, $2k, 3 weeks, 40 products", previous: null, catalog });
  const edited = normaliseDraft({ ...draft, must_have: ["Has built a candle store before"], edited: ["must_have"] }, catalog, draft);
  const more = refineDraft(edited, "Actually we have 80 products", catalog).draft;
  assert.equal(more.deliverables[1].item, "80 products added");
  assert.deepEqual(more.must_have, ["Has built a candle store before"], "hand edits survive a rebuild");
  assert.deepEqual([more.budget_min, more.budget_max], [2000, 2000], "a budget the client gave is never replaced");
  const added = refineDraft(more, "add a deliverable: Email signup popup - connected to Mailchimp", catalog).draft;
  assert.deepEqual(added.deliverables.at(-1), { item: "Email signup popup", detail: "connected to Mailchimp" });
  assert.match(added.description, /• Email signup popup: connected to Mailchimp/);
  const hourly = refineDraft(added, "make it hourly", catalog).draft;
  assert.deepEqual([hourly.engagement_type, hourly.milestones.length, hourly.duration], ["hourly", 0, "Ongoing"]);
  const back = refineDraft(hourly, "fixed price", catalog).draft;
  assert.ok(back.milestones.length >= 2, "milestones come back with a fixed price");
});

test("the posted text is built from the sections", () => {
  const brief = buildBrief("a logo for my coffee shop", { level: "intermediate", engagement: "fixed", duration: "2 weeks", category: "Design & Creative" });
  const text = composeDescription({ ...brief, engagement_type: "fixed", done_means: ["Final files delivered"], client_words: "A logo for my coffee shop." });
  assert.match(text, /^We are looking for a skilled freelancer to deliver a logo and brand identity for our coffee shop/);
  assert.match(text, /\nMilestones\n1\. Initial concepts \(40% · by day 6\)\n   Done when: /);
  assert.ok(text.length <= 8000);
});

test("after hiring, the job post's milestone plan becomes the contract plan without AI", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const plan = planFromBrief({ milestones: [{ title: "Design", share_percent: 30, due_in_days: 7, done_means: ["Home page approved", "Style applied"] }, { title: "Build", share_percent: 70, due_in_days: 21, done_means: ["All pages built"] }] }, { remainingMinor: 200000, now, deadline: null, existing: ["design"] });
  assert.equal(plan.milestones.length, 1, "milestones already on the contract are skipped");
  assert.equal(plan.milestones[0].amount_minor, 200000);
  assert.deepEqual(plan.milestones[0].done_means, ["All pages built"]);
  assert.equal(planFromBrief({ milestones: [] }, { remainingMinor: 100, now, deadline: null }), null);
});

test("the brief is stored by the assistant only and feeds the contract and its checklists", async () => {
  const sql = await read("supabase/migrations/20261130110500_ai_hiring_assistant.sql");
  assert.match(sql, /add column if not exists ai_brief jsonb/);
  assert.match(sql, /raise exception 'The job brief is written by the hiring assistant only'/);
  const fn = await read("supabase/functions/ai-hiring-assistant/index.ts");
  assert.match(fn, /if \(action === "update_draft"\)/);
  assert.match(fn, /from\("jobs"\)\.update\(\{ ai_brief: brief \}\)/);
  const delivery = await read("supabase/functions/ai-delivery-check/index.ts");
  assert.match(delivery, /return jsonResponse\(request, \{ criteria: plannedChecks, source: "plan" \}\)/);
  const page = await read("public/goworkora/features/assistant/experience.js");
  for (const text of ["What you’ll deliver", "Milestone plan", "Make this post stronger", "Edit sections", "See the post as freelancers will read it"]) assert.ok(page.includes(text), text);
});

test("features the client mentions in passing become deliverables", () => {
  const brief = buildBrief("A 5-page website for our physio clinic with online booking and a blog, integration with Xero", { level: "intermediate", engagement: "fixed", duration: "4 weeks", category: "Development & IT" });
  const items = brief.deliverables.map((item) => item.item);
  assert.ok(["Online booking", "Blog", "Integrations"].every((item) => items.includes(item)), items.join(", "));
  assert.equal(items.at(-1), "Handover", "the handover stays last");
  assert.ok(brief.must_have.includes("Has set up online booking or scheduling before"));
  assert.deepEqual(featuresFrom("a logo with a blog feel", "logo_brand"), [], "only for software and website projects");
});
