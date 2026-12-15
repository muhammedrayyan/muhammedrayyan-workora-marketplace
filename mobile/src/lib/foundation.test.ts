import { badgeDescription, badgeText, parseUnreadCounts } from "@/api/notifications";
import { ACCOUNT_RESTRICTED_MESSAGE, ApiError, errorMessage, safeMarketplaceError, unwrap } from "@/api/errors";
import { resolveDevHostUrl } from "@/config/env";
import { profileReviewState, reviewBanner } from "@/features/profile/review";
import {
  OTP_MAX_CLIENT_FAILURES,
  markOtpFailure,
  markOtpRequested,
  markOtpSuccess,
  normalizeOtpSecurityState,
  otpRequestGate,
  otpVerificationGate,
} from "@/features/auth/otpSecurity";

import * as webOtp from "../../../public/goworkora/features/auth/otp-security.js";
import * as webReview from "../../../public/goworkora/shared/profile-review.js";

import { canPurchaseDigitalCredits } from "./platform";
import { createChunkedStorage, type KeyValueBackend } from "./secureStorage";

function memoryBackend() {
  const store = new Map<string, string>();
  const backend: KeyValueBackend = {
    getItemAsync: async (key) => store.get(key) ?? null,
    setItemAsync: async (key, value) => {
      store.set(key, value);
    },
    deleteItemAsync: async (key) => {
      store.delete(key);
    },
  };
  return { store, backend };
}

describe("chunked secure storage", () => {
  it("round-trips values larger than one chunk and cleans up", async () => {
    const { store, backend } = memoryBackend();
    const storage = createChunkedStorage(backend, 10);
    const value = "x".repeat(35);
    await storage.setItem("sb-abc-auth-token", value);
    expect(store.get("sb-abc-auth-token.n")).toBe("4");
    expect(await storage.getItem("sb-abc-auth-token")).toBe(value);
    await storage.setItem("sb-abc-auth-token", "short");
    expect(store.has("sb-abc-auth-token.3")).toBe(false);
    expect(await storage.getItem("sb-abc-auth-token")).toBe("short");
    await storage.removeItem("sb-abc-auth-token");
    expect(store.size).toBe(0);
    expect(await storage.getItem("sb-abc-auth-token")).toBeNull();
  });

  it("treats a missing chunk as no session and sanitises keys", async () => {
    const { store, backend } = memoryBackend();
    const storage = createChunkedStorage(backend, 4);
    await storage.setItem("a:b", "12345678");
    expect(store.has("a_b.0")).toBe(true);
    store.delete("a_b.1");
    expect(await storage.getItem("a:b")).toBeNull();
  });
});

describe("dev host rewrite", () => {
  it("points loopback at the Android emulator host in development only", () => {
    expect(resolveDevHostUrl("http://127.0.0.1:57421", { platform: "android", isDev: true })).toBe("http://10.0.2.2:57421");
    expect(resolveDevHostUrl("http://localhost:57421/", { platform: "android", isDev: true })).toBe("http://10.0.2.2:57421");
    expect(resolveDevHostUrl("http://127.0.0.1:57421", { platform: "ios", isDev: true })).toBe("http://127.0.0.1:57421");
    expect(resolveDevHostUrl("http://127.0.0.1:57421", { platform: "android", isDev: false })).toBe("http://127.0.0.1:57421");
    expect(resolveDevHostUrl("https://zjkoravrmiieclneepiy.supabase.co", { platform: "android", isDev: true })).toBe(
      "https://zjkoravrmiieclneepiy.supabase.co",
    );
    expect(resolveDevHostUrl(undefined, { platform: "android", isDev: true })).toBe("");
  });
});

describe("platform purchase rule", () => {
  it("hides GoSparks purchases on iOS only", () => {
    expect(canPurchaseDigitalCredits("ios")).toBe(false);
    expect(canPurchaseDigitalCredits("android")).toBe(true);
  });
});

