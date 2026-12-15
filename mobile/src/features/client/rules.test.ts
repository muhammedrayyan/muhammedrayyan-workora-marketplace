// Parity tests: the client rules ported to the app must behave exactly like
// the website helpers they came from (imported directly from public/goworkora).
import * as webCategories from "../../../../public/goworkora/shared/categories.js";
import * as webAccess from "../../../../public/goworkora/shared/client-access.js";
import * as webPrivacy from "../../../../public/goworkora/shared/public-privacy.js";
import * as webReport from "../../../../public/goworkora/shared/report-dialog.js";
import * as webPaymentMode from "../../../../public/goworkora/shared/payment-mode.js";
import * as webSecurity from "../../../../public/goworkora/shared/security.js";
import * as webJobs from "../../../../public/goworkora/features/jobs/workflow.js";
import * as webTalent from "../../../../public/goworkora/features/talent/workflow.js";
import * as webContracts from "../../../../public/goworkora/features/contracts/workflow.js";
import * as webPayments from "../../../../public/goworkora/features/payments/workflow.js";

import * as access from "./access";
import * as categories from "./categories";
import * as contracts from "./contracts/contractRules";
import * as jobs from "./jobs/jobRules";
import * as payments from "./payments/paymentRules";
import * as report from "./report";
import * as talent from "./talent/talentRules";

jest.mock("expo-crypto", () => ({ randomUUID: () => "12345678-aaaa-bbbb-cccc-1234567890ab" }));

// Error shapes the database, PostgREST and fetch actually produce.
const ERRORS: unknown[] = [
  null,
  "",
  "Failed to fetch",
  { message: "Network request failed" },
  { message: "new row violates row-level security policy for table \"jobs\"", code: "42501" },
  { message: "permission denied for function save_client_job" },
  { message: "Could not find the function public.save_client_job in the schema cache", code: "PGRST202" },
  { message: "Your profile needs to be approved before you can publish jobs." },
  { message: "x", hint: "profile_approval_required" },
  { message: "Account action is currently restricted" },
  { message: "Use a verified active client account" },
  { message: "Your company role cannot create jobs" },
  { message: "This job is only open to freelancers based in AU, NZ" },
  { message: "Only an active proposal can be declined" },
  { message: "The rejection reason is too long" },
  { message: "Not enough GoSparks" },
  { message: "Job is incomplete" },
  { message: "duplicate key value violates unique constraint", code: "23505" },
  { message: "This job is not accepting proposals" },
  { message: "Shortlist this application first" },
  { message: "Interview time must be at least five minutes in the future" },
  { message: "The offer amount is invalid" },
  { message: "The freelancer must accept an offer" },
  { message: "already applied to this job" },
  { message: "An active invitation already exists" },
  { message: "Freelancer not available for invitation" },
  { message: "Choose an open published job" },
  { message: "Invitation message must be between 20 and 2000 characters" },
  { message: "Invalid talent rate range" },
  { message: "Only clients can search" },
  { message: "Contract is on hold while a dispute is open" },
  { message: "Milestone already approved" },
  { message: "Requires verified funding" },
  { message: "Invalid milestone transition" },
  { message: "Milestones would total $5,000.00, more than the contract value" },
  { message: "Due date must be in the future" },
  { message: "Unsupported deliverable file" },
  { message: "JWT expired" },
  { message: "connected account requirements" },
  { message: "currency mismatch" },
  { message: "idempotency key reused" },
  { message: "FunctionsHttpError" },
  { message: "refund not allowed" },
  { message: "report_duplicate" },
  { message: "x", hint: "report_rate_limited" },
  { message: "You cannot report yourself" },
  { message: "evidence link invalid" },
  { message: "Details must be 20 to 2000 characters" },
  { message: "Subject could not be found" },
  { message: "Something odd" },
];

describe("categories", () => {
  it("matches the website list and legacy mapping", () => {
    expect([...categories.MARKETPLACE_CATEGORIES]).toEqual([...webCategories.MARKETPLACE_CATEGORIES]);
    for (const value of ["", "marketing", "Design and creative", "Engineering", "Custom thing", "DATA SCIENCE", null])
      expect(categories.canonicalCategory(value)).toBe(webCategories.canonicalCategory(value));
  });
});

