import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  CLIENT_TASK_FILTERS,
  bidAgainstBudget,
  clientHiringStage,
  clientTaskFilter,
  clientTaskNextStep,
  clientTaskProposalCounts,
  formatMoneyRange,
  joinDoneMeans,
  jobsForClientFilter,
  safeMarketplaceError,
  splitDoneMeans,
} from "../public/goworkora/features/jobs/workflow.js";
import { clientEscrowSummary, clientNextActions, moneyWithCurrency, proposalRowAction } from "../public/goworkora/features/client/workspace.js";

const source = (path) => readFile(new URL(`../public/goworkora/${path}`, import.meta.url), "utf8");

test("a budget with equal ends shows one figure", () => {
  // Currency symbols depend on the machine's locale, so compare shapes.
  assert.match(formatMoneyRange(300000, 300000, "USD"), /^[^–]*3,000\.00$/);
  assert.match(formatMoneyRange(300000, null, "USD"), /^[^–]*3,000\.00$/);
  assert.match(formatMoneyRange(200000, 300000, "USD"), /2,000\.00 – \S*3,000\.00$/);
  assert.match(formatMoneyRange(2500, 4000, "USD", "/hr"), /25\.00 – \S*40\.00\/hr$/);
});

test("every task status gets one plain next step", () => {
  const job = { slug: "logo", status: "published" };
  assert.equal(clientTaskNextStep({ ...job, status: "draft" }).action.href, "#jobs/logo/edit");
  assert.match(clientTaskNextStep(job, { fresh: 2, total: 2 }).title, /2 new proposals/);
  assert.equal(clientTaskNextStep(job, { fresh: 1, total: 1 }).action.label, "Review proposal");
  assert.equal(clientTaskNextStep(job, { shortlisted: 1, total: 1 }).action.label, "Compare and decide");
  assert.equal(clientTaskNextStep(job, {}).action.href, "#talent");
  assert.deepEqual(clientTaskNextStep({ ...job, status: "paused" }).action, { kind: "state", state: "published", label: "Reopen task" });
  assert.equal(clientTaskNextStep({ ...job, status: "filled" }).action.href, "#contracts");
  assert.equal(clientTaskNextStep({ ...job, status: "cancelled" }).action, null);
});

test("proposal counts leave archived proposals out", () => {
  assert.deepEqual(clientTaskProposalCounts([{ status: "submitted" }, { status: "viewed" }, { status: "shortlisted" }, { status: "accepted" }, { status: "rejected" }, { status: "withdrawn" }]), { total: 4, fresh: 2, shortlisted: 1, hired: 1 });
});

test("task filters respect dashboard ?status= links", () => {
  const jobs = ["draft", "published", "paused", "filled", "closed", "cancelled"].map((status) => ({ status }));
  assert.equal(clientTaskFilter("draft"), "draft");
  assert.equal(clientTaskFilter("bogus"), "all");
  assert.equal(jobsForClientFilter(jobs, "published").length, 2);
  assert.equal(jobsForClientFilter(jobs, "closed").length, 2);
  assert.equal(jobsForClientFilter(jobs, "all").length, jobs.length);
  assert.equal(CLIENT_TASK_FILTERS.length, 5);
});

test("the done-means checklist round-trips through the description", () => {
  const body = "Build a Shopify store.\n\nTo apply\nShare two stores.";
  const joined = joinDoneMeans(body, ["Store live", "- Payments tested", ""]);
  assert.equal(joined, `${body}\n\nDone means:\n- Store live\n- Payments tested`);
  assert.deepEqual(splitDoneMeans(joined), { body, items: ["Store live", "Payments tested"] });
  // Hire with AI drafts use "Done means" with bullets and may continue after a blank line.
  const ai = "Intro\n\nDone means\n• Files handed over\n• Summary delivered\n\nTo apply\nTell us how.";
  assert.deepEqual(splitDoneMeans(ai), { body: "Intro\n\nTo apply\nTell us how.", items: ["Files handed over", "Summary delivered"] });
  assert.deepEqual(splitDoneMeans("No checklist here"), { body: "No checklist here", items: [] });
  assert.equal(joinDoneMeans("Only text", []), "Only text");
});

