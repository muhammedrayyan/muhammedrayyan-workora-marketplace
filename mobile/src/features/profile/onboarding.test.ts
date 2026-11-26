import * as webCategories from "../../../../public/goworkora/shared/categories.js";
import * as webFormat from "../../../../public/goworkora/shared/profile-format.js";
import * as webReview from "../../../../public/goworkora/shared/profile-review.js";
import * as webPrivacy from "../../../../public/goworkora/shared/public-privacy.js";
import * as webRegions from "../../../../public/goworkora/shared/regions.js";
import * as web from "../../../../public/goworkora/features/profile/onboarding.js";

import type { WizardState } from "@/api/profile";
import { profileSaveError, ProfileUserError } from "@/api/profile";

import * as categories from "./categories";
import * as native from "./onboarding";
import { freelancerStatusBadges, publicProfilePath } from "./overview";
import * as regions from "./regions";
import * as review from "./review";
import { applyCountry, applyTimezone, removeWork, timezoneHint, toggleInList } from "./wizardState";

// Jest runs in Node; the app's tsconfig has no Node types, so declare the bits used here.
declare const __dirname: string;
declare function require(name: "fs"): { readFileSync(path: string, encoding: "utf8"): string };
const experienceSource = require("fs").readFileSync(`${__dirname}/../../../../public/goworkora/features/profile/experience.js`, "utf8");
// experience.js escapes nothing in its message strings, so verbatim checks work.
const inExperience = (text: string) => expect(experienceSource.includes(text)).toBe(true);

const CONTACT_SAMPLES = [
  "",
  "I design brands",
  "mail me at ada@example.com",
  "see https://example.com",
  "www.portfolio",
  "visit mysite.com today",
  "call +64 21 555 0123",
  "since 2019 I have shipped 120 projects",
  "12345678",
  "123456789",
  "brand.co.nz",
];

