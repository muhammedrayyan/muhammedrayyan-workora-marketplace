import assert from "node:assert/strict";
import test from "node:test";

import { contractNextStep } from "../public/goworkora/features/contracts/next-step.js";

const active = { id: "c1", status: "active", contract_type: "fixed" };
const names = { client: "Harbourline Studio", freelancer: "Priya Raman" };
const ms = (id, status, extra = {}) => ({ id, title: `Milestone ${id}`, status, funding_source: "unfunded", ...extra });

test("the client is told the single most urgent thing", () => {
  const milestones = [ms("1", "awaiting_funding"), ms("2", "submitted", { funding_source: "verified" }), ms("3", "draft")];
  const next = contractNextStep({ contract: active, milestones, role: "client", names });
  assert.equal(next.tone, "action");
  assert.match(next.title, /Review “Milestone 2”/);
  assert.equal(next.milestoneId, "2");
  assert.equal(next.tab, "milestones");

  const fund = contractNextStep({ contract: active, milestones: [ms("1", "awaiting_funding"), ms("3", "draft")], role: "client", names });
  assert.match(fund.title, /Fund “Milestone 1”/);
  assert.match(fund.body, /Priya Raman can start/);

  const release = contractNextStep({ contract: active, milestones: [ms("1", "approved", { funding_source: "verified" })], role: "client", names });
  assert.match(release.title, /Release payment/);
});

test("a draft the freelancer has not agreed is a wait, not an action", () => {
  const draft = ms("1", "draft", { acceptance_criteria: ["Six posters"], criteria_freelancer_agreed_at: null });
  const next = contractNextStep({ contract: active, milestones: [draft], role: "client", names });
  assert.equal(next.tone, "waiting");
  assert.match(next.title, /Waiting for Priya Raman to agree/);
});

test("a contract with no milestones asks the client to add one and the freelancer to wait", () => {
  assert.equal(contractNextStep({ contract: active, milestones: [], role: "client", names }).title, "Add your first milestone");
  const waiting = contractNextStep({ contract: active, milestones: [], role: "freelancer", names });
  assert.equal(waiting.tone, "waiting");
  assert.match(waiting.title, /Harbourline Studio/);
});

test("the freelancer sees revise, start, submit, then waiting on review", () => {
  const order = [
    [[ms("1", "revision_requested", { funding_source: "verified" }), ms("2", "funded")], /Revise/],
    [[ms("2", "funded", { funding_source: "verified" }), ms("3", "in_progress")], /Start “Milestone 2”/],
    [[ms("3", "in_progress", { funding_source: "verified" })], /Submit “Milestone 3”/],
    [[ms("4", "submitted", { funding_source: "verified" })], /reviewing “Milestone 4”/],
    [[ms("5", "awaiting_funding")], /Waiting for Harbourline Studio to fund/],
  ];
  for (const [milestones, title] of order) assert.match(contractNextStep({ contract: active, milestones, role: "freelancer", names }).title, title);
});

test("finished, disputed and closed contracts show no card; paused contracts explain the pause", () => {
  for (const status of ["completed", "cancelled", "disputed"]) {
    assert.equal(contractNextStep({ contract: { ...active, status }, milestones: [ms("1", "submitted")], role: "client", names }), null);
  }
  assert.equal(contractNextStep({ contract: { ...active, status: "paused" }, milestones: [], role: "client", names }).tone, "action");
  assert.equal(contractNextStep({ contract: { ...active, status: "paused" }, milestones: [], role: "freelancer", names }).tone, "waiting");
  const done = contractNextStep({ contract: active, milestones: [ms("1", "released", { funding_source: "verified" })], role: "client", names });
  assert.equal(done.tone, "done");
  assert.equal(contractNextStep({ contract: active, milestones: [], role: "admin", names }), null);
});

test("hourly contracts point at the timesheet", () => {
  const hourly = { ...active, contract_type: "hourly" };
  const freelancer = contractNextStep({ contract: hourly, milestones: [], role: "freelancer", names });
  assert.equal(freelancer.tab, "timesheet");
  assert.equal(freelancer.tone, "action");
  assert.equal(contractNextStep({ contract: hourly, milestones: [], role: "client", names }).tone, "waiting");
});