test("hiring steps follow the proposal", () => {
  assert.equal(clientHiringStage({ proposal: { status: "viewed" } }).current, 0);
  assert.equal(clientHiringStage({ proposal: { status: "shortlisted" } }).current, 1);
  assert.equal(clientHiringStage({ proposal: { status: "interview" } }).current, 2);
  assert.equal(clientHiringStage({ proposal: { status: "shortlisted" }, offer: { status: "pending" } }).current, 3);
  assert.match(clientHiringStage({ proposal: { status: "accepted" }, contract: { status: "pending_funding" } }).next, /Fund the first milestone/);
  assert.equal(clientHiringStage({ proposal: { status: "rejected" } }).current, -1);
});

test("bids are compared with the task budget", () => {
  const job = { engagement_type: "fixed", budget_min_minor: 100000, budget_max_minor: 200000 };
  assert.equal(bidAgainstBudget(150000, job), "Within budget");
  assert.equal(bidAgainstBudget(50000, job), "Below budget");
  assert.equal(bidAgainstBudget(250000, job), "25% over budget");
  assert.equal(bidAgainstBudget(250000, {}), "");
});

test("server messages that pass through say task, not job", () => {
  assert.equal(safeMarketplaceError({ message: "This job is only open to freelancers based in NZ" }), "This task is only open to freelancers based in NZ.");
});

test("escrow summary shows what is held, released and due, and labels non-USD money", () => {
  const rows = clientEscrowSummary([
    { status: "funded", amount_minor: 1000, currency: "USD" },
    { status: "submitted", amount_minor: 500, currency: "USD" },
    { status: "released", amount_minor: 700, currency: "USD" },
    { status: "awaiting_funding", amount_minor: 900, currency: "AUD" },
  ]);
  assert.deepEqual(rows.map((row) => row.currency), ["USD", "AUD"]);
  assert.equal(rows[0].heldMinor, 1500);
  assert.equal(rows[0].releasedMinor, 700);
  assert.equal(rows[1].awaitingCount, 1);
  assert.doesNotMatch(moneyWithCurrency(150000, "USD"), / USD$/);
  assert.match(moneyWithCurrency(150000, "AUD"), / AUD$/);
});

test("the dashboard lists real next actions with direct links, money first", () => {
  const actions = clientNextActions({
    canManageJobs: true,
    jobs: [{ id: "j1", slug: "logo", title: "Logo", status: "published" }, { id: "j2", slug: "site", title: "Site", status: "draft" }],
    proposals: [{ job_id: "j1", status: "submitted" }, { job_id: "j1", status: "viewed" }, { job_id: "j1", status: "rejected" }],
    contracts: [{ id: "c1", title: "Logo contract" }],
    milestones: [{ contract_id: "c1", title: "Sketches", status: "awaiting_funding", amount_minor: 30000, currency: "USD" }, { contract_id: "c1", title: "Final", status: "submitted", amount_minor: 50000, currency: "USD" }],
    conversations: [{ unread_count: 2 }],
  });
  assert.deepEqual(actions.map((item) => item.kind), ["approve", "fund", "proposals", "messages", "draft"]);
  assert.equal(actions[0].href, "/app/contracts/c1");
  assert.equal(actions[2].title, "2 new proposals: Logo");
  assert.equal(actions[2].href, "/app/jobs/logo/proposals");
  assert.equal(actions[4].href, "/app/jobs/site/edit");
  assert.equal(proposalRowAction("submitted"), "Review");
  assert.equal(proposalRowAction("shortlisted"), "Decide");
});

test("client screens keep the new guidance in place", async () => {
  const jobs = await source("features/jobs/experience.js");
  assert.match(jobs, /function ownerTaskPanel\(/);
  assert.match(jobs, /Compare side by side/);
  assert.match(jobs, /showEditorErrors\(editorForm,validation/);
  assert.match(jobs, /aria-invalid/);
  assert.match(jobs, /Send this offer to \$\{name\}\?/, "the offer is confirmed before it is sent");
  assert.match(jobs, /What happens next/);
  assert.match(jobs, /OFFER_FEE_NOTE/);
  assert.match(jobs, /Confirm the proposed time to open the call room/);
  const payments = await source("features/payments/experience.js");
  assert.match(payments, /In escrow now/);
  assert.match(payments, /Fund “\$\{title\}”\?/, "funding asks for confirmation");
  assert.match(payments, /data-payment="refund"/, "refunds stay reachable");
  const dashboard = await source("features/client/workspace.js");
  assert.match(dashboard, /Hire your first freelancer in three steps/);
  const talent = await source("features/talent/experience.js");
  assert.doesNotMatch(talent, />Organize</);
  assert.doesNotMatch(talent, /Country code</);
});
