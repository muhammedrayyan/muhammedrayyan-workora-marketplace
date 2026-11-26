import * as web from "../../../../public/goworkora/features/auth/flow.js";
import {
  OTP_REQUEST_MESSAGE,
  PASSWORD_SIGN_IN_FAILED,
  classifyAuthError,
  classifyPasswordError,
  cooldownRemaining,
  distributeOtpDigits,
  isValidEmail,
  maskEmail,
  normalizeEmail,
  normalizeOtp,
  requestEmailOtp,
  signInWithEmailPassword,
  splitOtp,
  validateNewPassword,
  verifyEmailOtp,
  type AuthApi,
  type AuthOperation,
  type ErrorLike,
  type PasswordOperation,
} from "./flow";

// Error shapes Supabase Auth and fetch actually produce.
const ERRORS: ErrorLike[] = [
  null,
  "",
  "Failed to fetch",
  { message: "Network request failed" },
  { message: "Email rate limit exceeded", status: 429 },
  { message: "For security purposes, you can only request this after 42 seconds.", code: "over_email_send_rate_limit", status: 429 },
  { message: "Token has expired or is invalid", code: "otp_expired", status: 403 },
  { message: "Signups not allowed for otp", code: "otp_disabled", status: 422 },
  { message: "User already registered", code: "user_already_exists" },
  { message: "Signup is disabled", code: "signup_disabled" },
  { message: "User not found" },
  { message: "Invalid login credentials", code: "invalid_credentials", status: 400 },
  { message: "Email not confirmed", code: "email_not_confirmed" },
  { message: "Password should be at least 10 characters.", code: "weak_password", reasons: ["length"] },
  { message: "Password is known to be weak", code: "weak_password", reasons: ["pwned"] },
  { message: "New password should be different from the old password.", code: "same_password" },
  { message: "Password update requires reauthentication.", code: "reauthentication_needed" },
  { message: "Invalid nonce", code: "reauthentication_not_valid" },
  { message: "The request timed out" },
  { message: "Something unexpected", status: 500 },
];

const AUTH_OPERATIONS: AuthOperation[] = ["generic", "send", "login_send", "signup_send", "verify", "profile", "signout", "callback", "session"];
const PASSWORD_OPERATIONS: PasswordOperation[] = ["password_sign_in", "password_set"];

describe("parity with the website (public/goworkora/features/auth/flow.js)", () => {
  it.each(AUTH_OPERATIONS)("classifyAuthError matches the web for operation %s", (operation) => {
    for (const error of ERRORS) {
      expect(classifyAuthError(error, operation)).toEqual(web.classifyAuthError(error, operation));
    }
  });

  it.each(PASSWORD_OPERATIONS)("classifyPasswordError matches the web for operation %s", (operation) => {
    for (const error of ERRORS) {
      expect(classifyPasswordError(error, operation)).toEqual(web.classifyPasswordError(error, operation));
    }
  });

  it("shares the neutral messages and helpers", () => {
    expect(OTP_REQUEST_MESSAGE).toBe(web.OTP_REQUEST_MESSAGE);
    expect(PASSWORD_SIGN_IN_FAILED).toBe(web.PASSWORD_SIGN_IN_FAILED);
    for (const email of ["Ada@Example.com ", "ab@x.io", "a@b", "@x.com", "x@.com", "nobody", "a b@c.com", "longname@domain.co.nz"]) {
      expect(normalizeEmail(email)).toBe(web.normalizeEmail(email));
      expect(isValidEmail(email)).toBe(web.isValidEmail(email));
      expect(maskEmail(email)).toBe(web.maskEmail(email));
    }
    for (const password of ["short", "aaaaaaaaaaaa", "ada@example.com", "a-good-long-passphrase", "ünïcödé-ünïcödé-ünïcödé-ünïcödé-ünïcödé"]) {
      expect(validateNewPassword(password, { email: "ada@example.com" })).toEqual(web.validateNewPassword(password, { email: "ada@example.com" }));
    }
    expect(validateNewPassword("a-good-long-passphrase", { confirm: "different" })).toEqual(
      web.validateNewPassword("a-good-long-passphrase", { confirm: "different" }),
    );
  });

  it("spreads OTP digits exactly like the web", () => {
    const cases: [string, number, string][] = [
      ["", 0, "1"],
      ["12", 2, "3"],
      ["123456", 3, ""],
      ["", 0, "123456"],
      ["", 2, "9876"],
      ["12", 1, "a7b"],
    ];
    for (const [current, index, incoming] of cases) {
      expect(distributeOtpDigits(current, index, incoming)).toEqual(web.distributeOtpDigits(current, index, incoming));
    }
  });
});

