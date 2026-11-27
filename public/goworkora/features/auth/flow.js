export const OTP_LENGTH = 6;
export const DEFAULT_RESEND_COOLDOWN_SECONDS = 60;
export const PROTECTED_ACCOUNT_HASH = "#account";
// Every valid email receives a code (new and existing accounts alike), so the
// response never reveals whether an account exists.
export const INVITE_ONLY_MESSAGE =
  "Due to a high volume of applications, we are currently accepting new members by invitation or referral only. Thank you for your interest — we’ll be in touch if more spots become available.";

export const OTP_REQUEST_MESSAGE =
  "Check your inbox for a 6-digit code. It works for new and existing accounts.";

const ACCOUNT_ROLES = new Set(["client", "freelancer"]);

export function isAccountRole(value) {
  return ACCOUNT_ROLES.has(value);
}

export function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

export function signupRoleFromReturnTo(value) {
  try {
    const base = "https://goworkora.invalid";
    const url = new URL(String(value ?? ""), base);
    if (url.origin !== base) return null;
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (path === "/app/client") return "client";
    if (path === "/app/freelancer") return "freelancer";
    return null;
  } catch {
    return null;
  }
}

export function isValidEmail(value) {
  const email = normalizeEmail(value);
  if (!email || email.length > 254 || /\s/.test(email)) return false;
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return local.length <= 64 && domain.includes(".") && !domain.startsWith(".") && !domain.endsWith(".");
}

export function maskEmail(value) {
  const email = normalizeEmail(value);
  const at = email.lastIndexOf("@");
  if (at <= 0) return "your email address";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const visibleStart = local.slice(0, Math.min(2, local.length));
  const visibleEnd = local.length > 3 ? local.slice(-1) : "";
  return `${visibleStart}${"•".repeat(Math.max(3, local.length - visibleStart.length - visibleEnd.length))}${visibleEnd}@${domain}`;
}

export function normalizeOtp(value) {
  return String(value ?? "").replace(/\D/g, "").slice(0, OTP_LENGTH);
}

export function splitOtp(value) {
  const code = normalizeOtp(value);
  return Array.from({ length: OTP_LENGTH }, (_, index) => code[index] ?? "");
}

/**
 * Apply whatever arrived in one OTP box to the full code. Typing yields one
 * digit; iOS/Android one-time-code autofill and some keyboards deliver the
 * whole code into a single box, so it is spread across the following boxes.
 */
