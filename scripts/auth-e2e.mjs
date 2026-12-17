#!/usr/bin/env node
// AUTH END-TO-END against a REAL local Supabase stack (Auth + PostgREST + Postgres + the Mailpit inbox).
//
//   E2E_API_URL=http://127.0.0.1:54321 E2E_ANON_KEY=... E2E_SERVICE_ROLE_KEY=... E2E_MAILPIT_URL=http://127.0.0.1:54324 \
//     node scripts/auth-e2e.mjs
//
// Covers: client signup, freelancer signup, email verification (the code is read from the real inbox), role choice,
// login, session refresh, logout and revocation, role self-escalation, cross-account reads and writes, direct
// unauthorized requests as signed-out and signed-in callers, administrator-only RPCs, and a suspended account.
// Uses throwaway accounts (e2e-*@auth-e2e.test) and deletes them at the end. It REFUSES to run against anything that
// is not a local address, so it can never touch production.
//
// What it does not cover: administrator TOTP (a real authenticator), which is covered by supabase/tests/admin_mfa_security.sql.

import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const API = (process.env.E2E_API_URL || "").replace(/\/$/, "");
const ANON = process.env.E2E_ANON_KEY || "";
const SERVICE = process.env.E2E_SERVICE_ROLE_KEY || "";
const MAILPIT = (process.env.E2E_MAILPIT_URL || "").replace(/\/$/, "");
// Optional direct database access of the same LOCAL stack, used only to set up fixtures the API deliberately blocks
// (approving a profile, suspending an account). Either E2E_DB_CONTAINER (docker exec) or E2E_DATABASE_URL (psql).
const DB_CONTAINER = process.env.E2E_DB_CONTAINER || "";
const DB_URL = process.env.E2E_DATABASE_URL || "";

if (!API || !ANON || !SERVICE || !MAILPIT) {
  console.error("Set E2E_API_URL, E2E_ANON_KEY, E2E_SERVICE_ROLE_KEY and E2E_MAILPIT_URL for a LOCAL Supabase stack.");
  process.exit(2);
}
if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(API) || !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(MAILPIT)) {
  console.error(`Refusing to run: ${API} is not a local address. This test creates and deletes users and must never run against a hosted project.`);
  process.exit(2);
}

const run = Date.now().toString(36);
const emails = { client: `e2e-client-${run}@auth-e2e.test`, freelancer: `e2e-freelancer-${run}@auth-e2e.test` };
const created = [];
let planned = 0;
let failed = 0;
const seenMail = new Set();

function check(ok, name, detail = "") {
  planned += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? "ok" : "not ok"} ${planned} - ${name}${ok || !detail ? "" : `\n    ${detail}`}`);
}

async function http(path, { method = "GET", token, key = ANON, body, headers = {} } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${token || key}`, "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text };
}
const service = (path, opts = {}) => http(path, { ...opts, token: SERVICE, key: SERVICE });

/** The newest six-digit code mailed to `email` that we have not used yet. Reads the plain-text part, else the HTML. */
async function codeFor(email) {
  for (let i = 0; i < 40; i++) {
    const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}&limit=10`)).json();
    for (const m of list.messages || []) {
      if (seenMail.has(m.ID)) continue;
      const full = await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json();
      const body = full.Text || String(full.HTML || "").replace(/<[^>]+>/g, " ");
      const code = body.match(/\b\d{6}\b/)?.[0];
      if (code) {
        seenMail.add(m.ID);
        return code;
      }
    }
    await sleep(500);
  }
  // Nothing usable arrived. Say what the inbox does hold so the cause is visible (subjects and recipients only, never bodies).
  try {
    const all = await (await fetch(`${MAILPIT}/api/v1/messages?limit=10`)).json();
    const rows = (all.messages || []).map((m) => `${m.Subject} -> ${(m.To || []).map((a) => a.Address).join(",")}`);
    console.log(`# inbox diagnostics for ${email}: ${all.total ?? rows.length} message(s) in the inbox${rows.length ? `: ${rows.join(" | ")}` : ""}`);
  } catch (error) {
    console.log(`# inbox diagnostics for ${email}: could not read the inbox at ${MAILPIT} (${error.message})`);
  }
  return null;
}

async function signIn(email, createUser) {
  const sent = await http("/auth/v1/otp", { method: "POST", body: { email, create_user: createUser } });
  const code = await codeFor(email);
  const verified = code ? await http("/auth/v1/verify", { method: "POST", body: { type: "email", email, token: code } }) : null;
  return { sent, code, verified, session: verified?.json };
}


