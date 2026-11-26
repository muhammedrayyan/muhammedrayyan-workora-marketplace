import * as webCategories from "../../../../public/goworkora/shared/categories.js";
import * as webJobs from "../../../../public/goworkora/features/jobs/workflow.js";
import {
  activeFilterCount,
  applicationCost,
  canonicalCategory,
  DEFAULT_JOB_FILTERS,
  filterAndSortJobs,
  invitationIsActive,
  invitationNote,
  isCountryRestricted,
  JOB_AVAILABILITY_MESSAGES,
  JOB_CATEGORIES,
  JOB_ENGAGEMENTS,
  JOB_EXPERIENCE_LEVELS,
  JOB_PAGE_SIZE,
  JOB_SORTS,
  jobAvailabilityMessage,
  jobClosedReason,
  jobKeyColumn,
  LEGACY_CATEGORY_MAP,
  majorToMinor,
  minorToMajor,
  normalizeScreeningQuestions,
  proposalApprovalNotice,
  proposalTab,
  rejectionNote,
  submitConfirmation,
  validateProposalDraft,
  type JobRow,
} from "./jobs";

const job = (overrides: Partial<JobRow>): JobRow => ({
  id: "j",
  slug: "s",
  title: "Title",
  description: "Description",
  category: "Design & Creative",
  experience_level: "intermediate",
  engagement_type: "fixed",
  location_type: "remote",
  budget_min_minor: 1000,
  budget_max_minor: 2000,
  hourly_min_minor: null,
  hourly_max_minor: null,
  currency: "USD",
  published_at: "2026-11-01T00:00:00Z",
  application_deadline: null,
  ...overrides,
});

const JOBS: JobRow[] = [
  job({ id: "a", title: "Logo design", category: "design and creative", published_at: "2026-11-03T00:00:00Z", budget_max_minor: 5000, skillNames: ["Figma"] }),
  job({ id: "b", title: "API build", category: "Development & IT", engagement_type: "hourly", hourly_min_minor: 4000, hourly_max_minor: 9000, experience_level: "expert", application_deadline: "2026-12-01T00:00:00Z" }),
  job({ id: "c", title: "Blog posts", category: "writing", published_at: "2026-11-05T00:00:00Z", experience_level: "entry", application_deadline: "2026-11-20T00:00:00Z" }),
  job({ id: "d", title: "Managed team", category: "Admin & Support", engagement_type: "managed", budget_max_minor: null }),
];

describe("categories parity", () => {
  it("matches the web list and legacy map", () => {
    expect([...JOB_CATEGORIES]).toEqual([...webCategories.MARKETPLACE_CATEGORIES]);
    expect(LEGACY_CATEGORY_MAP).toEqual(webCategories.LEGACY_CATEGORY_MAP);
    for (const value of ["", "  ", "Writing", "design and creative", "Unknown thing", null, "DEVELOPMENT & IT", "finance"]) {
      expect(canonicalCategory(value)).toBe(webCategories.canonicalCategory(value));
    }
  });
});

describe("Find Work rules parity", () => {
  it("shares constants", () => {
    expect(JOB_PAGE_SIZE).toBe(webJobs.JOB_PAGE_SIZE);
    expect([...JOB_ENGAGEMENTS]).toEqual(webJobs.JOB_ENGAGEMENTS);
    expect([...JOB_EXPERIENCE_LEVELS]).toEqual(webJobs.JOB_EXPERIENCE_LEVELS);
    expect([...JOB_SORTS]).toEqual(webJobs.JOB_SORTS);
    expect(JOB_AVAILABILITY_MESSAGES).toEqual(webJobs.JOB_AVAILABILITY_MESSAGES);
  });

  const cases = [
    {},
    { query: "figma" },
    { query: "API" },
    { category: "Design & Creative" },
    { category: "Writing & Translation" },
    { engagement: "hourly" },
    { experience: "entry" },
    { sort: "deadline" as const },
    { sort: "budget-high" as const },
    { savedOnly: true, savedIds: new Set(["b", "d"]) },
    { query: "o", sort: "budget-high" as const, category: "all", engagement: "all" },
  ];
  it.each(cases.map((filters, index) => [index, filters]))("filters and sorts like the web (%i)", (_index, filters) => {
    const ids = (list: { id: string }[]) => list.map((item) => item.id);
    expect(ids(filterAndSortJobs(JOBS, filters))).toEqual(ids(webJobs.filterAndSortJobs(JOBS, filters)));
  });

  it("counts active filters", () => {
    expect(activeFilterCount(DEFAULT_JOB_FILTERS)).toBe(0);
    expect(activeFilterCount({ ...DEFAULT_JOB_FILTERS, sort: "deadline", savedOnly: true, query: "x" })).toBe(2);
  });
});