describe("onboarding rules (parity with features/profile/onboarding.js)", () => {
  it("uses the same steps, limits and progress", () => {
    expect(native.CLIENT_ONBOARDING_STEPS).toEqual(web.CLIENT_ONBOARDING_STEPS);
    expect(native.FREELANCER_ONBOARDING_STEPS).toEqual(web.FREELANCER_ONBOARDING_STEPS);
    expect([native.MIN_BIO_LENGTH, native.MIN_SKILLS, native.MAX_SKILLS, native.MAX_SPECIALTIES]).toEqual([
      web.MIN_BIO_LENGTH,
      web.MIN_SKILLS,
      web.MAX_SKILLS,
      web.MAX_SPECIALTIES,
    ]);
    expect(native.HIRING_CATEGORIES).toEqual(web.HIRING_CATEGORIES);
    expect(native.CONTACT_DETAILS_MESSAGE).toBe(web.CONTACT_DETAILS_MESSAGE);
    for (const role of ["client", "freelancer"]) {
      for (const step of [0, 1, 2, 3, 4, 5]) {
        expect(native.onboardingProgress(role, step)).toBe(web.onboardingProgress(role, step));
      }
      expect(native.onboardingProgress(role, 2, true)).toBe(100);
    }
  });

  it("normalises and validates slugs and contact details identically", () => {
    for (const value of ["Ada Lovelace", "  ", "ab", "Ünïcode--name!!", "a".repeat(90), "-x-"]) {
      expect(native.normalizeProfileSlug(value)).toBe(web.normalizeProfileSlug(value));
      expect(native.validateProfileSlug(value)).toBe(web.validateProfileSlug(value));
    }
    for (const sample of CONTACT_SAMPLES) expect(native.containsContactDetails(sample)).toBe(web.containsContactDetails(sample));
    expect(native.normalizeSpecialties(" Brand identity, ,Packaging  design,Brand identity")).toEqual(
      web.normalizeSpecialties(" Brand identity, ,Packaging  design,Brand identity"),
    );
  });

  const clientCases: Record<string, unknown>[] = [
    {},
    { firstName: "Ada" },
    { firstName: "Ada", lastName: "L" },
    { firstName: "Ada", lastName: "L", countryCode: "NZ" },
    { firstName: "Ada", lastName: "L", countryCode: "NZ", timezone: "Pacific/Auckland", phone: "abc" },
    { firstName: "Ada", lastName: "L", countryCode: "NZ", timezone: "Pacific/Auckland", phone: "+64 21 555" },
    { independentClient: null },
    { independentClient: true },
    { independentClient: false },
    { independentClient: false, companyName: "Acme" },
    { independentClient: false, companyName: "Acme", companySize: "2-10" },
    { independentClient: false, companyName: "Acme", companySize: "2-10", industry: "Tech", companyWebsite: "ftp://x" },
    { independentClient: false, companyName: "Acme", companySize: "2-10", industry: "Tech", companyWebsite: "http://acme.test" },
    { hiringCategories: [] },
    { hiringCategories: ["Data Science"] },
    { hiringCategories: ["Data Science"], typicalProjectSize: "ongoing" },
    { hiringCategories: ["Data Science"], typicalProjectSize: "ongoing", preferredEngagementType: "hourly" },
    { hiringCategories: ["Data Science"], typicalProjectSize: "ongoing", preferredEngagementType: "hourly", hiringUrgency: "now" },
    { billingCountry: "NZ" },
    { billingCountry: "NZ", preferredCurrency: "NZD" },
    { billingCountry: "NZ", preferredCurrency: "NZD", acceptedTerms: true },
    { billingCountry: "NZ", preferredCurrency: "NZD", acceptedTerms: true, acceptedPrivacy: true },
  ];

  it.each([1, 2, 3, 4])("validates client step %i with the same messages", (step) => {
    for (const values of clientCases) expect(native.validateClientStep(step, values)).toBe(web.validateClientStep(step, values));
  });

  const freelancerCases: Record<string, unknown>[] = [
    {},
    { firstName: "Ada", lastName: "L", countryCode: "NZ" },
    { firstName: "Ada", lastName: "L", countryCode: "NZ", city: "Wellington", timezone: "Pacific/Auckland" },
    { firstName: "Ada", lastName: "L", countryCode: "NZ", city: "Wellington", timezone: "Pacific/Auckland", hasAvatar: true, phone: "12" },
    { primaryCategory: "Design & Creative", availableCategories: ["Data Science"] },
    { primaryCategory: "Design & Creative" },
    { primaryCategory: "Design & Creative", specialties: "a,b,c,d" },
    { primaryCategory: "Design & Creative", specialties: "x".repeat(61) },
    { primaryCategory: "Design & Creative", specialties: "Brand", professionalTitle: "ok" },
    { primaryCategory: "Design & Creative", specialties: "Brand", professionalTitle: "Designer ada@example.com" },
    { primaryCategory: "Design & Creative", specialties: "Brand", professionalTitle: "Designer", experienceLevel: "" },
    { primaryCategory: "Design & Creative", specialties: "Brand", professionalTitle: "Designer", experienceLevel: "expert", yearsExperience: "81" },
    { primaryCategory: "Design & Creative", specialties: "Brand", professionalTitle: "Designer", experienceLevel: "expert", yearsExperience: "4", skillIds: ["a"] },
    {
      primaryCategory: "Design & Creative",
      specialties: "Brand",
      professionalTitle: "Designer",
      experienceLevel: "expert",
      yearsExperience: "4",
      skillIds: Array.from({ length: 16 }, (_, index) => String(index)),
    },
    { bio: "short" },
    { bio: "x".repeat(120) + " ada@example.com" },
    { bio: "x".repeat(120), hourlyRate: "0" },
    { bio: "x".repeat(120), hourlyRate: "40", currency: "" },
    { bio: "x".repeat(120), hourlyRate: "40", currency: "USD", weeklyCapacity: "200" },
    { bio: "x".repeat(120), hourlyRate: "40", currency: "USD", weeklyCapacity: "20", languages: [{ code: "" }] },
    { bio: "x".repeat(120), hourlyRate: "40", currency: "USD", weeklyCapacity: "20", languages: [{ code: "en" }] },
    { links: { linkedin: "http://linkedin.com/x" } },
    { links: { github: "nope" } },
    { links: { website: "http://site.test" } },
    { links: { website: "mailto:x" } },
    { acceptedTerms: true },
    { acceptedTerms: true, acceptedPrivacy: true },
  ];

  it.each([1, 2, 3, 4, 5])("validates freelancer step %i with the same messages", (step) => {
    for (const values of freelancerCases) expect(native.validateFreelancerStep(step, values)).toBe(web.validateFreelancerStep(step, values));
  });

  it("scores profile strength the same way", () => {
    for (const role of ["client", "freelancer"]) {
      for (const values of [...clientCases, ...freelancerCases, { hasAvatar: true, workCount: 1, educationCount: 2, portfolioCount: 1, links: { github: "x" } }]) {
        expect(native.profileStrength(role, values)).toEqual(web.profileStrength(role, values));
      }
    }
  });

  it("validates uploads and builds the same storage paths", () => {
    const files = [
      null,
      { type: "image/gif", size: 10 },
      { type: "image/png", size: 0 },
      { type: "image/png", size: 6 * 1024 * 1024 },
      { type: "image/jpeg", size: 9 * 1024 * 1024 },
      { type: "image/webp", size: 1000 },
    ];
    for (const file of files) {
      expect(native.validateProfileUpload(file, "avatar")).toBe(web.validateProfileUpload(file, "avatar"));
      expect(native.validateProfileUpload(file, "portfolio")).toBe(web.validateProfileUpload(file, "portfolio"));
    }
    const file = { type: "image/webp", size: 1000 };
    expect(native.safeAssetPath("user-1", file, "avatar", "uuid")).toBe(web.safeAssetPath("user-1", file, "avatar", "uuid"));
    expect(native.safeAssetPath("user-1", { type: "image/jpeg", size: 5 }, "portfolio", "id")).toBe("user-1/portfolio-id.jpg");
    expect(() => native.safeAssetPath("a@b.co", file, "avatar", "uuid")).toThrow("A valid authenticated user ID is required.");
    expect(native.companyLogoPath("company-1", "image/png", "abc")).toBe("company-1/abc.png");
  });

  it("summarises a member's local time like the web", () => {
    const reference = new Date("2026-03-01T20:52:00Z");
    for (const zone of ["", "Pacific/Auckland", "Not/AZone"]) {
      expect(native.timezoneOverlapSummary(zone, reference)).toBe(web.timezoneOverlapSummary(zone, reference));
    }
  });
});

