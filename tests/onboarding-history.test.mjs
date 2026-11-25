import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  validateEducationEntry,
  validateLanguageEntry,
  validateWorkHistoryEntry,
} from "../public/goworkora/features/profile/experience.js";
import { timezoneOverlapSummary } from "../public/goworkora/features/profile/onboarding.js";

test("profile local time keeps the hour and minute separator", () => {
  assert.match(timezoneOverlapSummary("Europe/London", new Date("2026-11-20T08:52:00Z")), /^Local time 08:52 AM GMT$/);
});

const source = await readFile(
  new URL("../public/goworkora/features/profile/experience.js", import.meta.url),
  "utf8",
);

test("work-history validation supports completed and current roles", () => {
  assert.equal(validateWorkHistoryEntry({}), null);
  assert.equal(
    validateWorkHistoryEntry({
      companyName: "Northstar Labs",
      jobTitle: "Product Engineer",
      startDate: "2022-01-01",
      endDate: "2024-01-01",
      currentlyWorking: false,
    }),
    null,
  );
  assert.equal(
    validateWorkHistoryEntry({
      companyName: "Northstar Labs",
      jobTitle: "Product Engineer",
      startDate: "2024-01-01",
      endDate: "",
      currentlyWorking: true,
    }),
    null,
  );
  assert.match(
    validateWorkHistoryEntry({
      companyName: "Northstar Labs",
      jobTitle: "Product Engineer",
      startDate: "2024-01-01",
      endDate: "",
      currentlyWorking: false,
    }),
    /end date/i,
  );
  assert.match(
    validateWorkHistoryEntry({
      companyName: "Northstar Labs",
      jobTitle: "Product Engineer",
      startDate: "2024-01-01",
      endDate: "2023-12-31",
      currentlyWorking: false,
    }),
    /before its start date/i,
  );
});

test("education validation accepts optional years and rejects invalid ranges", () => {
  assert.equal(validateEducationEntry({}), null);
  assert.equal(
    validateEducationEntry({
      institution: "Example University",
      qualification: "Bachelor of Design",
      startYear: "2018",
      endYear: "2021",
    }),
    null,
  );
  assert.match(
    validateEducationEntry({
      institution: "Example University",
      qualification: "Bachelor of Design",
      startYear: "2022",
      endYear: "2020",
    }),
    /before its start year/i,
  );
  assert.match(
    validateEducationEntry({
      institution: "",
      qualification: "Bachelor of Design",
    }),
    /institution/i,
  );
});

test("language validation accepts complete entries and rejects partial or unsafe codes", () => {
  assert.equal(validateLanguageEntry({}), null);
  assert.equal(
    validateLanguageEntry({
      code: "en",
      name: "English",
      proficiency: "native",
    }),
    null,
  );
  assert.match(
    validateLanguageEntry({
      code: "english",
      name: "English",
      proficiency: "native",
    }),
    /two- or three-letter/i,
  );
  assert.match(
    validateLanguageEntry({
      code: "fr",
      name: "",
      proficiency: "professional",
    }),
    /language name/i,
  );
});

test("freelancer expertise requires a category, specialty, title, experience and 3 to 15 skills", async () => {
  const { validateFreelancerStep } = await import("../public/goworkora/features/profile/onboarding.js");
  const valid = {
    primaryCategory: "Development & IT",
    availableCategories: ["Development & IT"],
    specialties: "APIs, Accessibility",
    professionalTitle: "Senior full-stack developer",
    experienceLevel: "expert",
    yearsExperience: "4.5",
    skillIds: ["one", "two", "three"],
  };

  assert.equal(validateFreelancerStep(2, valid), null);
  assert.match(validateFreelancerStep(2, { ...valid, yearsExperience: "" }), /experience/i);
  assert.match(validateFreelancerStep(2, { ...valid, primaryCategory: "Other" }), /main category from the list/i);
  assert.match(validateFreelancerStep(2, { ...valid, specialties: "" }), /specialty/i);
  assert.match(validateFreelancerStep(2, { ...valid, specialties: "a, b, c, d" }), /up to three/i);
  assert.match(validateFreelancerStep(2, { ...valid, skillIds: ["one", "two"] }), /at least three skills/i);
  assert.match(validateFreelancerStep(2, { ...valid, skillIds: Array.from({ length: 16 }, (_, index) => String(index)) }), /up to 15/i);
  assert.match(validateFreelancerStep(2, { ...valid, professionalTitle: "Call me on +64 21 555 0199" }), /phone numbers/i);
});