describe("job page rules parity", () => {
  const now = Date.parse("2026-11-26T00:00:00Z");
  it("explains why a job is closed", () => {
    const samples = [
      null,
      job({ status: "published" }),
      job({ status: "filled" }),
      job({ status: "draft" }),
      job({ status: "paused" }),
      job({ status: "published", application_deadline: "2026-11-01T00:00:00Z" }),
      job({ status: "published", application_deadline: "2027-01-01T00:00:00Z" }),
    ];
    for (const sample of samples) expect(jobClosedReason(sample, now)).toBe(webJobs.jobClosedReason(sample, now));
    for (const reason of ["filled", "closed", "nope", undefined, "deadline_passed"]) expect(jobAvailabilityMessage(reason)).toEqual(webJobs.jobAvailabilityMessage(reason));
  });

  it("applies country restrictions", () => {
    const samples: [Partial<JobRow>, unknown][] = [
      [{ allowed_countries: [] }, "NZ"],
      [{ allowed_countries: ["AU"] }, "NZ"],
      [{ allowed_countries: ["au", " nz "] }, "nz"],
      [{ allowed_countries: ["AU"] }, null],
      [{ allowed_countries: null }, null],
    ];
    for (const [value, country] of samples) expect(isCountryRestricted(job(value), country)).toBe(webJobs.isCountryRestricted(job(value), country));
  });

  it("normalizes screening questions and validates proposals", () => {
    const questions = [{ id: "q1", label: "Why you?", required: true }, { label: "Portfolio link", required: false }, { label: "  " }, { id: "q3", label: "Rate?", required: 1 }];
    expect(normalizeScreeningQuestions(questions)).toEqual(webJobs.normalizeScreeningQuestions(questions));
    const proposals: { coverLetter: string; budget?: string; rate?: string; answers?: Record<string, string> }[] = [
      { coverLetter: "short", budget: "0", answers: {} },
      { coverLetter: "x".repeat(40), budget: "100", answers: { q1: "Because", q3: " " } },
      { coverLetter: "x".repeat(41), rate: "-1", answers: { q1: "a", q3: "b" } },
      { coverLetter: "", rate: "50", answers: undefined },
    ];
    for (const engagement of ["fixed", "hourly"]) {
      const target = { engagement_type: engagement, screening_questions: questions };
      for (const proposal of proposals) {
        for (const forSubmit of [false, true]) {
          expect(validateProposalDraft(proposal, target, { forSubmit })).toEqual(webJobs.validateProposalDraft(proposal, target, { forSubmit }));
        }
      }
    }
  });

  it("converts money and job keys like the web", () => {
    for (const value of ["12.5", "0", "-3", "abc", "", 99.999, null]) expect(majorToMinor(value)).toBe(webJobs.majorToMinor(value));
    for (const value of [1250, 0, null, undefined]) expect(minorToMajor(value)).toBe(webJobs.minorToMajor(value));
    expect(jobKeyColumn("6fb45b4d-fc83-4e1f-8c16-5e96868b0110")).toBe("id");
    expect(jobKeyColumn("logo-design-12345678")).toBe("slug");
  });
});

describe("proposal copy", () => {
  it("confirms the GoSparks cost after validation and keeps invitations free", () => {
    expect(submitConfirmation(4).title).toBe("Submit for 4 GoSparks?");
    expect(submitConfirmation(0).message).toBe("Your proposal goes to the client. This invitation does not use GoSparks.");
    expect(applicationCost({ application_credit_cost: 6 }, true)).toBe(0);
    expect(applicationCost({ application_credit_cost: null }, false)).toBe(4);
  });

  it("groups statuses into tabs and shows the client note only on declines", () => {
    expect(["draft", "submitted", "viewed", "interview", "shortlisted", "accepted", "rejected", "withdrawn"].map(proposalTab)).toEqual([
      "drafts",
      "submitted",
      "submitted",
      "submitted",
      "shortlisted",
      "hired",
      "declined",
      "declined",
    ]);
    expect(rejectionNote({ status: "rejected", rejection_reason: "We hired someone else." })).toBe("We hired someone else.");
    expect(rejectionNote({ status: "rejected", rejection_reason: "  " })).toBeNull();
    expect(rejectionNote({ status: "withdrawn", rejection_reason: "x" })).toBeNull();
  });

  it("explains approval locks like the web", () => {
    expect(proposalApprovalNotice({ status: "approved", locked: false })).toBeNull();
    expect(proposalApprovalNotice({ status: "pending", locked: true })?.body).toBe(
      "Profiles are usually reviewed within 2 working days. You can save this proposal as a draft meanwhile.",
    );
    expect(proposalApprovalNotice({ status: "draft", locked: true })?.showProfileLink).toBe(true);
    expect(proposalApprovalNotice({ status: "rejected", locked: true })?.title).toBe("Your profile was not approved");
  });

  it("handles invitation states", () => {
    const now = Date.parse("2026-11-26T00:00:00Z");
    expect(invitationIsActive({ status: "pending", job_status: "published", expires_at: "2026-12-01T00:00:00Z" }, now)).toBe(true);
    expect(invitationIsActive({ status: "pending", job_status: "published", expires_at: "2026-11-01T00:00:00Z" }, now)).toBe(false);
    expect(invitationIsActive({ status: "viewed", job_status: "paused", expires_at: null }, now)).toBe(false);
    expect(invitationNote({ status: "accepted", job_status: "filled" })).toBe("You responded to this invitation. This position has been filled.");
    expect(invitationNote({ status: "pending", job_status: "closed" })).toBe("The client closed this job.");
    expect(invitationNote({ status: "pending", job_status: "published" })).toBe("");
  });
});
