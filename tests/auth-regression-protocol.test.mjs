// AUTH REGRESSION (protocol level). Protected area: passwordless email OTP, email verification,
// session handling, logout, session refresh.
//
// These tests run the REAL Supabase client bundle the site ships (public/goworkora/vendor) and GoWorkora's
// own OTP flow (features/auth/flow.js) against a small in-memory stand-in for Supabase Auth. They prove the
// requests the browser sends and what the app does with each answer. They do not prove the hosted Auth
// service itself behaves (see scripts/auth-e2e.mjs for that, against a real local stack).
// Registered in tests/auth-protection-manifest.json. Do not weaken without a written reason in the PR.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createClient } from "../public/goworkora/vendor/supabase-js-2.110.6.js";
import { requestEmailOtp, verifyEmailOtp, restoreAuthenticatedUser } from "../public/goworkora/features/auth/flow.js";

const jwt = (exp, extra = {}) =>
  ["e30", Buffer.from(JSON.stringify({ sub: "user-1", role: "authenticated", exp, ...extra })).toString("base64url"), "sig"].join(".");
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** An in-memory Supabase Auth. Knows one valid code and one live refresh token at a time. */
function fakeAuthServer({ code = "123456", signupsAllowed = true, accessSeconds = 3600 } = {}) {
  const state = { calls: [], refreshToken: null, revoked: new Set(), known: new Set(["known@example.test"]), counter: 0 };
  const session = (email) => {
    state.counter += 1;
    state.refreshToken = `refresh-${state.counter}`;
    return {
      access_token: jwt(Math.floor(Date.now() / 1000) + accessSeconds, { email }),
      refresh_token: state.refreshToken,
      expires_in: accessSeconds,
      token_type: "bearer",
      user: { id: "user-1", aud: "authenticated", email, email_confirmed_at: new Date().toISOString() },
    };
  };
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : {};
    state.calls.push({ method: init.method || "GET", path: u.pathname, query: u.search, body, auth: init.headers?.Authorization || init.headers?.authorization });
    if (u.pathname === "/auth/v1/otp") {
      if (body.create_user === false && !state.known.has(body.email)) return json(422, { code: "otp_disabled", msg: "Signups not allowed for otp" });
      if (body.create_user !== false && !signupsAllowed) return json(422, { code: "signup_disabled", msg: "Signups not allowed for this instance" });
      return json(200, {});
    }
    if (u.pathname === "/auth/v1/verify") {
      if (body.token !== code || body.type !== "email") return json(403, { code: "otp_expired", msg: "Token has expired or is invalid" });
      return json(200, session(body.email));
    }
    if (u.pathname === "/auth/v1/token" && u.search.includes("grant_type=refresh_token")) {
      if (body.refresh_token !== state.refreshToken || state.revoked.has(body.refresh_token)) return json(400, { code: "refresh_token_not_found", msg: "Invalid Refresh Token: Refresh Token Not Found" });
      return json(200, session("known@example.test"));
    }
    if (u.pathname === "/auth/v1/user") return json(200, { id: "user-1", email: "known@example.test" });
    if (u.pathname === "/auth/v1/logout") {
      state.revoked.add(state.refreshToken);
      return new Response(null, { status: 204 });
    }
    return json(404, { msg: "not found" });
  };
  return { state, fetch };
}

function clientFor(server) {
  const store = new Map();
  const client = createClient("http://auth.test", "publishable-key", {
    auth: {
      storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
      persistSession: true,
      autoRefreshToken: false, // no background timer in a test; refresh is driven by getSession
      detectSessionInUrl: false,
    },
    global: { fetch: server.fetch },
  });
  return { client, store };
}

test("client signup: the first email request creates the account and sends no role or profile data", async () => {
  const server = fakeAuthServer();
  const { client } = clientFor(server);
  const result = await requestEmailOtp(client.auth, { email: "New.Person@Example.test", createUser: true });
  assert.equal(result.ok, true);
  const call = server.state.calls.find((c) => c.path === "/auth/v1/otp");
  assert.equal(call.body.email, "new.person@example.test", "email is normalised");
  assert.equal(call.body.create_user, true);
  assert.deepEqual(call.body.data, {}, "no role, name or other profile data may ride on the signup request");
});

test("freelancer signup: choosing a role is not part of the auth request (it happens after verification)", async () => {
  const server = fakeAuthServer();
  const { client } = clientFor(server);
  await requestEmailOtp(client.auth, { email: "free@example.test", createUser: true });
  const body = JSON.stringify(server.state.calls[0].body);
  assert.doesNotMatch(body, /freelancer|client|admin|role/i, "a user cannot self-assign a role through signup metadata");
});

test("email verification: a correct six-digit code returns a session and stores it", async () => {
  const server = fakeAuthServer();
  const { client, store } = clientFor(server);
  const result = await verifyEmailOtp(client.auth, { email: "known@example.test", code: "123 456" });
  assert.equal(result.ok, true);
  assert.equal(result.user.email, "known@example.test");
  const verify = server.state.calls.find((c) => c.path === "/auth/v1/verify");
  assert.equal(verify.body.type, "email", "the OTP type must stay 'email'");
  assert.equal(verify.body.token, "123456", "spaces are stripped before sending");
  assert.equal(store.size, 1, "the session is persisted");
});

