// TypeScript port of public/goworkora/features/auth/flow.js. Messages and
// classification rules must stay identical to the website so members see the
// same wording and the app never reveals whether an email has an account.
// When the web file changes, update this port and its tests together.

import type { Session, User } from "@supabase/supabase-js";

export const OTP_LENGTH = 6;
export const DEFAULT_RESEND_COOLDOWN_SECONDS = 60;
// Every valid email receives a code (new and existing accounts alike), so the
// response never reveals whether an account exists.
export const OTP_REQUEST_MESSAGE = "Check your inbox for a 6-digit code. It works for new and existing accounts.";

export type AccountRole = "client" | "freelancer";

export type AuthIssueKind =
  | "rate_limit"
  | "network"
  | "invalid_code"
  | "neutral_send"
  | "signup_unavailable"
  | "send_failed"
  | "profile_failed"
  | "signout_failed"
  | "callback_failed"
  | "unknown"
  | "validation"
  | "invalid_credentials"
  | "reauthentication_needed"
  | "weak_password"
  | "same_password"
  | "password_failed"
  | "verification_locked";

export type AuthIssue = { kind: AuthIssueKind; message: string };

export type AuthOperation =
  | "generic"
  | "send"
  | "login_send"
  | "signup_send"
  | "verify"
  | "profile"
  | "signout"
  | "callback"
  | "session";

export type PasswordOperation = "password_sign_in" | "password_set";

/** Anything Supabase (or the network layer) may throw or return as an error. */
export type ErrorLike =
  | string
  | null
  | undefined
  | {
      message?: string;
      code?: string;
      name?: string;
      error_description?: string;
      status?: number;
      statusCode?: number;
      reasons?: unknown;
    };

const ACCOUNT_ROLES = new Set<string>(["client", "freelancer"]);

export function isAccountRole(value: unknown): value is AccountRole {
  return typeof value === "string" && ACCOUNT_ROLES.has(value);
}

