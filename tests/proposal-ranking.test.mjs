import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { normaliseReviews, rulesReview, signalFor } from "../supabase/functions/_shared/proposal-review.ts";
import { clientProposalGroup, proposalsForTab, rankingMarkup, tabCounts } from "../public/goworkora/features/jobs/proposal-ranking.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const job = {
  title: "Ferry timetable posters",
  description: "Design six printed timetable posters for our ferry terminals, legible from 3 metres, plus editable InDesign templates.",
  skills: ["InDesign", "Print Design"],
  questions: [{ id: "q1", label: "Share a print project you've delivered." }],
};

test("a proposal that answers the job reads as tailored; a stock one reads as templated", () => {
  const tailored = rulesReview(job, {
    id: "a",
    coverLetter: "I designed 14 timetable posters for Harbour Transit's ferry terminals in 2024, tested at 3 metres, and handed over InDesign templates their team still edits.",
    answers: { q1: "Bus network timetable posters for Metro Link, 2024, 40 stops, print and PDF." },
  });
  const stock = rulesReview(job, {
    id: "b",
    coverLetter: "Dear hiring manager, I hope this message finds you well. I am a highly skilled professional with a proven track record and I am confident that I am the perfect fit.",
    answers: {},
  });
  assert.equal(tailored.signal, "tailored", JSON.stringify(tailored));
  assert.equal(stock.signal, "templated", JSON.stringify(stock));
  assert.ok(stock.reasons.some((reason) => /stock phrases/.test(reason)));
  assert.ok(tailored.tailoring_score > stock.tailoring_score);
  assert.equal(signalFor(65), "tailored");
  assert.equal(signalFor(40), "mixed");
  assert.equal(signalFor(39), "templated");
});

test("Claude's answers are kept only for known proposals, clamped, and never accuse anyone of using AI", () => {
  const out = normaliseReviews({ assessments: [
    { proposal_id: "a", tailoring_score: 140, reasons: ["Mentions your ferry terminals", "Looks AI written"] },
    { proposal_id: "a", tailoring_score: 10, reasons: ["duplicate"] },
    { proposal_id: "zzz", tailoring_score: 50, reasons: ["unknown"] },
    { proposal_id: "b", tailoring_score: -5, reasons: [] },
  ] }, ["a", "b"]);
  assert.deepEqual(out.map((row) => [row.proposal_id, row.tailoring_score, row.signal]), [["a", 100, "tailored"], ["b", 0, "templated"]]);
  assert.deepEqual(out[0].reasons, ["Mentions your ferry terminals"]);
  assert.deepEqual(out[1].reasons, ["Assessed against your task post"]);
});

test("client proposal tabs: top matches per job, everything open, shortlisted, archived", () => {
  const proposals = [
    ...Array.from({ length: 7 }, (_, index) => ({ id: `p${index}`, job_id: "j1", status: "submitted", submitted_at: `2026-11-2${index}` })),
    { id: "s1", job_id: "j1", status: "shortlisted" },
    { id: "h1", job_id: "j1", status: "accepted" },
    { id: "r1", job_id: "j1", status: "rejected" },
    { id: "w1", job_id: "j2", status: "withdrawn" },
  ];
  const ranks = new Map(proposals.map((proposal, index) => [proposal.id, { score: 90 - index * 5 }]));
  assert.deepEqual(proposalsForTab("top", proposals, ranks).map((proposal) => proposal.id), ["p0", "p1", "p2", "p3", "p4"], "five best still in play");
  assert.equal(proposalsForTab("all", proposals, ranks).length, 9);
  assert.deepEqual(proposalsForTab("shortlisted", proposals, ranks).map((proposal) => proposal.id), ["s1", "h1"]);
  assert.deepEqual(proposalsForTab("archived", proposals, ranks).map((proposal) => proposal.id).sort(), ["r1", "w1"]);
  assert.deepEqual(tabCounts(proposals, new Map()), { top: 0, all: 9, shortlisted: 2, archived: 2 }, "nothing is a top match until ranked");
  assert.equal(clientProposalGroup("interview"), "shortlisted");
  const html = rankingMarkup({ score: 82, position: 1, signal: "templated", reasons: ["2 of 2 skills you asked for", "Looks templated"], signal_reasons: ["<b>Generic</b>"], signal_source: "rules" }, { showPosition: true });
  assert.match(html, /Match 82/);
  assert.match(html, /Looks templated/);
  assert.match(html, /&lt;b&gt;Generic&lt;\/b&gt;/, "reasons are escaped");
  assert.match(html, /not proof of who wrote it/);
});

test("only the job's hiring team sees rankings and writing signals; freelancers never do", async () => {
  const sql = await read("supabase/migrations/20261129140000_proposal_ranking.sql");
  assert.match(sql, /revoke all on public\.proposal_ai_signals from public, anon, authenticated;\ngrant select on public\.proposal_ai_signals to authenticated;/);
  assert.match(sql, /using \(public\.can_manage_job\(job_id\) or public\.can_view_company_job\(job_id\)\);/);
  assert.match(sql, /if public\.current_active_user\(\) is null or not \(public\.can_manage_job\(p_job_id\) or public\.can_view_company_job\(p_job_id\)\) then/);
  assert.match(sql, /case when completed = 0 then 0\.5/, "new freelancers are neutral, not penalised");
  const fn = await read("supabase/functions/assess-proposals/index.ts");
  assert.match(fn, /const access = await asClient\.rpc\("rank_job_proposals", \{ p_job_id: jobId \}\);/, "access is decided by the database as the caller");
  assert.match(fn, /const ruled = pending\.filter/, "the rule-based check covers anything AI did not");
  const prompt = await read("supabase/functions/_shared/proposal-review.ts");
  assert.match(prompt, /Judge content, never style\. Plain, simple, formal or non-native English is not a negative signal/);
});