describe("auth helpers", () => {
  it("never reveals account existence on code requests", () => {
    expect(classifyAuthError({ message: "Signups not allowed for otp" }, "signup_send")).toEqual({
      kind: "neutral_send",
      message: OTP_REQUEST_MESSAGE,
    });
    expect(classifyAuthError({ message: "User already registered" }, "signup_send").message).toBe(OTP_REQUEST_MESSAGE);
  });

  it("uses one message for every failed password sign-in", () => {
    for (const error of [{ message: "Invalid login credentials" }, { message: "Email not confirmed" }, { message: "User not found" }]) {
      expect(classifyPasswordError(error, "password_sign_in").message).toBe(PASSWORD_SIGN_IN_FAILED);
    }
  });

  it("normalises codes and counts down the resend timer", () => {
    expect(normalizeOtp(" 12-34 56 78")).toBe("123456");
    expect(splitOtp("12")).toEqual(["1", "2", "", "", "", ""]);
    expect(cooldownRemaining(0)).toBe(0);
    expect(cooldownRemaining(1_000, 1_000)).toBe(60);
    expect(cooldownRemaining(1_000, 31_500)).toBe(30);
    expect(cooldownRemaining(1_000, 62_000)).toBe(0);
  });
});

function fakeAuth(overrides: Partial<AuthApi>): AuthApi {
  return {
    signInWithOtp: jest.fn(async () => ({ error: null })),
    verifyOtp: jest.fn(async () => ({ data: null, error: null })),
    signInWithPassword: jest.fn(async () => ({ data: null, error: null })),
    ...overrides,
  };
}

describe("requestEmailOtp", () => {
  it("validates the email before calling Supabase", async () => {
    const auth = fakeAuth({});
    expect(await requestEmailOtp(auth, { email: "nope" })).toEqual({
      ok: false,
      error: { kind: "validation", message: "Enter a valid email address to continue." },
    });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it("sends with shouldCreateUser and no metadata", async () => {
    const auth = fakeAuth({});
    const result = await requestEmailOtp(auth, { email: " Ada@Example.com ", now: 5 });
    expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: "ada@example.com", options: { shouldCreateUser: true, data: undefined } });
    expect(result).toEqual({ ok: true, email: "ada@example.com", requestedAt: 5, message: OTP_REQUEST_MESSAGE, deliveryUnconfirmed: false });
  });

  it("turns a refused signup into the same neutral success", async () => {
    const auth = fakeAuth({ signInWithOtp: async () => ({ error: { message: "Signups not allowed for otp" } }) });
    expect(await requestEmailOtp(auth, { email: "ada@example.com", now: 1 })).toMatchObject({ ok: true, deliveryUnconfirmed: true });
  });

  it("reports rate limits", async () => {
    const auth = fakeAuth({ signInWithOtp: async () => ({ error: { message: "rate limit", status: 429 } }) });
    expect(await requestEmailOtp(auth, { email: "ada@example.com" })).toMatchObject({ ok: false, error: { kind: "rate_limit" } });
  });
});

describe("verifyEmailOtp and password sign-in", () => {
  const user = { id: "u1" } as never;

  it("requires all six digits", async () => {
    const auth = fakeAuth({});
    expect(await verifyEmailOtp(auth, { email: "a@b.co", code: "123" })).toEqual({
      ok: false,
      error: { kind: "invalid_code", message: "Enter all 6 digits from your email." },
    });
  });

  it("returns the user on success and a neutral error on failure", async () => {
    const ok = fakeAuth({ verifyOtp: async () => ({ data: { user, session: null }, error: null }) });
    expect(await verifyEmailOtp(ok, { email: "a@b.co", code: "123456" })).toEqual({ ok: true, user, session: null });
    const bad = fakeAuth({ verifyOtp: async () => ({ data: null, error: { message: "Token has expired or is invalid" } }) });
    expect(await verifyEmailOtp(bad, { email: "a@b.co", code: "123456" })).toMatchObject({ ok: false, error: { kind: "invalid_code" } });
  });

  it("signs in with a password or explains neutrally", async () => {
    expect(await signInWithEmailPassword(fakeAuth({}), { email: "a@b.co", password: "" })).toEqual({
      ok: false,
      error: { kind: "validation", message: "Enter your password." },
    });
    const bad = fakeAuth({ signInWithPassword: async () => ({ data: null, error: { message: "Invalid login credentials", status: 400 } }) });
    expect(await signInWithEmailPassword(bad, { email: "a@b.co", password: "x" })).toEqual({
      ok: false,
      error: { kind: "invalid_credentials", message: PASSWORD_SIGN_IN_FAILED },
    });
    const ok = fakeAuth({ signInWithPassword: async () => ({ data: { user, session: null }, error: null }) });
    expect(await signInWithEmailPassword(ok, { email: "a@b.co", password: "x" })).toEqual({ ok: true, user, session: null });
  });
});