describe("company role permissions", () => {
  const cases = [null, { companyId: null, companyRole: null }, ...["owner", "admin", "hiring_manager", "recruiter", "viewer", "billing", "member", null].map((role) => ({ companyId: "c1", companyRole: role }))];
  it("job management and recruiting match shared/client-access.js", () => {
    for (const item of cases) {
      expect(access.clientCanManageJobs(item)).toBe(webAccess.clientCanManageJobs(item));
      expect(access.clientCanRecruit(item)).toBe(webAccess.clientCanRecruit(item));
    }
  });
  it("only owner/admin/hiring_manager manage jobs; payments add billing; company edits are owner/admin", () => {
    const allowed = (fn: (value: access.AccessInput) => boolean) =>
      ["owner", "admin", "hiring_manager", "recruiter", "viewer", "billing", "member"].filter((role) => fn({ companyId: "c1", companyRole: role }));
    expect(allowed(access.clientCanManageJobs)).toEqual(["owner", "admin", "hiring_manager"]);
    expect(allowed(access.clientCanRecruit)).toEqual(["owner", "admin", "hiring_manager", "recruiter"]);
    expect(allowed(access.clientCanViewPayments)).toEqual(["owner", "admin", "hiring_manager", "billing"]);
    expect(allowed(access.clientCanManageCompany)).toEqual(["owner", "admin"]);
    expect(access.clientCanViewPayments({ companyId: null, companyRole: null })).toBe(true);
  });
  it("resolveClientAccess matches loadClientCompanyAccess for owners, members and inactive members", async () => {
    const scenarios = [
      { companyId: null, ownerUserId: null, membership: null },
      { companyId: "c1", ownerUserId: "u1", membership: null },
      { companyId: "c1", ownerUserId: "other", membership: { role: "recruiter", status: "active" } },
      { companyId: "c1", ownerUserId: "other", membership: { role: "hiring_manager", status: "suspended" } },
      { companyId: "c1", ownerUserId: "other", membership: null },
    ];
    for (const scenario of scenarios) {
      const fake = fakeSupabase(scenario);
      const web = await webAccess.loadClientCompanyAccess(fake, "u1");
      const mine = access.resolveClientAccess({ userId: "u1", ...scenario });
      expect({ ...mine, canViewPayments: undefined, canManageCompany: undefined }).toEqual({ ...web, canViewPayments: undefined, canManageCompany: undefined });
    }
  });
  it("scope filter matches scopeClientJobs", () => {
    const calls: string[] = [];
    const query = { or: (value: string) => (calls.push(`or:${value}`), query), eq: (column: string, value: string) => (calls.push(`eq:${column}=${value}`), query) };
    webAccess.scopeClientJobs(query, "u1", { companyId: "c1", canViewCompanyJobs: true });
    expect(calls[0]).toBe(`or:${access.clientScopeFilter("u1", { companyId: "c1", canViewCompanyJobs: true })}`);
    expect(access.clientScopeFilter("u1", { companyId: null, canViewCompanyJobs: true })).toBeNull();
  });
});

function fakeSupabase({ companyId, ownerUserId, membership }: { companyId: string | null; ownerUserId: string | null; membership: unknown }) {
  const result = (table: string) => {
    if (table === "client_profiles") return { data: { company_id: companyId }, error: null };
    if (table === "companies") return { data: { owner_user_id: ownerUserId }, error: null };
    return { data: membership, error: null };
  };
  return {
    from(table: string) {
      const builder = { select: () => builder, eq: () => builder, maybeSingle: async () => result(table) };
      return builder;
    },
  };
}