describe("profile editor wording (features/profile/experience.js)", () => {
  it("uses the website's option lists", () => {
    for (const [code, name] of native.COUNTRIES) inExperience(`['${code}','${name}']`);
    for (const [code, name] of native.LANGUAGES) inExperience(`['${code}','${name}']`);
    for (const [value, label] of [...native.LANGUAGE_LEVELS, ...native.PROJECT_SIZES, ...native.ENGAGEMENT_TYPES, ...native.HIRING_URGENCIES]) {
      inExperience(`['${value}','${label}']`);
    }
    for (const [value, label] of [...native.EXPERIENCE_LEVELS, ...native.AVAILABILITY_OPTIONS]) inExperience(`['${value}','${label}']`);
    inExperience(`const currencies=[${native.CURRENCIES.map((value) => `'${value}'`).join(",")}]`);
    inExperience(`const timezones=[${native.ONBOARDING_TIMEZONES.map((value) => `'${value}'`).join(",")}]`);
    for (const [role, name] of Object.entries(native.COMPANY_ROLE_NAMES)) inExperience(`${role}:'${name}'`);
  });

  it("uses the website's entry validation messages", () => {
    const work = native.blankWorkEntry();
    const messages = [
      native.validateWorkHistoryEntry({ ...work, jobTitle: "x" }),
      native.validateWorkHistoryEntry({ ...work, companyName: "x" }),
      native.validateWorkHistoryEntry({ ...work, companyName: "x", jobTitle: "y" }),
      native.validateWorkHistoryEntry({ ...work, companyName: "x", jobTitle: "y", startDate: "2024-01-01" }),
      native.validateWorkHistoryEntry({ ...work, companyName: "x", jobTitle: "y", startDate: "2024-01-01", endDate: "2023-01-01" }),
      native.validateEducationEntry({ ...native.blankEducationEntry(), qualification: "BSc" }),
      native.validateEducationEntry({ ...native.blankEducationEntry(), institution: "Uni" }),
      native.validateEducationEntry({ ...native.blankEducationEntry(), institution: "Uni", qualification: "BSc", startYear: "1800" }),
      native.validateEducationEntry({ ...native.blankEducationEntry(), institution: "Uni", qualification: "BSc", endYear: "3000" }),
      native.validateEducationEntry({ ...native.blankEducationEntry(), institution: "Uni", qualification: "BSc", startYear: "2020", endYear: "2019" }),
    ];
    for (const message of messages) {
      expect(message).toBeTruthy();
      inExperience(`'${message}'`);
    }
    expect(native.validateWorkHistoryEntry(work)).toBeNull();
    expect(native.validateWorkHistoryEntry({ ...work, companyName: "x", jobTitle: "y", startDate: "2024-01-01", currentlyWorking: true })).toBeNull();
    expect(native.validateWorkHistoryEntry({ ...work, companyName: "x", jobTitle: "y", startDate: "March 2024", currentlyWorking: true })).toBe(
      native.DATE_FORMAT_MESSAGE,
    );
  });

  it("labels the submit button like the web", () => {
    const base = { role: "freelancer", reviewStatus: "draft", complete: false };
    expect(native.submitLabel({ ...base, step: 1 })).toBe("Save and continue");
    expect(native.submitLabel({ ...base, step: 5 })).toBe("Submit for approval");
    expect(native.submitLabel({ ...base, step: 5, complete: true, reviewStatus: "changes_requested" })).toBe("Resubmit for approval");
    expect(native.submitLabel({ ...base, step: 5, complete: true, reviewStatus: "approved" })).toBe("Save profile");
    expect(native.submitLabel({ ...base, step: 2, saving: true })).toBe("Saving…");
    for (const label of ["Save and continue", "Submit for approval", "Resubmit for approval", "Save profile"]) inExperience(`'${label}'`);
  });

  it("explains save failures with the website's messages", () => {
    expect(profileSaveError(new ProfileUserError("Enter your city."))).toBe("Enter your city.");
    expect(profileSaveError({ code: "23514", message: "Some required profile details are missing", details: "city,photo" })).toBe(
      "Some required details are missing: City, Profile photo.",
    );
    expect(profileSaveError({ code: "23505", message: "duplicate key companies_slug_key" })).toBe(
      "A company with that web address already exists. Try a slightly different company name.",
    );
    expect(profileSaveError({ code: "23505", message: "freelancer_profiles_profile_slug_key" })).toBe("That public profile URL is already taken. Choose another one.");
    expect(profileSaveError({ message: "Your profile needs to be approved before you can do this." })).toBe(
      "Your profile needs to be approved before you can do this.",
    );
    expect(profileSaveError({ message: "boom" })).toBe("We couldn’t save that step. Check your details and try again.");
    inExperience("'We couldn’t save that step. Check your details and try again.'");
    inExperience("`Some required details are missing: ${labels.join(', ')}.`");
  });
});