test("email verification: a wrong code gives a neutral error and creates no session", async () => {
  const server = fakeAuthServer();
  const { client, store } = clientFor(server);
  const result = await verifyEmailOtp(client.auth, { email: "known@example.test", code: "000000" });
  assert.equal(result.ok, false);
  assert.equal(store.size, 0);
  assert.match(result.error.message, /invalid, expired, or already used/i, "wrong, expired and used codes share one message");
  const short = await verifyEmailOtp(client.auth, { email: "known@example.test", code: "123" });
  assert.equal(short.ok, false);
  assert.equal(server.state.calls.filter((c) => c.path === "/auth/v1/verify").length, 1, "a short code never reaches the server");
});

test("login: an existing member requests a code without creating an account", async () => {
  const server = fakeAuthServer();
  const { client } = clientFor(server);
  const result = await requestEmailOtp(client.auth, { email: "known@example.test", createUser: false });
  assert.equal(result.ok, true);
  assert.equal(server.state.calls[0].body.create_user, false);
});

test("login: an unknown email gets the same neutral answer as a known one, so accounts cannot be enumerated", async () => {
  const server = fakeAuthServer();
  const { client } = clientFor(server);
  const known = await requestEmailOtp(client.auth, { email: "known@example.test", createUser: false });
  const unknown = await requestEmailOtp(client.auth, { email: "nobody@example.test", createUser: false });
  assert.equal(unknown.ok, known.ok);
  assert.equal(unknown.message, known.message);
});

test("session refresh: an expiring session is renewed with the stored refresh token and storage is updated", async () => {
  const server = fakeAuthServer({ accessSeconds: 30 }); // inside the client's expiry margin, so getSession must refresh
  const { client } = clientFor(server);
  await verifyEmailOtp(client.auth, { email: "known@example.test", code: "123456" });
  const firstRefresh = server.state.refreshToken;
  const { data } = await client.auth.getSession();
  const refresh = server.state.calls.find((c) => c.path === "/auth/v1/token");
  assert.ok(refresh, "the client asked for a new token");
  assert.equal(refresh.body.refresh_token, firstRefresh, "it presented the stored refresh token");
  assert.ok(data.session, "the user is still signed in");
  assert.notEqual(data.session.refresh_token, firstRefresh, "the refresh token was rotated");
});

test("session refresh: an expired session whose refresh token was revoked signs the user out instead of leaving a half-session", async () => {
  const server = fakeAuthServer({ accessSeconds: -5 }); // access token already expired
  const { client, store } = clientFor(server);
  await verifyEmailOtp(client.auth, { email: "known@example.test", code: "123456" });
  server.state.revoked.add(server.state.refreshToken);
  const { data } = await client.auth.getSession();
  assert.equal(data.session, null);
  assert.equal(store.size, 0, "stored credentials are cleared");
});

test("logout: ends the session on the server and clears storage, and the old refresh token stops working", async () => {
  const server = fakeAuthServer();
  const { client, store } = clientFor(server);
  await verifyEmailOtp(client.auth, { email: "known@example.test", code: "123456" });
  const token = server.state.refreshToken;
  await client.auth.signOut();
  const logout = server.state.calls.find((c) => c.path === "/auth/v1/logout");
  assert.ok(logout, "the server was told");
  assert.match(logout.auth || "", /^Bearer /, "with the user's own token");
  assert.equal(store.size, 0);
  assert.equal((await client.auth.getSession()).data.session, null);
  assert.ok(server.state.revoked.has(token), "the refresh token is revoked");
});

test("restoring a session asks the server who the user is and never trusts a stored user object", async () => {
  const server = fakeAuthServer();
  const { client } = clientFor(server);
  await verifyEmailOtp(client.auth, { email: "known@example.test", code: "123456" });
  const restored = await restoreAuthenticatedUser(client.auth);
  assert.equal(restored.ok, true);
  assert.ok(server.state.calls.some((c) => c.path === "/auth/v1/user"), "getUser hits the server");
});

test("the site's own client never turns off session persistence or refresh", () => {
  const main = readFileSync(new URL("../public/goworkora/main.js", import.meta.url), "utf8");
  const create = main.match(/createClient\([^;]*;/)?.[0] || "";
  assert.ok(create, "main.js creates the Supabase client");
  assert.doesNotMatch(create, /persistSession\s*:\s*false|autoRefreshToken\s*:\s*false/);
  assert.doesNotMatch(create, /service_role|SERVICE_ROLE|sb_secret_/);
});

test("the browser-config generator refuses a secret or service-role key (it can only ever ship the publishable key)", () => {
  const env = {
    ...process.env,
    GOWORKORA_PUBLIC_ENVIRONMENT: "test",
    GOWORKORA_PUBLIC_SITE_URL: "https://example.test",
    GOWORKORA_SUPABASE_URL: "https://abcdefghijklmnop.supabase.co",
    GOWORKORA_BUILD_ID: "regression",
  };
  const serviceJwt = ["e30", Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url"), "sig"].join(".");
  // Built at run time so this file never contains a secret-shaped literal (the repository is scanned for them).
  const secretKey = ["sb", "secret", "0123456789abcdefghijklmnop"].join("_");
  for (const key of [secretKey, serviceJwt]) {
    const run = spawnSync(process.execPath, ["scripts/generate-goworkora-config.mjs", "--root", "github-pages-dist"], { env: { ...env, GOWORKORA_SUPABASE_PUBLISHABLE_KEY: key }, encoding: "utf8" });
    assert.notEqual(run.status, 0, "a secret key must make the generator fail");
    assert.match(run.stderr, /GOWORKORA_SUPABASE_PUBLISHABLE_KEY must/);
  }
});