test("freelancer about-you step requires a real photo and location; bio blocks contact details", async () => {
  const { validateFreelancerStep, containsContactDetails, MIN_BIO_LENGTH } = await import("../public/goworkora/features/profile/onboarding.js");
  const about = { firstName: "Rae", lastName: "Fielding", countryCode: "NZ", city: "Wellington", timezone: "Pacific/Auckland", hasAvatar: true };
  assert.equal(validateFreelancerStep(1, about), null);
  assert.match(validateFreelancerStep(1, { ...about, hasAvatar: false }), /photo/i);
  assert.match(validateFreelancerStep(1, { ...about, city: "" }), /city/i);

  const offer = { bio: "x".repeat(MIN_BIO_LENGTH), hourlyRate: "45", currency: "NZD", weeklyCapacity: "30", languages: [{ code: "en", proficiency: "native" }] };
  assert.equal(validateFreelancerStep(3, offer), null);
  assert.match(validateFreelancerStep(3, { ...offer, bio: "Too short" }), /at least 100 characters/i);
  assert.match(validateFreelancerStep(3, { ...offer, bio: `${"x".repeat(100)} email me at rae@example.com` }), /email addresses/i);
  assert.match(validateFreelancerStep(3, { ...offer, languages: [] }), /language/i);

  for (const text of ["me@example.com", "call +61 412 345 678", "www.example.org", "visit mysite.com today", "https://x.y"]) {
    assert.equal(containsContactDetails(text), true, text);
  }
  for (const text of ["Worked 2015-2020 on ASP.NET and Node.js", "Socket.io and Vue.js expert", "Delivered 120 projects"]) {
    assert.equal(containsContactDetails(text), false, text);
  }
});

test("client onboarding is a short four-step form with individual or company hiring", async () => {
  const { validateClientStep, CLIENT_ONBOARDING_STEPS } = await import("../public/goworkora/features/profile/onboarding.js");
  assert.deepEqual(CLIENT_ONBOARDING_STEPS, ["About you", "Hiring as", "What you need", "Billing and submit"]);
  const valid = {
    firstName: "Alex",
    lastName: "Morgan",
    countryCode: "CA",
    timezone: "America/Toronto",
    independentClient: false,
    companyName: "Northstar Digital Labs",
    companySize: "11-50",
    industry: "Technology",
    hiringCategories: ["Development & IT"],
    typicalProjectSize: "5k-25k",
    preferredEngagementType: "fixed",
    hiringUrgency: "within_month",
    billingCountry: "CA",
    preferredCurrency: "CAD",
    acceptedTerms: true,
    acceptedPrivacy: true,
  };

  for (const step of [1, 2, 3, 4]) assert.equal(validateClientStep(step, valid), null, `step ${step}`);
  assert.equal(validateClientStep(2, { ...valid, independentClient: true, companyName: "" }), null);
  assert.match(validateClientStep(2, { ...valid, independentClient: null }), /individual or a company/i);
  assert.match(validateClientStep(2, { ...valid, industry: "" }), /industry/i);
  assert.match(validateClientStep(1, { ...valid, lastName: "" }), /last name/i);
  assert.match(validateClientStep(3, { ...valid, hiringCategories: [] }), /category/i);
  assert.match(validateClientStep(3, { ...valid, hiringUrgency: "" }), /how soon/i);
  assert.match(validateClientStep(4, { ...valid, acceptedPrivacy: false }), /Privacy Policy/);
});

test("profile strength suggests the next best thing to add", async () => {
  const { profileStrength } = await import("../public/goworkora/features/profile/onboarding.js");
  const empty = profileStrength("freelancer", {});
  assert.equal(empty.percent, 0);
  assert.match(empty.next, /name/i);
  const partial = profileStrength("freelancer", { firstName: "Rae", lastName: "Fielding" });
  assert.match(partial.next, /photo/i);
  assert.ok(partial.percent > 0 && partial.percent < 100);
  const client = profileStrength("client", { firstName: "A", lastName: "B", countryCode: "NZ", timezone: "UTC", hasAvatar: true, jobTitle: "Lead", independentClient: true, hiringCategories: ["Design & Creative"], typicalProjectSize: "1k-5k", preferredEngagementType: "fixed", hiringUrgency: "now", billingCountry: "NZ", preferredCurrency: "NZD" });
  assert.equal(client.percent, 100);
  assert.equal(client.next, null);
});

