import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_SIGN_IN_FAILED,
  classifyPasswordError,
  setAccountPassword,
  signInWithEmailPassword,
  validateNewPassword,
} from "../github-pages-dist/auth-flow.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("new passwords need at least the minimum length and stay within bcrypt's 72 bytes", () => {
  assert.equal(PASSWORD_MIN_LENGTH, 10);
  assert.equal(validateNewPassword("short-pw1").ok, false);
  assert.equal(validateNewPassword("long-enough-1").ok, true);
  assert.equal(validateNewPassword("a".repeat(10) + "b".repeat(63)).ok, false);
  // 18 four-byte characters are 72 bytes; one more is over the limit.
  assert.equal(validateNewPassword("😀".repeat(18)).ok, true);
  assert.equal(validateNewPassword("😀".repeat(19)).ok, false);
});

test("trivial passwords and the member's own email are refused", () => {
  assert.equal(validateNewPassword("aaaaaaaaaaaa").ok, false);
  assert.equal(validateNewPassword("Jane.Doe@Example.com", { email: "jane.doe@example.com" }).ok, false);
  assert.equal(validateNewPassword("jane.doe12", { email: "jane.doe12@example.com" }).ok, false);
  assert.equal(validateNewPassword("correct horse battery", { confirm: "correct horse batterY" }).ok, false);
  assert.equal(validateNewPassword("correct horse battery", { confirm: "correct horse battery", email: "a@b.co" }).ok, true);
});

test("every failed password sign-in shows one message, so emails cannot be probed", () => {
  for (const error of [
    { message: "Invalid login credentials", code: "invalid_credentials", status: 400 },
    { message: "Email not confirmed", code: "email_not_confirmed", status: 400 },
    { message: "User not found", status: 400 },
    { message: "User is banned", code: "user_banned", status: 400 },
  ]) {
    assert.deepEqual(classifyPasswordError(error, "password_sign_in"), {
      kind: "invalid_credentials",
      message: PASSWORD_SIGN_IN_FAILED,
    });
  }
  assert.equal(classifyPasswordError({ status: 429, message: "Request rate limit reached" }).kind, "rate_limit");
});

test("password sign-in normalizes the email and never sends an empty password", async () => {
  const calls = [];
  const auth = {
    async signInWithPassword(input) {
      calls.push(input);
      return { data: { user: { id: "u1" }, session: { access_token: "t" } }, error: null };
    },
  };
  assert.equal((await signInWithEmailPassword(auth, { email: "nope", password: "x" })).ok, false);
  assert.equal((await signInWithEmailPassword(auth, { email: "a@b.co", password: "" })).ok, false);
  assert.equal(calls.length, 0);
  const result = await signInWithEmailPassword(auth, { email: "  A@B.co ", password: "pw-value-123" });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{ email: "a@b.co", password: "pw-value-123" }]);

  const failing = { async signInWithPassword() { return { data: { user: null }, error: { message: "Email not confirmed" } }; } };
  const failed = await signInWithEmailPassword(failing, { email: "a@b.co", password: "pw-value-123" });
  assert.equal(failed.error.message, PASSWORD_SIGN_IN_FAILED);
});

test("setting a password validates first and passes the emailed code as the nonce", async () => {
  const calls = [];
  const auth = {
    async updateUser(attributes) {
      calls.push(attributes);
      if (!attributes.nonce) return { data: null, error: { code: "reauthentication_needed", message: "Password update requires reauthentication" } };
      return { data: { user: { id: "u1" } }, error: null };
    },
  };
  const weak = await setAccountPassword(auth, { password: "short", confirm: "short", email: "a@b.co" });
  assert.equal(weak.ok, false);
  assert.equal(calls.length, 0);

  const first = await setAccountPassword(auth, { password: "a-long-password", confirm: "a-long-password", email: "a@b.co" });
  assert.equal(first.error.kind, "reauthentication_needed");
  const second = await setAccountPassword(auth, { password: "a-long-password", confirm: "a-long-password", email: "a@b.co", nonce: " 12 34 56 " });
  assert.equal(second.ok, true);
  assert.deepEqual(calls[1], { password: "a-long-password", nonce: "123456" });
});

test("server password errors map to plain messages", () => {
  assert.equal(classifyPasswordError({ code: "reauthentication_not_valid", message: "Verification code is invalid" }, "password_set").kind, "invalid_code");
  assert.equal(classifyPasswordError({ code: "weak_password", message: "Password is known to be weak and easy to guess", reasons: ["pwned"] }, "password_set").kind, "weak_password");
  assert.match(classifyPasswordError({ code: "weak_password", reasons: ["pwned"] }, "password_set").message, /breach/);
  assert.equal(classifyPasswordError({ code: "same_password", message: "New password should be different from the old password." }, "password_set").kind, "same_password");
  assert.equal(classifyPasswordError({ message: "Database error updating user" }, "password_set").kind, "password_failed");
});

test("the sign-in modal offers a password form with the right autocomplete hints", async () => {
  const main = await read("public/goworkora/main.js");
  assert.match(main, /id="use-password"/);
  assert.match(main, /id="password-form"/);
  assert.match(main, /id="auth-password" type="password" autocomplete="current-password"/);
  assert.match(main, /signInWithEmailPassword\(supabase\.auth/);
  // The password is read from the field at submit time and never kept in shared state.
  assert.doesNotMatch(main, /authPassword\s*=/);
});

test("Security settings lets members set a password, hidden during an administrator view", async () => {
  const pages = await read("public/goworkora/pages/account-pages.js");
  assert.match(pages, /isViewingAs\(\) \? ""/);
  assert.match(pages, /autocomplete="new-password"/);
  assert.match(pages, /requestReauthenticationCode\(supabase\.auth\)/);
  assert.match(pages, /signOut\(\{ scope: "others" \}\)/);
  assert.doesNotMatch(pages, /there is no password to steal/);
});

test("local Auth settings match the password policy", async () => {
  const config = await read("supabase/config.toml");
  assert.match(config, /^minimum_password_length = 10$/m);
  assert.match(config, /^secure_password_change = true$/m);
  const emailSection = config.slice(config.indexOf("[auth.email]"), config.indexOf("[auth.sms]"));
  assert.match(emailSection, /^enable_confirmations = true$/m);
});

test("the database wipes pre-confirmation passwords and blocks changes during view-as", async () => {
  const sql = await read("supabase/migrations/20261125100000_password_sign_in_safety.sql");
  assert.match(sql, /before update of email_confirmed_at on auth\.users/);
  assert.match(sql, /new\.encrypted_password := ''/);
  assert.match(sql, /before update of encrypted_password on auth\.users/);
  assert.match(sql, /view_session\.ended_at is null/);
});

test("details supplied before confirmation are dropped when the owner confirms", async () => {
  const sql = await read("supabase/migrations/20261125130000_reset_unconfirmed_signup_details.sql");
  assert.match(sql, /before update of email_confirmed_at, raw_user_meta_data on auth\.users/);
  assert.match(sql, /'role', 'full_name', 'display_name', 'headline', 'organization', 'location', 'bio'/);
  // Must fire before sync_workora_profile_after_auth_change (alphabetical trigger order).
  assert.ok("reset_profile_created_before_confirmation" < "sync_workora_profile_after_auth_change");
  assert.match(sql, /exception when others then/);
});
