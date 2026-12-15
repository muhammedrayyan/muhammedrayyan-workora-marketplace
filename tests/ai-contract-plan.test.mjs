import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Node strips the TypeScript types; the module has no Deno or network APIs.
const { normalisePlan, planPrompt, PLAN_MODEL, PLAN_SCHEMA } = await import("../supabase/functions/_shared/ai-plan.ts");

const NOW = new Date("2026-12-01T00:00:00Z");
const draft = (milestones) => ({ summary: "  Three steps.  ", questions_for_client: ["One?", "Two?", "Three?", "Four?"], milestones });
const milestone = (share, days, extra = {}) => ({
  title: `Milestone ${share}`, description: "Work", share_percent: share, due_in_days: days,
  done_means: ["A file exists", "x"], tasks: [{ title: "Do it", details: "", estimate_hours: 2.3 }], ...extra,
});

test("amounts always add up exactly to the money left, whatever shares Claude returns", () => {
  for (const [remaining, shares] of [[240000, [25, 40, 35]], [100001, [33, 33, 33]], [99999, [10, 90]], [50000, [70, 70, 70]]]) {
    const plan = normalisePlan(draft(shares.map((share, index) => milestone(share, 7 * (index + 1)))), { remainingMinor: remaining, now: NOW, deadline: null });
    assert.equal(plan.milestones.reduce((sum, item) => sum + item.amount_minor, 0), remaining, `${remaining} split ${shares}`);
    assert.ok(plan.milestones.every((item) => Number.isInteger(item.amount_minor) && item.amount_minor > 0));
  }
});

test("due dates move forward, start tomorrow at the earliest and respect the deadline", () => {
  const plan = normalisePlan(draft([milestone(30, 0), milestone(30, 0), milestone(40, 400)]), {
    remainingMinor: 90000, now: NOW, deadline: new Date("2026-12-20T00:00:00Z"),
  });
  const dates = plan.milestones.map((item) => item.due_at.slice(0, 10));
  assert.deepEqual(dates, ["2026-12-02", "2026-12-03", "2026-12-20"]);
});

test("text is trimmed and lists are capped before anything reaches the database", () => {
  const plan = normalisePlan(draft([milestone(100, 5, { title: "  Spaced   out  ", tasks: Array.from({ length: 20 }, (_, i) => ({ title: `Task ${i}`, details: "", estimate_hours: -3 })) })]), {
    remainingMinor: 1000, now: NOW, deadline: null,
  });
  const [only] = plan.milestones;
  assert.equal(only.title, "Spaced out");
  assert.deepEqual(only.done_means, ["A file exists"], "checks shorter than three characters are dropped");
  assert.equal(only.tasks.length, 15);
  assert.equal(only.tasks[0].estimate_hours, 0.25, "hours are clamped to a positive quarter hour");
  assert.equal(plan.summary, "Three steps.");
  assert.equal(plan.questions.length, 3);
  assert.throws(() => normalisePlan(draft([]), { remainingMinor: 1000, now: NOW, deadline: null }), /no milestones/);
  assert.throws(() => normalisePlan(draft([milestone(1, 1), milestone(99, 2)]), { remainingMinor: 50, now: NOW, deadline: null }), /too small/);
});

test("the prompt carries the brief inside tags and the schema matches what the server reads", async () => {
  const prompt = planPrompt({
    jobTitle: 'Logo "refresh"', jobDescription: "Brief text", category: null, experienceLevel: null, estimatedDuration: null,
    skills: ["Figma"], contractTitle: "Logo", currency: "USD", remainingMinor: 150000, existingMilestones: ["Research"],
    deadline: null, today: "2026-12-01",
  });
  assert.match(prompt, /Budget left to plan: 1500\.00 USD/);
  assert.match(prompt, /<job_post title="Logo 'refresh'">\nBrief text\n<\/job_post>/);
  assert.match(prompt, /plan only the remaining work\): Research/);
  assert.equal(PLAN_MODEL, "claude-opus-5-5");
  assert.deepEqual(PLAN_SCHEMA.properties.milestones.items.required, ["title", "description", "share_percent", "due_in_days", "done_means", "tasks"]);
  const fn = await readFile(new URL("../supabase/functions/ai-contract-plan/index.ts", import.meta.url), "utf8");
  assert.match(fn, /fallbacks: "default"/);
  assert.match(fn, /stop_reason === "refusal"/);
  assert.match(fn, /contract\.data\.client_user_id !== user\.id/, "only the contract's client can draft a plan");
});

test("without an API key the planner says AI is not switched on, not a payment error", async () => {
  const fn = await readFile(new URL("../supabase/functions/ai-contract-plan/index.ts", import.meta.url), "utf8");
  // Without a key, a job written with "Hire with AI" still yields its own plan; otherwise the planner says AI is off.
  assert.match(fn, /if \(!apiKey\) \{\n[\s\S]{0,400}planFromBrief\(job\.data\?\.ai_brief[\s\S]{0,500}throw new PublicError\("AI planning isn't switched on yet/);
  // On the Free plan (trial over) it says AI plans are part of Pro, with a 402 the app turns into "Upgrade".
  assert.match(fn, /const gate = await aiKeyFor\(supabase, user\.id\);/);
  assert.match(fn, /if \(gate\.locked\) throw new PublicError\(lockedMessage\(gate\.entitlement, "AI contract plans"\), 402, "ai_upgrade_required"\);/);
  const shared = await readFile(new URL("../supabase/functions/_shared/workora.ts", import.meta.url), "utf8");
  assert.doesNotMatch(shared, /secure payment service could not complete/);
});
