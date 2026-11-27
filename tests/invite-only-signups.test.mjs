import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { INVITE_ONLY_MESSAGE, classifyAuthError, requestEmailOtp } from "../public/goworkora/features/auth/flow.js";
import { inviteBannerMarkup, inviteIsUsable, inviteOnlyMarkup } from "../public/goworkora/shared/founding-beta.js";

function fakeAuth(response = {}) {
  const calls = [];
  return { calls, signInWithOtp: async (request) => { calls.push(request); return response; } };
}

test("logging in while sign-ups are invite-only never creates an account", async () => {
  const auth = fakeAuth();
  await requestEmailOtp(auth, { email: "member@example.com", createUser: false, inviteCode: "IGNORED" });
  assert.deepEqual(auth.calls[0].options, { shouldCreateUser: false, data: undefined });
});

test("an invited sign-up sends its code for the database to check", async () => {
  const auth = fakeAuth();
  await requestEmailOtp(auth, { email: "new@example.com", inviteCode: " 6MYVNCPM8X " });
  assert.deepEqual(auth.calls[0].options, { shouldCreateUser: true, data: { invite_code: "6MYVNCPM8X" } });
  const open = fakeAuth();
  await requestEmailOtp(open, { email: "new@example.com" });
  assert.deepEqual(open.calls[0].options, { shouldCreateUser: true, data: undefined }, "open sign-up still sends no metadata");
});

test("a refused sign-up shows the invitation message; an unknown login still looks like a sent code", async () => {
  assert.deepEqual(classifyAuthError({ message: "Database error saving new user" }, "signup_send"), { kind: "invite_only", message: INVITE_ONLY_MESSAGE });
  assert.equal(classifyAuthError({ message: "Signups not allowed for otp", code: "otp_disabled" }, "signup_send").kind, "neutral_send");
  const refused = await requestEmailOtp(fakeAuth({ error: { message: "Signups not allowed for otp" } }), { email: "ghost@example.com", createUser: false });
  assert.equal(refused.ok, true);
});

test("the invitation step escapes text and only valid invites skip it", () => {
  assert.equal(inviteIsUsable({ code: "A", status: "valid" }), true);
  assert.equal(inviteIsUsable({ code: "A", status: "expired" }), false);
  assert.equal(inviteIsUsable(null), false);
  const markup = inviteOnlyMarkup({ message: INVITE_ONLY_MESSAGE, invite: { code: "<b>X", status: "unknown" }, error: "<i>bad</i>" });
  assert.match(markup, /invitation or referral only/);
  assert.doesNotMatch(markup, /<b>X|<i>bad/);
  assert.match(inviteBannerMarkup({ code: "X", status: "expired" }, { inviteOnly: true }), /Ask the person who invited you/);
  assert.doesNotMatch(inviteBannerMarkup({ code: "X", status: "expired" }, { inviteOnly: true }), /Sign-up is open/);
});

test("the app reads the flag and gates sign-up before any code is requested", async () => {
  const main = await readFile(new URL("../public/goworkora/main.js", import.meta.url), "utf8");
  assert.match(main, /inviteOnly=flags\?\.invite_only_signups===true/);
  assert.match(main, /if\(authStep==='email'&&inviteOnly&&authMode==='signup'&&!inviteIsUsable\(currentInvite\(\)\)\)/);
  assert.match(main, /createUser:!inviteOnly\|\|usableInvite/);
});