describe("job rules", () => {
  it("money conversion and slugs match the website", () => {
    for (const value of ["12.5", "0", "-1", "abc", "", 3, "1000.999"]) expect(jobs.majorToMinor(value)).toBe(webJobs.majorToMinor(value));
    for (const value of [null, 1250, 0, "99"]) expect(jobs.minorToMajor(value as number)).toBe(webJobs.minorToMajor(value));
    for (const title of ["Senior React Native engineer", "Café Ñandú design!!", "", "  --  "]) expect(jobs.jobSlug(title, "abcd1234")).toBe(webJobs.jobSlug(title, "abcd1234"));
    const slugCases: [string, string, string][] = [
      ["New title here", "", "draft"],
      ["Same base", "same-base-abcd1234", "draft"],
      ["Renamed draft", "old-title-copy-abcd1234", "draft"],
      ["Live job", "live-job-abcd1234", "published"],
    ];
    for (const [title, slug, status] of slugCases) expect(jobs.draftJobSlug(title, slug, status, "zzzz9999")).toBe(webJobs.draftJobSlug(title, slug, status, "zzzz9999"));
  });

  it("screening questions and RPC params match", () => {
    const questions = [{ id: "a", label: " Why you? ", required: 1 }, { label: "" }, { label: "Portfolio link", required: false }];
    expect(jobs.normalizeScreeningQuestions(questions)).toEqual(webJobs.normalizeScreeningQuestions(questions));
    const form = { ...jobs.jobFormFromRow(null), title: "Build a mobile app", description: "x".repeat(90), category: "Development & IT", budgetMin: "500", budgetMax: "", allowedCountries: "au, nz ,", screeningQuestions: [{ id: "q", label: " Q ", required: true }] };
    const payload = jobs.jobPayloadFromForm(form, { publish: false, job: { slug: "build-a-mobile-app-abcd1234", status: "draft" } });
    expect(payload.budget_max_minor).toBe(50000);
    expect(payload.allowed_countries).toEqual(["AU", "NZ"]);
    expect(payload.screening_questions).toEqual([{ id: "q", label: "Q", required: true }]);
    expect(payload.slug).toBe("build-a-mobile-app-abcd1234");
    const params = { jobId: "j1", payload, skillIds: ["s1", "s1", "s2"], publish: true };
    expect(jobs.clientJobRpcParams(params)).toEqual(webJobs.clientJobRpcParams(params as never));
  });

  it("validation matches validateJobDraft", () => {
    const future = jobs.toLocalDateTimeInput(new Date(Date.now() + 86400000 * 3));
    const past = jobs.toLocalDateTimeInput(new Date(Date.now() - 86400000));
    const base = jobs.jobFormFromRow(null);
    const forms = [
      base,
      { ...base, title: "Short", description: "Too short", category: "Design & Creative", budgetMin: "100" },
      { ...base, title: "A long enough title", description: "d".repeat(100), category: "Design & Creative", budgetMin: "100", budgetMax: "50" },
      { ...base, title: "A long enough title", description: "d".repeat(100), category: "Design & Creative", engagementType: "hourly", hourlyMin: "0", applicationDeadline: past },
      { ...base, title: "A long enough title", description: "d".repeat(100), category: "Design & Creative", budgetMin: "100", applicationDeadline: future, currency: "XYZ" },
      { ...base, screeningQuestions: Array.from({ length: 11 }, (_, i) => ({ id: String(i), label: `Q${i}`, required: false })) },
    ];
    for (const form of forms)
      for (const forPublish of [false, true])
        for (const skillIds of [[], ["s1"]] as string[][]) expect(jobs.validateJobDraft(form, { forPublish, skillIds })).toEqual(webJobs.validateJobDraft(form, { forPublish, skillIds: skillIds as never[] }));
  });

  it("error wording matches safeMarketplaceError (app wording only for the schema-cache case)", () => {
    for (const error of ERRORS) {
      const web = webJobs.safeMarketplaceError(error);
      const mine = jobs.jobsMarketplaceError(error);
      if (/Refresh the page/.test(web)) expect(mine).toBe("This GoWorkora service is being updated. Pull to refresh and try again.");
      else expect(mine).toBe(web);
    }
  });

  it("My jobs actions follow the website buttons per status", () => {
    expect(jobs.jobManageActions("draft", true)).toEqual(["edit", "proposals", "duplicate", "publish", "cancel"]);
    expect(jobs.jobManageActions("published", true)).toEqual(["edit", "proposals", "duplicate", "pause", "close", "cancel"]);
    expect(jobs.jobManageActions("paused", true)).toEqual(["edit", "proposals", "duplicate", "reopen", "cancel"]);
    expect(jobs.jobManageActions("closed", true)).toEqual(["edit", "proposals", "duplicate", "reopen"]);
    expect(jobs.jobManageActions("filled", true)).toEqual(["edit", "proposals", "duplicate"]);
    expect(jobs.jobManageActions("published", false)).toEqual([]);
  });

  it("editor wording: drafts vs live jobs", () => {
    expect(jobs.editorWording(null)).toMatchObject({ eyebrow: "New task", save: "Save draft", note: "Drafts remain private." });
    expect(jobs.editorWording({ status: "published" })).toMatchObject({ save: "Save changes", note: "Changes are visible to freelancers as soon as you save." });
    expect(jobs.editorWording({ status: "paused" }).note).toBe("This task is paused. Reopen it from My tasks when you are ready.");
  });
});

