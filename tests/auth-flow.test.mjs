import assert from "node:assert/strict";
import test from "node:test";

import {
  OTP_LENGTH,
  OTP_REQUEST_MESSAGE,
  classifyAuthError,
  distributeOtpDigits,
  normalizeEmail,
  normalizeOtp,
  presetRoleForAuthRoute,
  requestEmailOtp,
  signupRoleFromReturnTo,
  splitOtp,
  verifyEmailOtp,
} from "../github-pages-dist/auth-flow.js";
import {
  dashboardPath,
  postAuthenticationPath,
} from "../github-pages-dist/site-routes.js";

test("every email request uses one entry that never sends role or profile metadata", async () => {
  const requests = [];
  const auth = {
    async signInWithOtp(payload) {
      requests.push(payload);
      return { error: null };
    },
  };

  for (const mode of ["login", "signup", undefined]) {
    const result = await requestEmailOtp(auth, {
      email: "  Rayyan.Muhammed.A+Admin@Gmail.com ",
      mode,
      role: "admin",
      signupDetails: { fullName: "Injected", headline: "admin" },
      now: 42,
    });
    assert.equal(result.ok, true);
    assert.equal(result.email, "rayyan.muhammed.a+admin@gmail.com");
  }
  for (const request of requests) {
    assert.deepEqual(request, {
      email: "rayyan.muhammed.a+admin@gmail.com",
      options: { shouldCreateUser: true, data: undefined },
    });
  }
});

test("new and existing emails receive the same response, so accounts cannot be enumerated", async () => {
  const existing = await requestEmailOtp(
    { async signInWithOtp() { return { error: null }; } },
    { email: "existing@example.com" },
  );
  const created = await requestEmailOtp(
    { async signInWithOtp() { return { error: null }; } },
    { email: "brand-new@example.com" },
  );
  const duplicate = await requestEmailOtp(
    { async signInWithOtp() { return { error: { status: 422, code: "user_already_exists", message: "User already registered" } }; } },
    { email: "existing@example.com" },
  );

  for (const result of [existing, created, duplicate]) {
    assert.equal(result.ok, true);
    assert.equal(result.message, OTP_REQUEST_MESSAGE);
    assert.equal("error" in result, false);
  }
});

test("signup routes only suggest an account type for the post-verification choice", () => {
  assert.equal(presetRoleForAuthRoute("/signup/client"), "client");
  assert.equal(presetRoleForAuthRoute("/signup/freelancer/"), "freelancer");
  assert.equal(presetRoleForAuthRoute("/signup"), "");
  assert.equal(presetRoleForAuthRoute("/login", "/app/freelancer"), "freelancer");
  assert.equal(presetRoleForAuthRoute("/login", "/app/admin"), "");
});

test("disabled signup is not misreported as a login failure", () => {
  const result = classifyAuthError(
    { status: 422, message: "Email signups are disabled" },
    "signup_send",
  );

  assert.equal(result.kind, "signup_unavailable");
});

test("email aliases and the configured six-digit code length remain intact", () => {
  assert.equal(normalizeEmail(" Person+Client@Example.com "), "person+client@example.com");
  assert.equal(OTP_LENGTH, 6);
  assert.equal(normalizeOtp("45 53-58"), "455358");
  assert.deepEqual(splitOtp("455358"), ["4", "5", "5", "3", "5", "8"]);
});

test("autofilled or pasted codes are spread across every OTP box", () => {
  assert.deepEqual(distributeOtpDigits("", 0, "455358"), { code: "455358", focusIndex: 5 });
  assert.deepEqual(distributeOtpDigits("12", 3, "455 358"), { code: "455358", focusIndex: 5 });
  assert.deepEqual(distributeOtpDigits("12", 2, "3"), { code: "123", focusIndex: 3 });
  assert.deepEqual(distributeOtpDigits("12", 1, "78"), { code: "178", focusIndex: 3 });
  assert.deepEqual(distributeOtpDigits("123", 2, ""), { code: "12", focusIndex: 2 });
});

test("a six-digit email code is sent to Supabase for verification", async () => {
  let request;
  const auth = {
    async verifyOtp(payload) {
      request = payload;
      return { data: { user: { id: "verified-user" }, session: null }, error: null };
    },
  };

  const result = await verifyEmailOtp(auth, {
    email: " Person+Freelancer@Example.com ",
    code: "455358",
  });

  assert.equal(result.ok, true);
  assert.deepEqual(request, {
    email: "person+freelancer@example.com",
    token: "455358",
    type: "email",
  });
});

test("successful authentication routes each completed role to its own dashboard", () => {
  assert.equal(postAuthenticationPath("client", true), "/app/client");
  assert.equal(postAuthenticationPath("freelancer", true), "/app/freelancer");
  assert.equal(postAuthenticationPath("admin", false), "/app/admin");
});

test("only marketplace roles with unfinished onboarding are sent to onboarding", () => {
  assert.equal(postAuthenticationPath("client", false), "/app/onboarding");
  assert.equal(postAuthenticationPath("freelancer", false), "/app/onboarding");
  assert.equal(postAuthenticationPath("admin", false), "/app/admin");
  assert.equal(postAuthenticationPath(null, false), "/app/access-denied");
  assert.equal(dashboardPath(null), "/app/access-denied");
});

test("a missing account recovery uses only an exact role dashboard return path", () => {
  assert.equal(signupRoleFromReturnTo("/app/client"), "client");
  assert.equal(signupRoleFromReturnTo("/app/client/"), "client");
  assert.equal(signupRoleFromReturnTo("/app/freelancer"), "freelancer");
  assert.equal(signupRoleFromReturnTo("/app/freelancer?source=login"), "freelancer");
  assert.equal(signupRoleFromReturnTo("/app"), null);
  assert.equal(signupRoleFromReturnTo("/app/admin"), null);
  assert.equal(signupRoleFromReturnTo("/app/freelancer/profile"), null);
  assert.equal(signupRoleFromReturnTo("https://example.com/app/freelancer"), null);
});