describe("shared helpers (parity with shared/*.js)", () => {
  it("regions", () => {
    expect(regions.COUNTRY_CODES).toEqual(webRegions.COUNTRY_CODES);
    expect(regions.TIMEZONES).toEqual(webRegions.TIMEZONES);
    expect(regions.COUNTRY_PRIMARY_TIMEZONES).toEqual(webRegions.COUNTRY_PRIMARY_TIMEZONES);
    for (const code of ["nz", "US", " gb ", "", "XX", null]) {
      expect(regions.primaryTimezoneForCountry(code)).toBe(webRegions.primaryTimezoneForCountry(code));
    }
    expect(regions.timezoneChoices("Europe/Vienna")[0]).toBe("Europe/Vienna");
    expect(regions.timezoneLabel("America/Sao_Paulo")).toBe("America/Sao Paulo");
  });

  it("categories", () => {
    expect(categories.MARKETPLACE_CATEGORIES).toEqual(webCategories.MARKETPLACE_CATEGORIES);
    expect(categories.LEGACY_CATEGORY_MAP).toEqual(webCategories.LEGACY_CATEGORY_MAP);
    for (const value of ["marketing", "DATA SCIENCE", "Underwater basket weaving", "", null]) {
      expect(categories.canonicalCategory(value)).toBe(webCategories.canonicalCategory(value));
    }
  });

  it("profile format", () => {
    for (const value of ["2021-03-01", "2021", "2021-13", "", null, "March"]) expect(native.formatMonthYear(value)).toBe(webFormat.formatMonthYear(value));
    for (const [start, end, current] of [
      ["2021-03-01", "2023-06-01", false],
      ["2021-03-01", null, true],
      ["", "2023-06-01", false],
      ["", "", true],
      ["", "", false],
    ] as const) {
      expect(native.formatDateRange(start, end, { current })).toBe(webFormat.formatDateRange(start, end, { current }));
    }
    for (const [kind, value] of [
      ["availability", "limited"],
      ["account", "pending"],
      ["visibility", "private"],
      ["verification", "unverified"],
      ["experience", "hiring_manager"],
      ["account", ""],
    ] as const) {
      expect(native.profileValueLabel(kind, value)).toBe(webFormat.profileValueLabel(kind, value));
    }
  });

  it("profile review", () => {
    expect(review.REVIEW_CHANGE_REASONS).toEqual(webReview.REVIEW_CHANGE_REASONS);
    expect(review.REVIEW_REJECT_REASONS).toEqual(webReview.REVIEW_REJECT_REASONS);
    expect(review.SUBMISSION_GAP_LABELS).toEqual(webReview.SUBMISSION_GAP_LABELS);
    for (const gaps of ["city,photo", ["bio", "unknown_gap"], "", null]) expect(review.submissionGapLabels(gaps)).toEqual(webReview.submissionGapLabels(gaps));
    for (const reason of ["photo", "duplicate_account", "made_up"]) {
      expect(review.reviewReasonLabel(reason)).toBe(webReview.reviewReasonLabel(reason));
      expect(review.reviewReasonGuidance(reason)).toBe(webReview.reviewReasonGuidance(reason));
    }
    const pending = review.reviewBanner({
      role: "freelancer",
      full_name: null,
      location: null,
      headline: null,
      organization: null,
      email_verified_at: null,
      account_status: "active",
      onboarding_completed: true,
      onboarding_step: null,
      profile_review_status: "pending",
    });
    expect(pending?.columns?.map((column) => column.title)).toEqual(["What you can do now", "After approval"]);
    expect(pending?.action.route).toBe("/profile/edit");
    const markup = webReview.reviewBannerMarkup({ role: "freelancer", profile_review_status: "pending" }, (value: string) => value);
    for (const item of pending?.columns?.flatMap((column) => column.items) ?? []) expect(markup).toContain(item);
    expect(review.reviewNotice("changes_requested", ["photo"], "Hi")?.title).toBe("Update these items, then resubmit on the last step");
    inExperience("Update these items, then resubmit on the last step");
    inExperience(review.reviewNotice("pending")!.body!);
    expect(review.reviewNotice("approved")).toBeNull();
  });

  it("public privacy", () => {
    for (const value of ["Designer", "ada@example.com", "call 021 555 0123 now", "www.x", ""]) {
      expect(native.containsPrivateContact(value)).toBe(webPrivacy.containsPrivateContact(value));
      expect(native.safePublicProfessionalTitle(value, "Not added")).toBe(webPrivacy.safePublicProfessionalTitle(value, "Not added"));
    }
  });
});