describe("deadline local-time round trip", () => {
  const zones = ["UTC", "Pacific/Auckland", "America/Los_Angeles", "Asia/Kolkata"];
  const original = process.env.TZ;
  afterAll(() => {
    process.env.TZ = original;
  });
  it.each(zones)("keeps the picked wall-clock time in %s and matches the website", (zone) => {
    process.env.TZ = zone;
    for (const iso of ["2026-12-01T03:30:00.000Z", "2027-03-28T01:15:00.000Z", "2026-07-15T23:59:00.000Z"]) {
      const local = jobs.toLocalDateTimeInput(iso);
      expect(local).toBe(webJobs.toLocalDateTimeInput(iso));
      expect(jobs.fromLocalDateTimeInput(local)).toBe(webJobs.fromLocalDateTimeInput(local));
      expect(jobs.fromLocalDateTimeInput(local)).toBe(iso);
    }
    const picked = new Date(2026, 11, 24, 17, 0);
    const value = jobs.toLocalDateTimeInput(picked);
    expect(value).toBe("2026-12-24T17:00");
    expect(jobs.localDateTimeToDate(value)?.getTime()).toBe(picked.getTime());
    expect(jobs.fromLocalDateTimeInput("")).toBeNull();
    expect(jobs.toLocalDateTimeInput("not a date")).toBe("");
  });
});

describe("talent rules", () => {
  const filters: talent.TalentFilters = { ...talent.EMPTY_TALENT_FILTERS, query: " react ", skillSlugs: ["react"], rateMin: "20", currency: "USD", country: "au", timezoneMin: "-600", timezoneMax: "-180", verified: true, minimumRating: "4.5", minimumContracts: "2", sort: "rating", page: 3 };
  it("search_freelancers arguments match", () => {
    for (const value of [talent.EMPTY_TALENT_FILTERS, filters, { ...filters, sort: "bogus", page: 0 }])
      for (const savedOnly of [false, true]) expect(talent.talentRpcArgs(value, { savedOnly })).toEqual(webTalent.talentRpcArgs(value, { savedOnly }));
  });
  it("errors, labels and regions match", () => {
    for (const error of ERRORS) expect(talent.safeTalentError(error)).toBe(webTalent.safeTalentError(error));
    for (const offset of [0, 330, -480, 765, null]) expect(talent.timezoneLabel(offset)).toBe(webTalent.timezoneLabel(offset));
    for (const value of [null, 4500, 0]) expect(talent.formatTalentRate(value, "USD")).toBe(webTalent.formatTalentRate(value, "USD"));
    expect(talent.talentTimezoneRegion(filters)).toBe(webTalent.talentTimezoneRegion(filters));
    for (const region of ["europe-africa", "nope"]) expect(talent.timezoneRangeForRegion(region)).toEqual(webTalent.timezoneRangeForRegion(region));
    expect(talent.TALENT_TIMEZONE_REGIONS).toEqual(webTalent.TALENT_TIMEZONE_REGIONS);
  });
  it("public privacy matches", () => {
    for (const value of ["Ada Lovelace", "ada@example.com", "Call +64 21 555 1234", "www.ada.dev", "", null]) {
      expect(talent.safePublicDisplayName(value)).toBe(webPrivacy.safePublicDisplayName(value));
      expect(talent.safePublicProfessionalTitle(value)).toBe(webPrivacy.safePublicProfessionalTitle(value));
    }
  });
  it("invite guard refuses jobs the freelancer already applied to", () => {
    const applied = new Set(["j1"]);
    expect(talent.inviteProblem({ jobId: "j1", message: "x".repeat(30), appliedJobIds: applied, name: "Ada" })).toBe(
      "Ada has already applied to this task. Review their proposal instead of sending an invitation.",
    );
    expect(talent.inviteProblem({ jobId: "j2", message: "too short", appliedJobIds: applied, name: "Ada" })).toBe("Write a personalized invitation message of at least 20 characters.");
    expect(talent.inviteProblem({ jobId: "j2", message: talent.INVITE_COPY.defaultMessage("Ada"), appliedJobIds: applied, name: "Ada" })).toBeNull();
  });
});

