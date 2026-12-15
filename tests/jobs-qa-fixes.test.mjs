import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  draftJobSlug,
  fromLocalDateTimeInput,
  isCountryRestricted,
  jobAvailabilityMessage,
  jobClosedReason,
  jobsFiltersFromQuery,
  jobsQueryFromFilters,
  parseJobsRoute,
  safeMarketplaceError,
  toLocalDateTimeInput,
} from "../public/goworkora/features/jobs/workflow.js";
import { safeTalentError } from "../public/goworkora/features/talent/workflow.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("H-6: the proposal deadline round-trips through the editor without shifting", () => {
  const previous = process.env.TZ;
  try {
    for (const zone of ["Pacific/Auckland", "America/Los_Angeles", "Asia/Kolkata", "UTC"]) {
      process.env.TZ = zone;
      const stored = "2026-12-03T22:30:00.000Z";
      const input = toLocalDateTimeInput(stored);
      assert.match(input, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, zone);
      // Saving the untouched value gives back the same instant, every time.
      assert.equal(fromLocalDateTimeInput(input), stored, zone);
      assert.equal(fromLocalDateTimeInput(toLocalDateTimeInput(fromLocalDateTimeInput(input))), stored, zone);
    }
    process.env.TZ = "Pacific/Auckland";
    // 22:30 UTC on 3 Dec is 11:30 on 4 Dec in Auckland (NZDT, UTC+13): the input shows local wall time.
    assert.equal(toLocalDateTimeInput("2026-12-03T22:30:00.000Z"), "2026-12-04T11:30");
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
  assert.equal(toLocalDateTimeInput(null), "");
  assert.equal(toLocalDateTimeInput("not a date"), "");
  assert.equal(fromLocalDateTimeInput(""), null);
});

test("L-5: a renamed draft gets a slug from its new title; published jobs keep their URL", () => {
  assert.equal(draftJobSlug("Brand refresh", "", "draft", "abcd1234"), "brand-refresh-abcd1234");
  // Duplicated job renamed while still a draft.
  assert.equal(draftJobSlug("Packaging design for tea", "brand-refresh-copy-1a2b3c4d", "draft", "99887766"), "packaging-design-for-tea-99887766");
  // Same title as the slug: keep the existing slug.
  assert.equal(draftJobSlug("Brand refresh (copy)", "brand-refresh-copy-1a2b3c4d", "draft", "99887766"), "brand-refresh-copy-1a2b3c4d");
  // Published, paused and closed jobs keep their public link.
  for (const status of ["published", "paused", "closed"]) {
    assert.equal(draftJobSlug("Totally new title", "brand-refresh-1a2b3c4d", status, "99887766"), "brand-refresh-1a2b3c4d");
  }
});

test("L-4: Find Work filters survive the URL round trip", () => {
  const filters = { query: "logo", category: "Design & Creative", engagement: "hourly", experience: "expert", sort: "budget-high", onlySaved: true, page: 3 };
  const query = jobsQueryFromFilters(filters);
  assert.deepEqual(jobsFiltersFromQuery(query), filters);
  assert.equal(jobsQueryFromFilters({ query: "", category: "all", engagement: "all", experience: "all", sort: "newest", page: 1 }), "");
  const route = parseJobsRoute(`#jobs?${query}`);
  assert.equal(route.view, "discover");
  assert.equal(route.query, "logo");
  assert.equal(route.engagement, "hourly");
  assert.equal(route.experience, "expert");
  assert.equal(route.sort, "budget-high");
  assert.equal(route.onlySaved, true);
  assert.equal(route.page, 3);
  // Unknown values fall back to defaults instead of breaking the page.
  assert.deepEqual(jobsFiltersFromQuery("engagement=x&sort=y&page=-2"), { query: "", category: "all", engagement: "all", experience: "all", sort: "newest", onlySaved: false, page: 1 });
  // The saved-jobs page keeps its own flag.
  assert.equal(parseJobsRoute("#jobs?saved=1").savedOnly, true);
});

test("L-15: job availability messages are specific", () => {
  assert.equal(jobClosedReason({ status: "filled" }), "filled");
  assert.equal(jobClosedReason({ status: "closed" }), "closed");
  assert.equal(jobClosedReason({ status: "published", application_deadline: "2000-01-01T00:00:00Z" }), "deadline_passed");
  assert.equal(jobClosedReason({ status: "published", application_deadline: null }), null);
  assert.match(jobAvailabilityMessage("filled").title, /filled/i);
  assert.match(jobAvailabilityMessage("closed").title, /closed/i);
  assert.match(jobAvailabilityMessage("unknown").title, /not found/i);
  assert.equal(isCountryRestricted({ allowed_countries: ["au", " NZ "] }, "nz"), false);
  assert.equal(isCountryRestricted({ allowed_countries: ["AU"] }, "NZ"), true);
  assert.equal(isCountryRestricted({ allowed_countries: ["AU"] }, null), true);
  assert.equal(isCountryRestricted({ allowed_countries: [] }, "NZ"), false);
  assert.equal(safeMarketplaceError({ message: "This job is only open to freelancers based in AU, NZ" }), "This task is only open to freelancers based in AU, NZ.");
});