function wizard(overrides: Partial<WizardState> = {}): WizardState {
  return {
    userId: "u1",
    role: "freelancer",
    accountStatus: "active",
    emailVerifiedAt: "2026-01-01",
    reviewStatus: "approved",
    reviewReasons: [],
    reviewNote: "",
    step: 1,
    furthestStep: 1,
    complete: true,
    portfolioCount: 0,
    timezoneDetected: "",
    timezoneTouched: false,
    timezoneFromCountry: "",
    skills: [],
    avatarFile: null,
    avatarPreview: null,
    companyInvites: [],
    shared: {
      displayName: "",
      firstName: "Ada",
      lastName: "Lovelace",
      countryCode: "",
      city: "",
      phone: "",
      timezone: "UTC",
      region: "",
      locationVisibility: "country",
      profileVisibility: "marketplace",
      avatarPath: null,
      acceptedTerms: false,
      acceptedPrivacy: false,
    },
    client: {
      joinedCompany: null,
      jobTitle: "",
      independentClient: null,
      companyId: null,
      companyName: "",
      companyWebsite: "",
      companyDescription: "",
      companySize: "",
      industry: "",
      companyLogoPath: null,
      companyLogoPreview: null,
      companyLogoFile: null,
      hiringCategories: [],
      typicalProjectSize: "",
      preferredEngagementType: "",
      hiringUrgency: "",
      billingCountry: "",
      preferredCurrency: "USD",
    },
    freelancer: {
      professionalTitle: "",
      bio: "",
      profileSlug: "ada-123456",
      primaryCategory: "",
      specialties: "",
      yearsExperience: "",
      experienceLevel: "intermediate",
      hourlyRate: "",
      currency: "USD",
      weeklyCapacity: "",
      availabilityStatus: "available",
      minimumProject: "",
      verificationStatus: "unverified",
      certifications: "",
      skillIds: [],
    },
    links: { linkedin: "", website: "", github: "", behance: "" },
    workHistory: [],
    educationHistory: [],
    languages: [native.blankLanguageEntry()],
    removedWorkIds: [],
    removedEducationIds: [],
    portfolio: { id: null, title: "", description: "", projectUrl: "", imagePath: null, imagePreview: null, isPublished: true, file: null },
    ...overrides,
  };
}