describe("report rules", () => {
  it("match shared/report-dialog.js", () => {
    expect(report.REPORT_CATEGORIES).toEqual(webReport.REPORT_CATEGORIES);
    for (const error of ERRORS) expect(report.reportErrorMessage(error)).toBe(webReport.reportErrorMessage(error));
    const inputs = [
      { category: "", details: "", evidenceUrl: "" },
      { category: "scam_fraud", details: "short", evidenceUrl: "" },
      { category: "scam_fraud", details: "x".repeat(30), evidenceUrl: "ftp://bad" },
      { category: "other", details: "x".repeat(30), evidenceUrl: "https://example.com/proof" },
    ];
    for (const input of inputs) expect(report.validateReport(input)).toBe(webReport.validateReport(input));
  });
});

describe("contract rules and the milestone budget guard", () => {
  const fixed = { contract_type: "fixed", total_value_minor: 300000 };
  const milestones = [
    { id: "m1", status: "draft", amount_minor: 100000 },
    { id: "m2", status: "draft", amount_minor: 150000 },
    { id: "m3", status: "cancelled", amount_minor: 900000 },
  ];
  it("milestoneBudget matches the website", () => {
    const cases: [object, object[], object][] = [
      [fixed, milestones, {}],
      [fixed, milestones, { editingId: null, amountMinor: 50000 }],
      [fixed, milestones, { editingId: null, amountMinor: 60000 }],
      [fixed, milestones, { editingId: "m2", amountMinor: 200000 }],
      [fixed, milestones, { editingId: "m2", amountMinor: 210000 }],
      [{ contract_type: "hourly", total_value_minor: null }, milestones, { editingId: null, amountMinor: 999999 }],
      [{ contract_type: "fixed", total_value_minor: 100000 }, milestones, { editingId: "m2", amountMinor: 120000 }],
    ];
    for (const [contract, rows, options] of cases)
      expect(contracts.milestoneBudget(contract as never, rows as never, options)).toEqual(webContracts.milestoneBudget(contract, rows, options));
  });
  it("blocks only increases that go over the contract value", () => {
    expect(contracts.milestoneBudget(fixed, milestones, { editingId: null, amountMinor: 50000 }).over).toBe(false);
    expect(contracts.milestoneBudget(fixed, milestones, { editingId: null, amountMinor: 50001 }).over).toBe(true);
    // Already over: lowering an amount is allowed so the plan can be fixed.
    expect(contracts.milestoneBudget({ contract_type: "fixed", total_value_minor: 100000 }, milestones, { editingId: "m2", amountMinor: 120000 }).over).toBe(false);
    const money = (minor: number) => `$${(minor / 100).toFixed(2)}`;
    expect(contracts.milestoneBudgetMessage(contracts.milestoneBudget(fixed, milestones, { amountMinor: 20000 }), money).text).toBe(
      "Milestones planned: $2700.00 of $3000.00 contract value · $300.00 left to plan.",
    );
    expect(contracts.milestoneBudgetMessage(contracts.milestoneBudget(fixed, milestones, { amountMinor: 60000 }), money)).toEqual({
      text: "Milestones would total $3100.00, more than the $3000.00 contract value. Lower this amount or cancel another draft milestone.",
      over: true,
    });
  });
  it("validation, actions, progress and errors match", () => {
    const now = Date.now();
    for (const draft of [
      { title: "", amount: "0", dueAt: null },
      { title: "x".repeat(181), amount: "-5", dueAt: "garbage" },
      { title: "Design", amount: "100", dueAt: new Date(now - 1000).toISOString() },
      { title: "Design", amount: "100", dueAt: new Date(now + 86400000).toISOString() },
    ])
      expect(contracts.validateMilestoneDraft(draft)).toEqual(webContracts.validateMilestoneDraft(draft));
    for (const status of ["pending_funding", "active", "paused", "completed", "disputed"]) {
      for (const role of ["client", "freelancer"] as const) expect(contracts.contractActions({ status }, role)).toEqual(webContracts.contractActions({ status }, role));
      for (const milestone of [
        { status: "draft", funding_source: "unfunded" },
        { status: "awaiting_funding", funding_source: "unfunded" },
        { status: "submitted", funding_source: "verified" },
        { status: "approved", funding_source: "verified" },
        { status: "funded", funding_source: "verified" },
      ])
        for (const role of ["client", "freelancer"] as const) expect(contracts.milestoneActions(milestone, role, { status })).toEqual(webContracts.milestoneActions(milestone, role, { status }));
      expect(contracts.canCompleteContract({ status }, "client", milestones)).toBe(webContracts.canCompleteContract({ status }, "client", milestones));
    }
    expect(contracts.contractProgress(milestones)).toEqual(webContracts.contractProgress(milestones));
    for (const error of ERRORS) expect(contracts.safeContractError(error)).toBe(webContracts.safeContractError(error));
  });
});