test("M-3: inviting an existing applicant explains why it was refused", () => {
  assert.match(safeTalentError({ message: "This freelancer has already applied to this job" }), /already applied/);
});

test("job editor and proposal form wiring for the QA fixes", async () => {
  const jobs = await read("public/goworkora/features/jobs/experience.js");
  // H-6: the deadline is pre-filled in local time, not UTC.
  assert.doesNotMatch(jobs, /toISOString\(\)\.slice\(0,16\)/);
  assert.match(jobs, /applicationDeadline:toLocalDateTimeInput\(job\?\.application_deadline\)/);
  // H-5: attachments are listed and upload failures are reported.
  assert.match(jobs, /from\('job_attachments'\)\.select\(/);
  assert.match(jobs, /createSignedUrls\(/);
  assert.match(jobs, /failedUploads\.push\(file\.name\)/);
  // M-2: published jobs use job wording.
  assert.match(jobs, /eyebrow:'Edit task',save:'Save changes',saved:'Changes saved\.'/);
  // M-4: validation runs before the Sparks confirmation.
  assert.ok(jobs.indexOf("const validation=validateProposalDraft") < jobs.indexOf("title:`Submit for ${applicationCost} Sparks?`"));
  assert.match(jobs, /Draft saved\. You can come back and finish it any time\./);
  // M-6 / L-12 / L-13 / M-11 / L-15.
  assert.match(jobs, /createUnsavedGuard\(\{form:editorForm/);
  assert.match(jobs, /createUnsavedGuard\(\{form:proposalForm/);
  assert.match(jobs, /title:'Pause this task\?'/);
  assert.match(jobs, /title:'Close this task\?'/);
  assert.match(jobs, /rpc\('reject_proposal'/);
  assert.match(jobs, /rpc\('get_job_client_summary'/);
  assert.match(jobs, /rpc\('get_job_availability'/);
  const guard = await read("public/goworkora/features/jobs/unsaved-guard.js");
  assert.match(guard, /addEventListener\('beforeunload'/);
  assert.match(guard, /window.addEventListener\('popstate', \(event\) => \{ active\?.handlePopState\(event\); \}\)/);
  const profile = await read("public/goworkora/features/profile/experience.js");
  assert.match(profile, /mountTalentProfileActions\(/);
});

test("round 2: /app/jobs keeps Find Work filters for freelancers", async () => {
  const { legacyHashFromPath } = await import("../public/goworkora/routing/site-routes.js");
  assert.equal(legacyHashFromPath("/app/jobs?q=logo&category=Design", "freelancer"), "#jobs?q=logo&category=Design");
  assert.equal(legacyHashFromPath("/app/jobs?status=open", "client"), "#jobs/manage?status=open", "the client task list keeps its filter");
  const jobs = await read("public/goworkora/features/jobs/experience.js");
  assert.ok(jobs.includes("(?:find-work|app\\/jobs)"));
});

test("round 2: payment totals use the account's currencies", async () => {
  const { transactionTotalsByCurrency } = await import("../public/goworkora/features/payments/workflow.js");
  assert.deepEqual(transactionTotalsByCurrency([], ["AUD"]), [["AUD", { funded: 0, released: 0, fees: 0, refunded: 0 }]]);
  assert.deepEqual(transactionTotalsByCurrency([], []).map(([code]) => code), ["USD"]);
  const rows = [
    { currency: "AUD", status: "succeeded", transaction_type: "funding", amount_minor: 5000 },
    { currency: "NZD", status: "succeeded", transaction_type: "funding", amount_minor: 700 },
    { currency: "AUD", status: "failed", transaction_type: "funding", amount_minor: 9999 },
  ];
  assert.deepEqual(transactionTotalsByCurrency(rows, ["AUD"]).map(([code, totals]) => [code, totals.funded]), [["AUD", 5000], ["NZD", 700]]);
  const payments = await read("public/goworkora/features/payments/experience.js");
  // Only the contract client gets fund/release/refund buttons.
  assert.ok(payments.includes("contractMap.get(milestone.contract_id)?.client_user_id !== user.id ? 'viewer' : role"));
});

test("round 2: job page states for hired, restricted and country-limited freelancers", async () => {
  const jobs = await read("public/goworkora/features/jobs/experience.js");
  assert.ok(jobs.includes("You were hired for this task"));
  assert.ok(jobs.includes('href="#contracts/${esc(hiredContract.id)}"'));
  assert.ok(jobs.includes("rpc('account_has_restriction',{p_user_id:user.id,p_scope:'proposal_submission'})"));
  assert.ok(jobs.includes("ACCOUNT_RESTRICTED_MESSAGE"));
  assert.ok(jobs.includes("data-action=\"draft\" ${countryBlocked?'disabled':''}"));
  assert.ok(jobs.includes("createSignedUrl(row.file_path,3600,{download:row.file_name||true})"));
});