export function distributeOtpDigits(current, index, incoming) {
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

function errorText(error) {
  if (!error) return "";
  if (typeof error === "string") return error;
  return [error.message, error.code, error.name, error.error_description]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export function classifyAuthError(error, operation = "generic") {
  const text = errorText(error);
  const status = Number(error?.status ?? error?.statusCode ?? 0);
  const isSendOperation = ["send", "login_send", "signup_send"].includes(operation);

  if (status === 429 || /rate|too many|over_request_rate_limit|email rate limit/.test(text)) {
    return { kind: "rate_limit", message: "Too many attempts. Wait for the timer, then try again." };
  }
  if (/network|failed to fetch|fetch failed|load failed|offline|timeout|timed out/.test(text)) {
    return { kind: "network", message: "We couldn’t reach the authentication service. Check your connection and try again." };
  }
  if (
    operation === "verify" &&
    /expired|otp_expired|invalid|otp_disabled|token.*not found|bad.*token|already.*used/.test(text)
  ) {
    return {
      kind: "invalid_code",
      message: "That code is invalid, expired, or already used. Request a new code if needed.",
    };
  }
  // The database refuses new accounts without a valid invite while sign-ups are invite-only.
  if (/invitation only|invite_only_signup|database error saving new user/.test(text)) {
    return { kind: "invite_only", message: INVITE_ONLY_MESSAGE };
  }
  if (/already registered|already exists|user_already_exists/.test(text)) {
    return {
      kind: "neutral_send",
      message: OTP_REQUEST_MESSAGE,
    };
  }
  // A refusal to create a missing user must look exactly like a sent code;
  // otherwise the response would reveal which emails already have accounts.
  if (
    (operation === "login_send" || operation === "signup_send") &&
    /otp_disabled|signups not allowed for otp|user not found/.test(text)
  ) {
    return {
      kind: "neutral_send",
      message: OTP_REQUEST_MESSAGE,
    };
  }
  if (
    operation === "signup_send" &&
    /signup.*disabled|signups not allowed/.test(text)
  ) {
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

export function cooldownRemaining(requestedAt, now = Date.now(), seconds = DEFAULT_RESEND_COOLDOWN_SECONDS) {
  if (!requestedAt) return 0;
  return Math.max(0, Math.ceil((requestedAt + seconds * 1000 - now) / 1000));
}

export function isProfileComplete(profile) {
  if (!profile || !isAccountRole(profile.role) || !String(profile.full_name ?? "").trim()) return false;
  if (profile.role === "client") return Boolean(String(profile.organization ?? "").trim());
  return Boolean(String(profile.headline ?? "").trim());
}

export function getRoleDestination(role) {
  return role === "client" ? "#account/client" : role === "freelancer" ? "#account/freelancer" : PROTECTED_ACCOUNT_HASH;
}

export function protectedRoleFromHash(hash) {
  const normalized = String(hash ?? "").toLowerCase();
  if (normalized === "#account/client") return "client";
  if (normalized === "#account/freelancer") return "freelancer";
  return null;
}

export function resolveProtectedAccountRoute({ hash, authReady, authenticated, role }) {
  const normalized = String(hash ?? "").toLowerCase();
  if (!normalized.startsWith(PROTECTED_ACCOUNT_HASH)) return { action: "ignore", destination: null };
  if (!authReady) return { action: "wait", destination: null };
  if (!authenticated) return { action: "login", destination: normalized };
  return { action: "open", destination: getRoleDestination(role) };
}

export function callbackCodeFromUrl(href) {
  try {
    return new URL(href).searchParams.get("code");
  } catch {
    return null;
  }
}

export function removeAuthCallbackParameters(href) {
  const url = new URL(href);
  ["code", "error", "error_code", "error_description", "workora_redirect"].forEach((key) => url.searchParams.delete(key));
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * One entry for everyone: "Continue with email". New and existing emails both
 * receive a code (shouldCreateUser), no role or profile metadata is sent, and
 * the account type is chosen only after the email is verified.
 *
 * While sign-ups are invite-only, logging in passes createUser: false so an
 * unknown email never becomes an account (and still looks like a sent code),
 * and a sign-up sends its invite code, which the database checks.
 */
export async function requestEmailOtp(auth, { email, now = Date.now(), createUser = true, inviteCode = "" }) {
  const normalizedEmail = normalizeEmail(email);
  if (!isValidEmail(normalizedEmail)) {
    return { ok: false, error: { kind: "validation", message: "Enter a valid email address to continue." } };
  }

  const operation = "signup_send";
  try {
    const code = String(inviteCode || "").trim();
    const options = { shouldCreateUser: createUser !== false, data: createUser !== false && code ? { invite_code: code } : undefined };
    const { error } = await auth.signInWithOtp({ email: normalizedEmail, options });
    if (error) {
      const issue = classifyAuthError(error, operation);
      if (issue.kind === "neutral_send") {
        return {
          ok: true,
          email: normalizedEmail,
          requestedAt: now,
          message: OTP_REQUEST_MESSAGE,
          deliveryUnconfirmed: true,
        };
      }
      return { ok: false, error: issue };
    }
    return {
      ok: true,
      email: normalizedEmail,
      requestedAt: now,
      message: OTP_REQUEST_MESSAGE,
      deliveryUnconfirmed: false,
    };
  } catch (error) {
    const issue = classifyAuthError(error, operation);
    if (issue.kind === "neutral_send") {
      return {
        ok: true,
        email: normalizedEmail,
        requestedAt: now,
        message: OTP_REQUEST_MESSAGE,
        deliveryUnconfirmed: true,
      };
    }
    return { ok: false, error: issue };
  }
}

export async function verifyEmailOtp(auth, { email, code }) {
  const token = normalizeOtp(code);
  if (token.length !== OTP_LENGTH) {
    return { ok: false, error: { kind: "invalid_code", message: `Enter all ${OTP_LENGTH} digits from your email.` } };
  }

  try {
    const { data, error } = await auth.verifyOtp({ email: normalizeEmail(email), token, type: "email" });
    if (error || !data?.user) {
      return {
        ok: false,
        error: error
          ? classifyAuthError(error, "verify")
          : {
              kind: "invalid_code",
              message: "That code is invalid, expired, or already used. Request a new code if needed.",
            },
      };
    }
    return { ok: true, user: data.user, session: data.session ?? null };
  } catch (error) {
    return { ok: false, error: classifyAuthError(error, "verify") };
  }
}

export async function restoreAuthenticatedUser(auth) {
  try {
    const { data, error } = await auth.getUser();
    if (error) return { ok: false, user: null, error: classifyAuthError(error, "session") };
    return { ok: true, user: data?.user ?? null, error: null };
  } catch (error) {
    return { ok: false, user: null, error: classifyAuthError(error, "session") };
  }
}

/** Account type suggested by the entry route (/signup/client, /signup/freelancer or a role dashboard returnTo). */
export function presetRoleForAuthRoute(path, returnTo) {
  const normalized = String(path ?? "").split("?")[0].replace(/\/+$/, "");
  if (normalized === "/signup/client") return "client";
  if (normalized === "/signup/freelancer") return "freelancer";
  return signupRoleFromReturnTo(returnTo) || "";
}

// Passwords are optional. Accounts are still created and confirmed with an
// emailed code, and a forgotten password is recovered the same way.
export const PASSWORD_MIN_LENGTH = 10;
// bcrypt ignores everything after 72 bytes, so longer passwords are refused.
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_SIGN_IN_FAILED =
  "That email and password don’t match. Check them, or sign in with an emailed code instead.";

export function validateNewPassword(password, { confirm, email } = {}) {
  const value = String(password ?? "");
  if (value.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, message: `Use at least ${PASSWORD_MIN_LENGTH} characters.` };
  }
  if (new TextEncoder().encode(value).length > PASSWORD_MAX_BYTES) {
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

export function classifyPasswordError(error, operation = "password_sign_in") {
  const text = errorText(error);
  const status = Number(error?.status ?? error?.statusCode ?? 0);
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
  if (/pwned|leaked|breach/.test(text) || (Array.isArray(error?.reasons) && error.reasons.includes("pwned"))) {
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

export async function signInWithEmailPassword(auth, { email, password }) {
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
    return { ok: false, error: classifyPasswordError(error, "password_sign_in") };
  }
}

/**
 * Set or change the signed-in user's password. With secure password change
 * on, Supabase asks for an emailed code when the last sign-in is not recent;
 * pass that code as `nonce` on the second attempt.
 */
export async function setAccountPassword(auth, { password, confirm, email, nonce }) {
  const check = validateNewPassword(password, { confirm, email });
  if (!check.ok) return { ok: false, error: { kind: "validation", message: check.message } };
  const attributes = { password: String(password) };
  const code = normalizeOtp(nonce);
  if (code) attributes.nonce = code;
  try {
    const { data, error } = await auth.updateUser(attributes);
    if (error) return { ok: false, error: classifyPasswordError(error, "password_set") };
    return { ok: true, user: data?.user ?? null };
  } catch (error) {
    return { ok: false, error: classifyPasswordError(error, "password_set") };
  }
}

export async function requestReauthenticationCode(auth) {
  try {
    const { error } = await auth.reauthenticate();
    if (error) return { ok: false, error: classifyAuthError(error, "send") };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: classifyAuthError(error, "send") };
  }
}
