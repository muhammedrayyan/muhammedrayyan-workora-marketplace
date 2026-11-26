import { readWebSource } from "@/features/settings/webSource.testutil";
import { ACCOUNT_RESTRICTED_MESSAGE } from "./errors";
import {
  ALWAYS_SENT_NOTICE,
  DEFAULT_NOTIFICATION_PREFERENCES,
  accountSettingsError,
  notificationFields,
  notificationPreferencesPayload,
  privacyMarketplaceCopy,
  publishedLocationLabel,
  validateAccountSettings,
} from "./settings";

jest.mock("@/lib/supabase", () => ({ supabase: {} }));

// account-pages.js imports modules with cache-busting query strings, so the
// wording is compared against its source text instead of importing it.
const web = readWebSource("pages/account-pages.js");

describe("notification preferences (parity with account-pages.js)", () => {
  it("uses the web defaults", () => {
    for (const [key, value] of Object.entries(DEFAULT_NOTIFICATION_PREFERENCES)) expect(web).toContain(`${key}: ${value},`);
  });

  it("shows the same fields and wording for each role", () => {
    for (const role of ["freelancer", "client"]) {
      for (const field of notificationFields(role)) {
        expect(web).toContain(`"${field.name}", "${field.title}"`);
        expect(web).toContain(field.description);
      }
    }
    expect(notificationFields("client").map((field) => field.name)).toContain("email_managed_services");
    expect(notificationFields("freelancer").map((field) => field.name)).not.toContain("email_managed_services");
    expect(web).toContain(ALWAYS_SENT_NOTICE);
  });

  it("writes only the shown fields plus email_enabled", () => {
    const payload = notificationPreferencesPayload("u1", "freelancer", { email_messages: false, email_new_jobs: true });
    expect(payload).toMatchObject({ user_id: "u1", email_enabled: true, email_messages: false, email_new_jobs: true, email_proposals: false });
    expect(payload).not.toHaveProperty("email_managed_services");
    expect(payload).not.toHaveProperty("email_payments");
  });
});

describe("account settings", () => {
  it("validates the name and timezone", () => {
    expect(validateAccountSettings({ displayName: "Ada", timezone: "Europe/London", countryCode: "GB", profileVisibility: "public" })).toBe("");
    expect(validateAccountSettings({ displayName: "A", timezone: "UTC", countryCode: "", profileVisibility: "public" })).not.toBe("");
    expect(validateAccountSettings({ displayName: "Ada", timezone: "Mars/Olympus", countryCode: "", profileVisibility: "public" })).toBe(
      "Choose a timezone from the list.",
    );
  });

  it("explains errors with the web wording in the convention order", () => {
    expect(accountSettingsError({ message: "Your account action is currently restricted" }, "x")).toBe(ACCOUNT_RESTRICTED_MESSAGE);
    expect(accountSettingsError({ message: "requires recent authentication" }, "x")).toBe("Confirm it’s you to submit this request.");
    expect(accountSettingsError({ message: "Resolve active contract obligations" }, "x")).toBe(
      "Active contract obligations must be resolved before this request can be completed.",
    );
    expect(accountSettingsError({ message: "new row violates row-level security" }, "x")).toBe("Your account is not permitted to perform that action.");
    expect(accountSettingsError({ message: "Failed to fetch" }, "x")).toBe("Check your connection and try again.");
    expect(accountSettingsError({ message: "boom" }, "Fallback.")).toBe("Fallback.");
    for (const text of [
      "Confirm it’s you to submit this request.",
      "Active contract obligations must be resolved before this request can be completed.",
      "Your account is not permitted to perform that action.",
    ]) {
      expect(web).toContain(text);
    }
  });

  it("matches the privacy copy and published location", () => {
    for (const role of ["freelancer", "client", "admin"]) expect(web).toContain(privacyMarketplaceCopy(role));
    expect(publishedLocationLabel({ location_visibility: "hidden", region: "Otago", country_code: "NZ" })).toBe("Hidden");
    expect(publishedLocationLabel({ location_visibility: "region", region: null, country_code: "NZ" })).toBe("Region not set");
    expect(publishedLocationLabel({ location_visibility: "country", region: null, country_code: "NZ" })).toBe("NZ");
  });
});