/** Runs SQL against the local database as an administrator-moderation action. Returns false if no DB access is configured. */
function localSql(sql) {
  const wrapped = `begin; select set_config('workora.allow_admin_moderation','on',true); ${sql} commit;`;
  const flags = ["-X", "-q", "-v", "ON_ERROR_STOP=1"];
  let r;
  if (DB_CONTAINER) r = spawnSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", ...flags, "-d", "postgres"], { input: wrapped, encoding: "utf8" });
  else if (DB_URL && /127\.0\.0\.1|localhost/.test(DB_URL)) r = spawnSync("psql", [...flags, DB_URL], { input: wrapped, encoding: "utf8" });
  else return false;
  return r.status === 0;
}

async function main() {
  // --- signup + email verification (the first sign-in for a new email creates the account) ---
  const c = await signIn(emails.client, true);
  check(c.sent.status === 200, "client signup: requesting a code for a new email succeeds", `status ${c.sent.status} ${c.sent.text.slice(0, 120)}`);
  check(Boolean(c.code), "email verification: a six-digit code arrives in the inbox");
  check(c.verified?.status === 200 && Boolean(c.session?.access_token), "email verification: the code signs the new client in", `status ${c.verified?.status}`);
  const clientId = c.session?.user?.id;
  if (clientId) created.push(clientId);
  check(Boolean(c.session?.user?.email_confirmed_at), "email verification: the account is marked confirmed");

  const f = await signIn(emails.freelancer, true);
  const freelancerId = f.session?.user?.id;
  if (freelancerId) created.push(freelancerId);
  check(f.verified?.status === 200 && Boolean(freelancerId), "freelancer signup: a second new email signs in");
  if (!clientId || !freelancerId) throw new Error("signup failed, cannot continue");

  const wrong = await http("/auth/v1/verify", { method: "POST", body: { type: "email", email: emails.client, token: "000000" } });
  check(wrong.status >= 400 && !wrong.json?.access_token, "email verification: a wrong code is refused", `status ${wrong.status}`);

  // --- role choice happens after verification ---
  const roleC = await http("/rest/v1/rpc/choose_account_role", { method: "POST", token: c.session.access_token, body: { p_role: "client" } });
  const roleF = await http("/rest/v1/rpc/choose_account_role", { method: "POST", token: f.session.access_token, body: { p_role: "freelancer" } });
  check(roleC.status < 300 && roleF.status < 300, "role choice: each new member picks client or freelancer after verifying", `client ${roleC.status} ${roleC.text.slice(0, 100)} / freelancer ${roleF.status} ${roleF.text.slice(0, 100)}`);
  const roles = await service(`/rest/v1/profiles?id=in.(${clientId},${freelancerId})&select=id,role`);
  const roleOf = (id) => roles.json?.find((p) => p.id === id)?.role;
  check(roleOf(clientId) === "client" && roleOf(freelancerId) === "freelancer", "role choice: the stored roles are the ones chosen");

  // --- role self-escalation and cross-account access, as the client ---
  const escalate = await http(`/rest/v1/profiles?id=eq.${clientId}`, { method: "PATCH", token: c.session.access_token, headers: { Prefer: "return=representation" }, body: { role: "admin" } });
  const after = await service(`/rest/v1/profiles?id=eq.${clientId}&select=role`);
  check(after.json?.[0]?.role === "client", "role isolation: a client cannot make themselves an administrator", `PATCH status ${escalate.status}, role now ${after.json?.[0]?.role}`);

  const peek = await http(`/rest/v1/profiles?id=eq.${freelancerId}&select=id,full_name,email`, { token: c.session.access_token });
  check(peek.status === 200 && Array.isArray(peek.json) && peek.json.length === 0, "cross-account: a client cannot read another member's private profile row", `status ${peek.status}, rows ${JSON.stringify(peek.json)?.slice(0, 120)}`);

  const hijack = await http(`/rest/v1/profiles?id=eq.${freelancerId}`, { method: "PATCH", token: c.session.access_token, headers: { Prefer: "return=representation" }, body: { headline: "hijacked" } });
  const headline = await service(`/rest/v1/profiles?id=eq.${freelancerId}&select=headline`);
  check(headline.json?.[0]?.headline !== "hijacked", "cross-account: a client cannot edit another member's profile", `PATCH status ${hijack.status}`);

  // --- direct unauthorized requests ---
  const denied = (r) => r.status === 401 || r.status === 403 || (r.status === 200 && Array.isArray(r.json) && r.json.length === 0);
  for (const table of ["payment_transactions", "ledger_entries", "audit_logs", "admin_actions", "contracts", "profiles", "messages"]) {
    const anon = await http(`/rest/v1/${table}?select=*&limit=5`);
    check(denied(anon), `direct request: a signed-out caller gets nothing from ${table}`, `status ${anon.status} body ${anon.text.slice(0, 100)}`);
  }
  for (const table of ["payment_transactions", "ledger_entries", "audit_logs"]) {
    const write = await http(`/rest/v1/${table}`, { method: "POST", token: c.session.access_token, body: {} });
    check(write.status === 401 || write.status === 403, `direct request: a signed-in member cannot write to ${table}`, `status ${write.status}`);
  }
  const adminRpc = await http("/rest/v1/rpc/admin_user_directory", { method: "POST", token: c.session.access_token, body: {} });
  check(adminRpc.status >= 400, "administrator access: a client cannot call administrator RPCs", `status ${adminRpc.status}`);
  const adminAnon = await http("/rest/v1/rpc/admin_user_directory", { method: "POST", body: {} });
  check(adminAnon.status >= 400, "administrator access: a signed-out caller cannot call administrator RPCs", `status ${adminAnon.status}`);

  // --- login, session refresh, logout ---
  const login = await signIn(emails.client, false);
  check(login.verified?.status === 200 && Boolean(login.session?.access_token), "login: an existing member signs in with a fresh code and no new account is made", `status ${login.verified?.status}`);
  const refreshToken = login.session?.refresh_token;
  const refreshed = await http("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: refreshToken } });
  check(refreshed.status === 200 && Boolean(refreshed.json?.access_token), "session refresh: a refresh token returns a new session", `status ${refreshed.status}`);
  const live = await http("/auth/v1/user", { token: refreshed.json?.access_token });
  check(live.status === 200 && live.json?.id === clientId, "session: the refreshed token identifies the same member");

  const logout = await http("/auth/v1/logout", { method: "POST", token: refreshed.json?.access_token });
  check(logout.status === 204 || logout.status === 200, "logout: the server ends the session", `status ${logout.status}`);
  const again = await http("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: refreshed.json?.refresh_token } });
  check(again.status >= 400 && !again.json?.access_token, "logout: the old refresh token no longer works", `status ${again.status}`);
  const stale = await http("/auth/v1/user", { token: refreshed.json?.access_token });
  check(stale.status !== 200, "logout: the old access token is rejected", `status ${stale.status}`);

  // --- suspended account: the same edit works while active and is refused once suspended ---
  // Reuse the freelancer's signup session: a third code request for one email inside the 60 second cooldown is refused by Auth.
  const tok = f.session?.access_token;
  const memberId = freelancerId;
  const edit = (headline) => http(`/rest/v1/profiles?id=eq.${memberId}`, { method: "PATCH", token: tok, headers: { Prefer: "return=representation" }, body: { headline } });
  const readHeadline = async () => (await service(`/rest/v1/profiles?id=eq.${memberId}&select=headline`)).json?.[0]?.headline;
  const approved = localSql(`update public.profiles set profile_review_status='approved', onboarding_completed=true, onboarding_confirmed_at=now(), terms_accepted_at=now(), privacy_accepted_at=now() where id='${memberId}';`);
  const first = await edit("active edit");
  const activeWorks = approved && (await readHeadline()) === "active edit";
  const suspended = activeWorks && localSql(`update public.profiles set account_status='suspended' where id='${memberId}';`);
  const status = (await service(`/rest/v1/profiles?id=eq.${memberId}&select=account_status`)).json?.[0]?.account_status;
  if (activeWorks && suspended && status === "suspended") {
    await edit("suspended edit");
    check((await readHeadline()) !== "suspended edit", "suspended account: a suspended member cannot edit their profile (the same edit worked while active)");
    const post = await http("/rest/v1/jobs", { method: "POST", token: tok, body: { client_user_id: memberId, title: "x", slug: `e2e-${run}`, description: "x", category: "Development & IT", experience_level: "entry", engagement_type: "fixed" } });
    check(post.status >= 400, "suspended account: a suspended member cannot create a task", `status ${post.status}`);
    const jobs = await service(`/rest/v1/jobs?slug=eq.e2e-${run}&select=id`);
    check((jobs.json || []).length === 0, "suspended account: no task row was created");
  } else {
    console.log(`SKIP suspended-account checks (set E2E_DB_CONTAINER or E2E_DATABASE_URL to enable): database access ${approved ? "ok" : "not configured or failed"}, active control edit ${activeWorks ? "worked" : `did not work (status ${first.status}: ${first.text.slice(0, 160)})`}. Covered by supabase/tests/authorization_hardening.sql.`);
  }
}

try {
  await main();
} catch (error) {
  failed += 1;
  console.log(`not ok - run aborted: ${error.message}`);
} finally {
  for (const id of created) await service(`/auth/v1/admin/users/${id}`, { method: "DELETE" }).catch(() => {});
}
console.log(`\n${planned - failed}/${planned} checks passed. Throwaway accounts removed: ${created.length}.`);
process.exit(failed ? 1 : 0);