test("client onboarding persists role-appropriate fields and safely replaces company logos", () => {
  assert.match(source, /client\.companyDescription/);
  assert.match(source, /client\.typicalProjectSize/);
  assert.match(source, /client\.preferredEngagementType/);
  assert.match(source, /hiring_urgency:state\.client\.hiringUrgency/);
  assert.match(source, /bucket:'company-logos'/);
  assert.match(source, /if\(logoUpdate\.error\)\{await supabase\.storage\.from\('company-logos'\)\.remove\(\[path\]\)/);
  assert.match(source, /if\(previous&&previous!==path\)await supabase\.storage\.from\('company-logos'\)\.remove\(\[previous\]\)/);
});

test("client onboarding keeps a created company when the logo upload fails (QA H-1)", () => {
  // The company id is kept before the logo upload, so a retry never inserts a second company.
  assert.match(source, /state\.client\.companyId=companyId\}/);
  assert.match(source, /try\{await saveCompanyLogo\(state,config,companyId\)\}catch\{/);
  assert.match(source, /the logo couldn’t be uploaded/);
  // Duplicate company slugs retry with a suffix and get their own message.
  assert.match(source, /async function createCompany\(state,supabase,payload\)/);
  assert.match(source, /if\(result\.error\.code!=='23505'\)throw result\.error/);
  assert.match(source, /A company with that web address already exists/);
  // A company created by an earlier failed attempt is picked up again.
  assert.match(source, /eq\('owner_user_id',user\.id\)/);
});

test("choosing a country sets its main timezone unless the timezone was changed by hand (QA M-10)", async () => {
  const { primaryTimezoneForCountry } = await import("../public/goworkora/shared/regions.js");
  assert.equal(primaryTimezoneForCountry("nz"), "Pacific/Auckland");
  assert.equal(primaryTimezoneForCountry("IN"), "Asia/Kolkata");
  assert.equal(primaryTimezoneForCountry("ZZ"), "");
  assert.match(source, /if\(input\.dataset\.field==='shared\.timezone'\)state\.timezoneTouched=true/);
  assert.match(source, /input\.dataset\.field==='shared\.countryCode'&&!state\.timezoneTouched/);
});

test("profile dates and stored values are shown in plain words (QA L-2)", async () => {
  const { formatDateRange, formatMonthYear, profileValueLabel } = await import("../public/goworkora/shared/profile-format.js");
  assert.equal(formatMonthYear("2021-03-01"), "Mar 2021");
  assert.equal(formatDateRange("2021-03-01", null, { current: true }), "Mar 2021 – Present");
  assert.equal(formatDateRange("2019-01-15", "2021-12-01"), "Jan 2019 – Dec 2021");
  assert.equal(profileValueLabel("availability", "available"), "Available now");
  assert.equal(profileValueLabel("proficiency", "native"), "Native or bilingual");
  assert.equal(profileValueLabel("availability", "on_break"), "On break");
  assert.doesNotMatch(source, /\$\{esc\(item\.start_date\)\} —/);
});

test("public freelancer profiles can be shared and explain pending approval to their owner (QA L-3)", () => {
  assert.match(source, /id="pe-share-profile"/);
  assert.match(source, /navigator\.clipboard\.writeText\(url\)/);
  assert.match(source, /meta\[property="og:title"\]/);
  assert.match(source, /Your profile goes public once it’s approved/);
});

test("onboarding loads and persists all owner-scoped history entries", () => {
  assert.match(source, /languages:\[blankLanguageEntry\(\)\]/);
  assert.match(source, /data-add-collection="workHistory"/);
  assert.match(source, /data-add-collection="educationHistory"/);
  assert.match(source, /data-remove-collection="workHistory"/);
  assert.match(source, /data-remove-collection="educationHistory"/);
  assert.match(source, /data-add-collection="languages"/);
  assert.match(source, /data-remove-collection="languages"/);
  assert.doesNotMatch(
    source,
    /from\('work_experience'\)\.select\('\*'\)\.eq\('freelancer_user_id',user\.id\)\.order\('start_date',\{ascending:false\}\)\.limit\(1\)/,
  );
  assert.doesNotMatch(
    source,
    /from\('education'\)\.select\('\*'\)\.eq\('freelancer_user_id',user\.id\)\.order\('end_year',\{ascending:false\}\)\.limit\(1\)/,
  );
  assert.match(
    source,
    /from\('work_experience'\)\.delete\(\)\.eq\('freelancer_user_id',state\.user\.id\)\.in\('id',state\.removedWorkIds\)/,
  );
  assert.match(
    source,
    /from\('education'\)\.delete\(\)\.eq\('freelancer_user_id',state\.user\.id\)\.in\('id',state\.removedEducationIds\)/,
  );
  assert.match(
    source,
    /from\('freelancer_languages'\)\.delete\(\)\.eq\('freelancer_user_id',state\.user\.id\)\.in\('language_code',stale\)/,
  );
});

test("freelancer profile depth remains owner-scoped and public-safe", async () => {
  const [migration, accountPages, routes] = await Promise.all([
    readFile(new URL("../supabase/migrations/20260823120000_freelancer_profile_depth.sql", import.meta.url), "utf8"),
    readFile(new URL("../public/goworkora/pages/account-pages.js", import.meta.url), "utf8"),
    readFile(new URL("../public/goworkora/routing/site-routes.js", import.meta.url), "utf8"),
  ]);

  assert.match(migration, /add column if not exists primary_category text/);
  assert.match(migration, /add column if not exists years_experience numeric\(4, 1\)/);
  assert.match(migration, /create or replace view public\.freelancer_public_profiles/);
  assert.match(migration, /profile\.account_status = 'active'/);
  assert.doesNotMatch(migration, /email|phone|auth\.users|payment_method/i);
  assert.match(source, /primary_category:state\.freelancer\.primaryCategory/);
  assert.match(source, /years_experience:Number\(state\.freelancer\.yearsExperience\)/);
  assert.match(accountPages, /\.eq\("id", user\.id\)/);
  assert.match(accountPages, /Save privacy settings/);
  assert.match(routes, /"\/app\/settings\/privacy"/);
});
