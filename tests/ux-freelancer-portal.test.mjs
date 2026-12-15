import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// experience.js escapes with a DOM span; a tiny stand-in is enough here.
globalThis.document ??= {
  createElement: () => {
    let text = "";
    return {
      set textContent(value) { text = String(value); },
      get innerHTML() { return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"); },
    };
  },
};
const { profileErrorField } = await import("../public/goworkora/features/profile/experience.js");
const { CONTACT_DETAILS_MESSAGE, validateClientStep, validateFreelancerStep } = await import("../public/goworkora/features/profile/onboarding.js");
const { FEE_EXPLAINER, payoutAccountState } = await import("../public/goworkora/features/freelancer/workspace.js");

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const profile = await read("../public/goworkora/features/profile/experience.js");
const workspace = await read("../public/goworkora/features/freelancer/workspace.js");

// Walk a step's validator field by field: fill each value in turn and collect every message it can give.
function messages(validate, step, fills, base = {}) {
  const values = { ...base };
  const seen = [];
  for (const [key, value] of fills) {
    const message = validate(step, values);
    if (message) seen.push(message);
    values[key] = value;
  }
  return seen;
}

test("every freelancer onboarding validation message points at a field", () => {
  const all = [
    ...messages(validateFreelancerStep, 1, [["firstName", "A"], ["lastName", "B"], ["countryCode", "NZ"], ["city", "X"], ["timezone", "UTC"], ["hasAvatar", true], ["phone", "abc"]]),
    ...messages(validateFreelancerStep, 2, [["primaryCategory", "Design & Creative"], ["specialties", "Brand"], ["professionalTitle", "Designer"], ["experienceLevel", "expert"], ["yearsExperience", "3"], ["skillIds", ["a", "b", "c"]]]),
    ...messages(validateFreelancerStep, 3, [["bio", "x".repeat(200)], ["hourlyRate", "40"], ["currency", "USD"], ["weeklyCapacity", "20"], ["languages", [{ code: "en" }]]]),
    validateFreelancerStep(4, { links: { linkedin: "http://x" } }),
    validateFreelancerStep(4, { links: { website: "ftp://x" } }),
    validateFreelancerStep(5, {}),
  ].filter(Boolean);
  assert.ok(all.length >= 18, `expected many messages, got ${all.length}`);
  for (const message of all) {
    const step = /bio/i.test(message) ? 3 : 1;
    assert.ok(profileErrorField(message, { role: "freelancer", step }), `no field for “${message}”`);
  }
  assert.equal(profileErrorField("Enter your city."), "shared.city");
  assert.equal(profileErrorField("Choose at least three skills."), "skills");
  assert.equal(profileErrorField(CONTACT_DETAILS_MESSAGE, { step: 2 }), "freelancer.professionalTitle");
  assert.equal(profileErrorField(CONTACT_DETAILS_MESSAGE, { step: 3 }), "freelancer.bio");
  assert.equal(profileErrorField("Enter a website address that starts with https://.", { role: "freelancer" }), "links.website");
  assert.equal(profileErrorField("Something went wrong on the server."), "");
});

test("client onboarding validation messages point at a field too", () => {
  const all = [
    ...messages(validateClientStep, 1, [["firstName", "A"], ["lastName", "B"], ["countryCode", "NZ"], ["timezone", "UTC"], ["phone", "abc"]]),
    ...messages(validateClientStep, 2, [["independentClient", false], ["companyName", "Co"], ["companySize", "2-10"], ["industry", "Tech"], ["companyWebsite", "ftp://x"]]),
    ...messages(validateClientStep, 3, [["hiringCategories", ["Design & Creative"]], ["typicalProjectSize", "1k-5k"], ["preferredEngagementType", "fixed"], ["hiringUrgency", "now"]]),
    ...messages(validateClientStep, 4, [["billingCountry", "NZ"], ["preferredCurrency", "USD"], ["acceptedTerms", true]]),
  ].filter(Boolean);
  for (const message of all) assert.ok(profileErrorField(message, { role: "client" }), `no field for “${message}”`);
  assert.equal(profileErrorField("Choose your billing country.", { role: "client" }), "client.billingCountry");
  assert.equal(profileErrorField("Enter a website address that starts with https://.", { role: "client" }), "client.companyWebsite");
});

test("profile editor marks the field, guards unsaved edits and confirms deletes", () => {
  assert.match(profile, /setAttribute\('aria-invalid','true'\)/);
  assert.match(profile, /aria-describedby/);
  assert.match(profile, /createUnsavedGuard\(\{form/);
  assert.match(profile, /async goToStep\(target\)/);
  assert.match(profile, /Save this step first\?/);
  assert.match(profile, /Remove your profile photo\?/);
  assert.match(profile, /Delete this project\?/);
  // The certification link saves on its own, so typing it is not an unsaved change.
  assert.match(profile, /id="pe-cert-url" data-guard-ignore/);
});

test("payout account state tells a freelancer whether they can get paid", () => {
  assert.equal(payoutAccountState(null).key, "none");
  assert.equal(payoutAccountState(null).action, "Set up payouts");
  assert.equal(payoutAccountState({ payouts_enabled: true, transfers_capability: "active" }).key, "ready");
  assert.equal(payoutAccountState({ payouts_enabled: true, transfers_capability: "inactive", details_submitted: true }).key, "review");
  assert.equal(payoutAccountState({ payouts_enabled: false, details_submitted: false }).key, "unfinished");
});

test("reports explain the fee and highlight the current tab", () => {
  assert.match(FEE_EXPLAINER, /10%/);
  assert.match(FEE_EXPLAINER, /\$1\.00/);
  assert.match(workspace, /GoWorkora fees \(10%\)/);
  assert.match(workspace, /aria-current="page"/);
  assert.match(workspace, /freelancer-payout-callout/);
  // Timesheet errors sit next to their fields instead of only at the top of the page.
  assert.match(workspace, /showFormErrors\(formNode, errors\)/);
  assert.match(workspace, /button\.textContent = "Adding…"/);
});
