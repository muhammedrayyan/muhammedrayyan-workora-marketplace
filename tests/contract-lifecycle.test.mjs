import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { canCompleteContract, contractProgress, milestoneActions } from "../public/goworkora/features/contracts/workflow.js";
import { parseTrustAdminRoute } from "../public/goworkora/features/trust-admin/workflow.js";

const text = (path) => readFile(new URL(path, import.meta.url), "utf8");
const activeContract = { status: "active", funding_status: "not_funded" };

test("contract milestones expose funding, delivery, approval, and completion stages", () => {
  const draft = { status: "draft" };
  const awaitingFunding = { status: "awaiting_funding", funding_source: "unfunded" };
  const funded = { status: "funded" };
  const submitted = { status: "submitted" };
  const approved = { status: "approved", funding_source: "verified" };

  assert.ok(milestoneActions(draft, "client", activeContract).includes("request_funding"));
  assert.ok(milestoneActions(awaitingFunding, "client", activeContract).includes("fund_stripe_test"));
  assert.ok(milestoneActions(funded, "freelancer", activeContract).includes("start"));
  assert.ok(milestoneActions(submitted, "client", activeContract).includes("approve"));
  assert.ok(milestoneActions(approved, "client", activeContract).includes("release_stripe_test"));
  assert.equal(canCompleteContract(activeContract, "client", [approved, { status: "released" }]), true);
  assert.equal(canCompleteContract(activeContract, "client", [approved, submitted]), false);
  assert.equal(canCompleteContract(activeContract, "freelancer", [approved]), false);
  assert.equal(canCompleteContract({ status: "pending_funding" }, "client", [approved]), false);
});

test("contract progress reflects approved and underway milestones", () => {
  assert.deepEqual(contractProgress([
    { status: "draft" }, { status: "in_progress" }, { status: "submitted" },
    { status: "approved" }, { status: "released" }, { status: "cancelled" },
  ]), { totalCount: 6, completedCount: 2, inProgressCount: 2, percent: 33 });
  assert.deepEqual(contractProgress([]), { totalCount: 0, completedCount: 0, inProgressCount: 0, percent: 0 });
});

test("completed contract review links select or focus that contract", async () => {
  assert.deepEqual(parseTrustAdminRoute("#reviews?contract=contract-123"), { section: "reviews", id: null });
  const [contracts, reviews, styles] = await Promise.all([
    text("../public/goworkora/features/contracts/experience.js"),
    text("../public/goworkora/features/trust-admin/experience.js"),
    text("../public/goworkora/styles/features/contracts.css"),
  ]);
  assert.match(contracts, /href="#reviews\?contract=\$\{encodeURIComponent\(contract\.id\)\}"/);
  assert.match(contracts, /aria-label="Delivery progress"/);
  assert.match(contracts, /Resolve every milestone before completing this contract/);
  assert.match(reviews, /new URLSearchParams\(query\)\.get\('contract'\)/);
  assert.match(reviews, /data-contract-review=/);
  assert.match(reviews, /item\.id === requestedContractId \? 'selected'/);
  assert.match(contracts, /contract-app--\$\{context\.role\}/);
  assert.match(styles, /\.workspace-summary-grid/);
  assert.match(styles, /@media\(max-width:680px\)/);
});

test("database blocks contract completion while any milestone is unresolved", async () => {
  const migration = await text("../supabase/migrations/20260717190000_contracts_milestones_workflow.sql");
  assert.match(migration, /p_new_status = 'completed' and exists\s*\([\s\S]*?m\.status not in \('approved', 'released', 'refunded', 'cancelled'\)/);
});

test("milestone payment release and refund ask for confirmation, and contract alerts are announced", async () => {
  const contracts = await text("../public/goworkora/features/contracts/experience.js");
  const payments = await text("../public/goworkora/features/payments/experience.js");
  assert.match(contracts, /action === 'release' && !await confirmDialog\(/);
  assert.match(payments, /action === 'release' && !await confirmDialog\(/);
  assert.match(payments, /action === 'refund' && !await confirmDialog\(/);
  assert.match(contracts, /role="\$\{success \? 'status' : 'alert'\}"/);
  assert.match(contracts, /<label><span>Change the deadline<\/span><input id="wc-deadline" type="datetime-local"/);
  assert.match(contracts, /id="wc-reset-deadline" disabled>Reset<\/button>/, "the deadline can be put back before saving");
});

test("contract success messages are shown after the workspace re-renders, not wiped by it", async () => {
  const contracts = await text("../public/goworkora/features/contracts/experience.js");
  assert.match(contracts, /await renderWorkspace\(context\);\s*alert\(success, true\);/);
  assert.match(contracts, /await renderWorkspace\(context\);\s*alert\('Work submitted for client review\. Running the delivery check…', true\);/);
  assert.doesNotMatch(contracts, /alert\([^)]*, true\);\s*await renderWorkspace/);
});

test("the post-contract review link keeps its contract through canonical routing", async () => {
  const { legacyHashFromPath, pathFromLegacyHash } = await import("../public/goworkora/routing/site-routes.js");
  const id = "eb601e53-f4d5-42bb-9518-a7e7dfaebfd5";
  assert.equal(pathFromLegacyHash(`#reviews?contract=${id}`), `/app/reviews?contract=${id}`);
  assert.equal(legacyHashFromPath(`/app/reviews?contract=${id}`), `#reviews?contract=${id}`);
  assert.equal(pathFromLegacyHash("#reviews"), "/app/reviews");
  assert.equal(parseTrustAdminRoute(`#reviews?contract=${id}`).section, "reviews");
});

test("completing or cancelling a contract asks for confirmation first", async () => {
  const contracts = await text("../public/goworkora/features/contracts/experience.js");
  assert.match(contracts, /completed: \{ title: 'Complete this contract\?'/);
  assert.match(contracts, /cancelled: \{ title: 'Cancel this contract\?'/);
  assert.match(contracts, /const answer = confirmation \? await confirmDialog\(confirmation\) : true;\s*if \(!answer\) return;/);
  assert.match(contracts, /reason: \{ label: 'Why are you cancelling\? Both sides see this\.', minLength: 5/, "the cancel reason is asked for in the dialog");
});

test("Open dispute on a contract opens a protected dispute case for that contract", async () => {
  const contracts = await text("../public/goworkora/features/contracts/experience.js");
  const trust = await text("../public/goworkora/features/trust-admin/experience.js");
  assert.doesNotMatch(contracts, /data-contract-state="disputed"/, "the contract page must not only flip the status without a case");
  assert.match(contracts, /class="danger" href="#disputes\?contract=\$\{encodeURIComponent\(contract\.id\)\}">Open a dispute<\/a>/);
  assert.match(trust, /item\.id === requestedContractId \? ' selected' : ''/);
  const { legacyHashFromPath, pathFromLegacyHash } = await import("../public/goworkora/routing/site-routes.js");
  const id = "0b551bf7-c849-4ea6-894d-4b4b73485eac";
  assert.equal(pathFromLegacyHash(`#disputes?contract=${id}`), `/app/disputes?contract=${id}`);
  assert.equal(legacyHashFromPath(`/app/disputes?contract=${id}`), `#disputes?contract=${id}`);
});