export function normalizeEmail(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

export function isValidEmail(value: unknown): boolean {
  const email = normalizeEmail(value);
  if (!email || email.length > 254 || /\s/.test(email)) return false;
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return local.length <= 64 && domain.includes(".") && !domain.startsWith(".") && !domain.endsWith(".");
}

export function maskEmail(value: unknown): string {
  const email = normalizeEmail(value);
  const at = email.lastIndexOf("@");
  if (at <= 0) return "your email address";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const visibleStart = local.slice(0, Math.min(2, local.length));
  const visibleEnd = local.length > 3 ? local.slice(-1) : "";
  return `${visibleStart}${"•".repeat(Math.max(3, local.length - visibleStart.length - visibleEnd.length))}${visibleEnd}@${domain}`;
}

export function normalizeOtp(value: unknown): string {
  return String(value ?? "").replace(/\D/g, "").slice(0, OTP_LENGTH);
}

export function splitOtp(value: unknown): string[] {
  const code = normalizeOtp(value);
  return Array.from({ length: OTP_LENGTH }, (_, index) => code[index] ?? "");
}

/**
 * Apply whatever arrived in one OTP box to the full code. Typing yields one
 * digit; iOS/Android one-time-code autofill and some keyboards deliver the
 * whole code into a single box, so it is spread across the following boxes.
 */
export function distributeOtpDigits(current: string, index: number, incoming: string): { code: string; focusIndex: number } {
  const digits = splitOtp(current);
  const typed = String(incoming ?? "").replace(/\D/g, "");
  const position = Math.min(Math.max(Number(index) || 0, 0), OTP_LENGTH - 1);
  if (!typed) {
    digits[position] = "";
    return { code: digits.join(""), focusIndex: position };
  }
  if (typed.length >= OTP_LENGTH) {
    return { code: typed.slice(0, OTP_LENGTH), focusIndex: OTP_LENGTH - 1 };
  }
  [...typed].forEach((digit, offset) => {
    if (position + offset < OTP_LENGTH) digits[position + offset] = digit;
  });
  return {
    code: digits.join(""),
    focusIndex: Math.min(position + typed.length, OTP_LENGTH - 1),
  };
}

function errorText(error: ErrorLike): string {
  if (!error) return "";
  if (typeof error === "string") return error;
  return [error.message, error.code, error.name, error.error_description].filter(Boolean).join(" ").toLowerCase();
}

function errorStatus(error: ErrorLike): number {
  if (!error || typeof error === "string") return 0;
  return Number(error.status ?? error.statusCode ?? 0);
}

export function classifyAuthError(error: ErrorLike, operation: AuthOperation = "generic"): AuthIssue {
  const text = errorText(error);
  const status = errorStatus(error);
  const isSendOperation = operation === "send" || operation === "login_send" || operation === "signup_send";

  if (status === 429 || /rate|too many|over_request_rate_limit|email rate limit/.test(text)) {
    return { kind: "rate_limit", message: "Too many attempts. Wait for the timer, then try again." };
  }
  if (/network|failed to fetch|fetch failed|load failed|offline|timeout|timed out/.test(text)) {
    return { kind: "network", message: "We couldn’t reach the authentication service. Check your connection and try again." };
  }
  if (operation === "verify" && /expired|otp_expired|invalid|otp_disabled|token.*not found|bad.*token|already.*used/.test(text)) {
    return {
      kind: "invalid_code",
      message: "That code is invalid, expired, or already used. Request a new code if needed.",
    };
  }
  if (/already registered|already exists|user_already_exists/.test(text)) {
    return { kind: "neutral_send", message: OTP_REQUEST_MESSAGE };
  }
  // A refusal to create a missing user must look exactly like a sent code;
  // otherwise the response would reveal which emails already have accounts.
  if ((operation === "login_send" || operation === "signup_send") && /otp_disabled|signups not allowed for otp|user not found/.test(text)) {
    return { kind: "neutral_send", message: OTP_REQUEST_MESSAGE };
  }
  if (operation === "signup_send" && /signup.*disabled|signups not allowed/.test(text)) {
    return {
      kind: "signup_unavailable",
      message: "New account creation is temporarily unavailable. Please try again later or contact GoWorkora support.",
    };
  }
  if (isSendOperation) {
    return { kind: "send_failed", message: "We couldn’t send a code right now. Please wait a moment and try again." };
  }
  if (operation === "profile") {
    return { kind: "profile_failed", message: "Your email is verified, but we couldn’t finish the profile. Please try again." };
  }
  if (operation === "signout") {
    return { kind: "signout_failed", message: "We couldn’t sign you out safely. Check your connection and try again." };
  }
  if (operation === "callback") {
    return { kind: "callback_failed", message: "That verification link could not be completed. Request a new code instead." };
  }
  return { kind: "unknown", message: "Something went wrong. Please try again." };
}

export function cooldownRemaining(requestedAt: number, now = Date.now(), seconds = DEFAULT_RESEND_COOLDOWN_SECONDS): number {
  if (!requestedAt) return 0;
  return Math.max(0, Math.ceil((requestedAt + seconds * 1000 - now) / 1000));
}

/** Minimal slice of supabase.auth used by these helpers (easy to fake in tests). */
export type AuthApi = {
  signInWithOtp(credentials: {
    email: string;
    options?: { shouldCreateUser?: boolean; data?: object };
  }): Promise<{ error: ErrorLike }>;
  verifyOtp(params: { email: string; token: string; type: "email" }): Promise<{
    data: { user: User | null; session: Session | null } | null;
    error: ErrorLike;
  }>;
  signInWithPassword(credentials: { email: string; password: string }): Promise<{
    data: { user: User | null; session: Session | null } | null;
    error: ErrorLike;
  }>;
};

export type OtpRequestResult =
  | { ok: true; email: string; requestedAt: number; message: string; deliveryUnconfirmed: boolean }
  | { ok: false; error: AuthIssue };

/**
 * One entry for everyone: "Continue with email". New and existing emails both
 * receive a code (shouldCreateUser), no role or profile metadata is sent, and
 * the account type is chosen only after the email is verified.
 */
export async function requestEmailOtp(auth: AuthApi, { email, now = Date.now() }: { email: string; now?: number }): Promise<OtpRequestResult> {
  const normalizedEmail = normalizeEmail(email);
  if (!isValidEmail(normalizedEmail)) {
    return { ok: false, error: { kind: "validation", message: "Enter a valid email address to continue." } };
  }
  const operation: AuthOperation = "signup_send";
  const neutral = (deliveryUnconfirmed: boolean): OtpRequestResult => ({
    ok: true,
    email: normalizedEmail,
    requestedAt: now,
    message: OTP_REQUEST_MESSAGE,
    deliveryUnconfirmed,
  });
  try {
    const { error } = await auth.signInWithOtp({ email: normalizedEmail, options: { shouldCreateUser: true, data: undefined } });
    if (error) {
      const issue = classifyAuthError(error, operation);
      return issue.kind === "neutral_send" ? neutral(true) : { ok: false, error: issue };
    }
    return neutral(false);
  } catch (error) {
    const issue = classifyAuthError(error as ErrorLike, operation);
    return issue.kind === "neutral_send" ? neutral(true) : { ok: false, error: issue };
  }
}

export type SignInResult = { ok: true; user: User; session: Session | null } | { ok: false; error: AuthIssue };

const INVALID_CODE: AuthIssue = {
  kind: "invalid_code",
  message: "That code is invalid, expired, or already used. Request a new code if needed.",
};

export async function verifyEmailOtp(auth: AuthApi, { email, code }: { email: string; code: string }): Promise<SignInResult> {
  const token = normalizeOtp(code);
  if (token.length !== OTP_LENGTH) {
    return { ok: false, error: { kind: "invalid_code", message: `Enter all ${OTP_LENGTH} digits from your email.` } };
  }
  try {
    const { data, error } = await auth.verifyOtp({ email: normalizeEmail(email), token, type: "email" });
    if (error || !data?.user) {
      return { ok: false, error: error ? classifyAuthError(error, "verify") : INVALID_CODE };
    }
    return { ok: true, user: data.user, session: data.session ?? null };
  } catch (error) {
    return { ok: false, error: classifyAuthError(error as ErrorLike, "verify") };
  }
}

// Passwords are optional. Accounts are still created and confirmed with an
// emailed code, and a forgotten password is recovered the same way.
export const PASSWORD_MIN_LENGTH = 10;
// bcrypt ignores everything after 72 bytes, so longer passwords are refused.
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_SIGN_IN_FAILED = "That email and password don’t match. Check them, or sign in with an emailed code instead.";

function utf8Length(value: string): number {
  // TextEncoder is available in Hermes, but count manually to stay portable.
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export function validateNewPassword(
  password: string,
  { confirm, email }: { confirm?: string; email?: string } = {},
): { ok: true } | { ok: false; message: string } {
  const value = String(password ?? "");
  if (value.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, message: `Use at least ${PASSWORD_MIN_LENGTH} characters.` };
  }
  if (utf8Length(value) > PASSWORD_MAX_BYTES) {
    return { ok: false, message: `Use a shorter password (at most ${PASSWORD_MAX_BYTES} characters).` };
  }
  if (/^(.)\1+$/.test(value)) {
    return { ok: false, message: "Don’t repeat a single character. Choose something harder to guess." };
  }
  const normalized = value.trim().toLowerCase();
  const mail = normalizeEmail(email);
  if (mail && (normalized === mail || normalized === mail.slice(0, mail.lastIndexOf("@")))) {
    return { ok: false, message: "Don’t use your email address as your password." };
  }
  if (confirm !== undefined && String(confirm) !== value) {
    return { ok: false, message: "The two passwords don’t match." };
  }
  return { ok: true };
}

export function classifyPasswordError(error: ErrorLike, operation: PasswordOperation = "password_sign_in"): AuthIssue {
  const text = errorText(error);
  const status = errorStatus(error);
  if (status === 429 || /rate|too many|over_request_rate_limit/.test(text)) {
    return { kind: "rate_limit", message: "Too many attempts. Wait a few minutes, then try again." };
  }
  if (/network|failed to fetch|fetch failed|load failed|offline|timeout|timed out/.test(text)) {
    return { kind: "network", message: "We couldn’t reach the authentication service. Check your connection and try again." };
  }
  if (operation === "password_sign_in") {
    // One message for a wrong password, an unknown email and an unconfirmed
    // account, so the form never reveals which emails have accounts.
    return { kind: "invalid_credentials", message: PASSWORD_SIGN_IN_FAILED };
  }
  if (/reauthentication_not_valid|nonce|invalid.*code|expired/.test(text)) {
    return { kind: "invalid_code", message: "That code is invalid or expired. Save again to get a new one." };
  }
  if (/reauthentication_needed|requires reauthentication/.test(text)) {
    return { kind: "reauthentication_needed", message: "For your security, confirm it’s you with a code we’ll email you." };
  }
  const reasons = error && typeof error === "object" ? error.reasons : undefined;
  if (/pwned|leaked|breach/.test(text) || (Array.isArray(reasons) && reasons.includes("pwned"))) {
    return { kind: "weak_password", message: "That password has appeared in a data breach elsewhere. Choose a different one." };
  }
  if (/weak_password|weak password|at least|characters/.test(text)) {
    return { kind: "weak_password", message: `That password is too weak. Use at least ${PASSWORD_MIN_LENGTH} characters that are hard to guess.` };
  }
  if (/same_password|different from the old/.test(text)) {
    return { kind: "same_password", message: "That is already your password. Choose a new one." };
  }
  return { kind: "password_failed", message: "We couldn’t save your password. Please try again." };
}

export async function signInWithEmailPassword(auth: AuthApi, { email, password }: { email: string; password: string }): Promise<SignInResult> {
  const normalizedEmail = normalizeEmail(email);
  if (!isValidEmail(normalizedEmail)) {
    return { ok: false, error: { kind: "validation", message: "Enter a valid email address to continue." } };
  }
  if (!String(password ?? "")) {
    return { ok: false, error: { kind: "validation", message: "Enter your password." } };
  }
  try {
    const { data, error } = await auth.signInWithPassword({ email: normalizedEmail, password: String(password) });
    if (error || !data?.user) return { ok: false, error: classifyPasswordError(error, "password_sign_in") };
    return { ok: true, user: data.user, session: data.session ?? null };
  } catch (error) {
    return { ok: false, error: classifyPasswordError(error as ErrorLike, "password_sign_in") };
  }
}

/** Slice of supabase.auth used to set a password (easy to fake in tests). */
export type PasswordAuthApi = {
  updateUser(attributes: { password: string; nonce?: string }): Promise<{ data: { user: User | null } | null; error: ErrorLike }>;
  reauthenticate(): Promise<{ error: ErrorLike }>;
};

export type SetPasswordResult = { ok: true; user: User | null } | { ok: false; error: AuthIssue };

/**
 * Port of setAccountPassword (features/auth/flow.js). With secure password
 * change on, Supabase asks for an emailed code when the last sign-in is not
 * recent; pass that code as `nonce` on the second attempt.
 */
export async function setAccountPassword(
  auth: PasswordAuthApi,
  { password, confirm, email, nonce }: { password: string; confirm: string; email?: string | null; nonce?: string | null },
): Promise<SetPasswordResult> {
  const check = validateNewPassword(password, { confirm, email: email ?? "" });
  if (!check.ok) return { ok: false, error: { kind: "validation", message: check.message } };
  const attributes: { password: string; nonce?: string } = { password: String(password) };
  const code = normalizeOtp(nonce);
  if (code) attributes.nonce = code;
  try {
    const { data, error } = await auth.updateUser(attributes);
    if (error) return { ok: false, error: classifyPasswordError(error, "password_set") };
    return { ok: true, user: data?.user ?? null };
  } catch (error) {
    return { ok: false, error: classifyPasswordError(error as ErrorLike, "password_set") };
  }
}

/** Port of requestReauthenticationCode: emails the code that updateUser({ nonce }) needs. */
export async function requestReauthenticationCode(auth: PasswordAuthApi): Promise<{ ok: true } | { ok: false; error: AuthIssue }> {
  try {
    const { error } = await auth.reauthenticate();
    if (error) return { ok: false, error: classifyAuthError(error, "send") };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: classifyAuthError(error as ErrorLike, "send") };
  }
}