describe("OTP client security (parity with features/auth/otp-security.js)", () => {
  it("matches the web gates for the same history", () => {
    const now = 1_800_000_000_000;
    let mine = normalizeOtpSecurityState(null, now);
    let theirs = webOtp.normalizeOtpSecurityState(null, now);
    mine = markOtpRequested(mine, now);
    theirs = webOtp.markOtpRequested(theirs, now);
    expect(otpRequestGate(mine, now + 15_000)).toEqual(webOtp.otpRequestGate(theirs, now + 15_000));
    for (let attempt = 0; attempt < OTP_MAX_CLIENT_FAILURES; attempt += 1) {
      mine = markOtpFailure(mine, now + attempt);
      theirs = webOtp.markOtpFailure(theirs, now + attempt);
      expect(otpVerificationGate(mine, now + attempt)).toEqual(webOtp.otpVerificationGate(theirs, now + attempt));
    }
    expect(otpVerificationGate(mine, now + 10).allowed).toBe(false);
    expect(otpVerificationGate(markOtpSuccess(mine, now + 10), now + 10).allowed).toBe(true);
  });
});

describe("profile review (parity with shared/profile-review.js)", () => {
  it.each(["draft", "pending", "changes_requested", "approved", "rejected", "weird", null])("state for %s", (status) => {
    const row = { role: "freelancer" as const, profile_review_status: status };
    expect(profileReviewState(row)).toEqual(webReview.profileReviewState(row));
  });

  it("builds banners only for locked states", () => {
    const base = {
      role: "client" as const,
      full_name: null,
      location: null,
      headline: null,
      organization: null,
      email_verified_at: null,
      account_status: "active",
      onboarding_completed: true,
      onboarding_step: null,
    };
    expect(reviewBanner({ ...base, profile_review_status: "approved" })).toBeNull();
    expect(reviewBanner({ ...base, profile_review_status: "pending" })?.chip).toBe("Profile approval pending");
    const changes = reviewBanner({ ...base, profile_review_status: "changes_requested", profile_review_reasons: ["photo"], profile_review_note: "Hi" });
    expect(changes?.reasons).toEqual([{ label: "Profile photo", guidance: "Upload a clear, recent photo of your face." }]);
    expect(changes?.note).toBe("Hi");
    expect(reviewBanner({ ...base, profile_review_status: "draft" })?.list?.[0]).toBe("Publish tasks");
  });
});

describe("api helpers", () => {
  it("parses unread counts and badge text like the web", () => {
    expect(parseUnreadCounts([{ unread_messages: 3, unread_notifications: "2" }])).toEqual({ messages: 3, notifications: 2 });
    expect(parseUnreadCounts(null)).toEqual({ messages: 0, notifications: 0 });
    expect(badgeText(120)).toBe("99+");
    expect(badgeText(-1)).toBe("0");
    expect(badgeDescription("messages", 1)).toBe("1 unread message");
    expect(badgeDescription("notifications", 4)).toBe("4 unread notifications");
  });

  it("maps database errors to member-safe messages", () => {
    expect(safeMarketplaceError({ message: "account_restricted" })).toBe(ACCOUNT_RESTRICTED_MESSAGE);
    expect(safeMarketplaceError({ message: "Your profile needs to be approved before you can submit proposals." })).toBe(
      "Your profile needs to be approved before you can submit proposals.",
    );
    expect(safeMarketplaceError({ message: "new row violates row-level security policy" })).toBe("You do not have permission to perform this action.");
    expect(safeMarketplaceError({ message: "TypeError: Network request failed" })).toMatch(/connection was interrupted/);
    expect(safeMarketplaceError({ message: "relation x does not exist" })).toBe("Something went wrong. Please try again.");
    expect(() => unwrap({ data: null, error: { message: "permission denied", code: "42501" } })).toThrow(ApiError);
    expect(unwrap({ data: 1, error: null })).toBe(1);
    expect(errorMessage(new ApiError({ message: "permission denied" }))).toBe("You do not have permission to perform this action.");
  });
});