describe("wizard state", () => {
  it("sets the timezone from the country until the member picks one", () => {
    const fromCountry = applyCountry(wizard(), "NZ");
    expect(fromCountry.shared.timezone).toBe("Pacific/Auckland");
    expect(timezoneHint(fromCountry)).toBe("Set from the country you chose. Change it if you work in a different timezone.");
    const touched = applyTimezone(fromCountry, "Asia/Tokyo");
    expect(applyCountry(touched, "GB").shared.timezone).toBe("Asia/Tokyo");
    expect(timezoneHint(wizard({ timezoneDetected: "Europe/Paris" }))).toBe("Detected from this device: Europe/Paris. Change it if it’s wrong.");
  });

  it("remembers removed saved rows and caps skills", () => {
    const state = wizard({ workHistory: [{ ...native.blankWorkEntry(), id: "w1", companyName: "A" }, native.blankWorkEntry()] });
    const next = removeWork(state, 0);
    expect(next.removedWorkIds).toEqual(["w1"]);
    expect(next.workHistory).toHaveLength(1);
    expect(state.workHistory).toHaveLength(2);
    expect(toggleInList(["a", "b"], "c", 2)).toEqual(["a", "b"]);
    expect(toggleInList(["a", "b"], "a", 2)).toEqual(["b"]);
  });

  it("builds the overview badges and public link", () => {
    const badges = freelancerStatusBadges(wizard());
    expect(badges.map((badge) => badge.label)).toEqual([
      "Profile approved",
      "Profile submitted",
      "Email verified",
      "Account active",
      "Visible in marketplace",
      "Identity not verified",
    ]);
    expect(freelancerStatusBadges(wizard({ reviewStatus: "pending" }))[0]).toEqual({ label: "Profile approval pending", state: "pending" });
    expect(publicProfilePath("ada-123456")).toBe("/find-talent/ada-123456");
    expect(publicProfilePath("")).toBeNull();
  });
});