describe("payment rules", () => {
  it("match features/payments/workflow.js and shared/payment-mode.js", () => {
    for (const error of ERRORS) expect(payments.safePaymentError(error)).toBe(webPayments.safePaymentError(error));
    for (const milestone of [
      { status: "awaiting_funding", funding_source: "unfunded" },
      { status: "approved", funding_source: "verified" },
      { status: "in_progress", funding_source: "verified" },
      { status: "draft", funding_source: null },
    ])
      for (const role of ["client", "freelancer", "viewer"]) expect(payments.milestonePaymentActions(milestone, role)).toEqual(webPayments.milestonePaymentActions(milestone, role));
    const transactions = [
      { id: "1", contract_id: "c", milestone_id: "m", transaction_type: "funding", status: "succeeded", amount_minor: 1000, platform_fee_minor: 0, net_amount_minor: 1000, currency: "aud", created_at: "" },
      { id: "2", contract_id: "c", milestone_id: "m", transaction_type: "release", status: "succeeded", amount_minor: 1000, platform_fee_minor: 100, net_amount_minor: 900, currency: "AUD", created_at: "" },
      { id: "3", contract_id: "c", milestone_id: "m", transaction_type: "refund", status: "pending", amount_minor: 500, platform_fee_minor: 0, net_amount_minor: 500, currency: "USD", created_at: "" },
    ];
    expect(payments.transactionTotalsByCurrency(transactions, ["NZD", null])).toEqual(webPayments.transactionTotalsByCurrency(transactions, ["NZD", null]));
    expect(payments.transactionTotalsByCurrency([], [])).toEqual(webPayments.transactionTotalsByCurrency([], []));
    for (const flags of [null, {}, { stripe_live_payments: true }] as Record<string, boolean>[])
      for (const environment of ["production", "development"]) expect(payments.isStripeTestMode(flags, environment)).toBe(webPaymentMode.isStripeTestMode(flags, environment));
    for (const testMode of [true, false]) {
      const mine = payments.paymentCopy(testMode);
      const web = webPaymentMode.paymentCopy(testMode);
      for (const key of ["badge", "fundingHint", "sidebarTitle", "sidebarBody", "releaseDone", "lockTitle", "lockBody"] as const) expect(mine[key]).toBe(web[key]);
      expect(mine.submitted("Fund")).toBe(web.submitted("Fund"));
    }
    for (const url of ["https://checkout.stripe.com/c/pay/x", "http://checkout.stripe.com/x", "https://evil.example.com", "https://user:pw@checkout.stripe.com/x", "https://express.stripe.com/a", 42])
      expect(payments.safeStripeNavigationUrl(url)).toBe(webSecurity.safeStripeNavigationUrl(url));
  });
  it("explains an unavailable checkout instead of the generic failure", () => {
    expect(payments.paymentActionError({ name: "FunctionsHttpError", message: "Edge Function returned a non-2xx status code" })).toBe(payments.PAYMENT_SERVICE_UNAVAILABLE);
    expect(payments.paymentActionError({ name: "FunctionsHttpError", message: "permission denied" })).toBe("Your account cannot perform this payment action.");
    expect(payments.paymentActionError({ message: "odd" })).toBe("The payment action could not be completed. Please try again.");
  });
});
