import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { readShellSource } from "./shell-source.mjs";

const text = (path) => readFile(new URL(path, import.meta.url), "utf8");
const SOURCE = "../public/goworkora/shared/analytics.js";
const MIGRATION = "../supabase/migrations/20261109120000_first_party_analytics.sql";

async function loadAnalytics({ environment = "production", navigator = {}, search = "", referrer = "" } = {}) {
  const requests = [];
  const sandbox = {
    WORKORA_CONFIG: {
      environment,
      supabaseUrl: "https://example.supabase.co",
      supabasePublishableKey: "sb_publishable_test",
    },
    navigator,
    innerWidth: 1280,
    screen: { width: 1280 },
    location: { hostname: "www.goworkora.com", search },
    document: { referrer },
    URL,
    URLSearchParams,
    crypto: { randomUUID: () => "123e4567-e89b-12d3-a456-426614174000" },
    fetch: (url, init) => {
      requests.push({ url, init, body: JSON.parse(init.body) });
      return Promise.resolve({ ok: true });
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(await text(SOURCE), sandbox);
  return { analytics: sandbox.goworkoraAnalytics, requests };
}

test("page views send only the route pattern, device and first-visit attribution", async () => {
  const { analytics, requests } = await loadAnalytics({
    search: "?utm_source=linkedin&utm_medium=social&utm_campaign=launch&email=someone@example.com",
    referrer: "https://www.linkedin.com/feed/?trk=abc",
  });
  analytics.page("/app/contracts/:contractId", { signedIn: true });
  analytics.page("/pricing");

  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, "https://example.supabase.co/rest/v1/rpc/record_analytics_event");
  assert.equal(requests[0].init.credentials, "omit");
  assert.deepEqual(requests[0].body, {
    p_event_name: "page_view",
    p_route: "/app/contracts/:contractId",
    p_session_id: "123e4567-e89b-12d3-a456-426614174000",
    p_device: "desktop",
    p_signed_in: true,
    p_referrer_host: "www.linkedin.com",
    p_utm_source: "linkedin",
    p_utm_medium: "social",
    p_utm_campaign: "launch",
  });
  // Attribution is only sent with the first view; nothing from the query string leaks.
  assert.equal(requests[1].body.p_referrer_host, null);
  assert.equal(requests[1].body.p_utm_source, null);
  assert.doesNotMatch(JSON.stringify(requests), /someone@example\.com|trk=abc/);
});

test("concrete identifiers and query strings are never accepted as routes", async () => {
  const { analytics, requests } = await loadAnalytics();
  analytics.page("/app/contracts/123?tab=files");
  analytics.page("https://www.goworkora.com/pricing");
  analytics.page("/about");
  assert.deepEqual(requests.map((request) => request.body.p_route), ["/about"]);
});

test("Do Not Track, Global Privacy Control, automation and non-production are not tracked", async () => {
  for (const options of [
    { navigator: { doNotTrack: "1" } },
    { navigator: { globalPrivacyControl: true } },
    { navigator: { webdriver: true } },
    { environment: "development" },
  ]) {
    const { analytics, requests } = await loadAnalytics(options);
    analytics.page("/pricing");
    analytics.track("auth_completed");
    assert.equal(analytics.enabled, false);
    assert.equal(requests.length, 0);
  }
});

test("analytics script uses no cookies or browser storage", async () => {
  const source = await text(SOURCE);
  assert.doesNotMatch(source, /document\.cookie|localStorage|sessionStorage|indexedDB/);
});

test("analytics table stores no personal identifiers and is readable only by administrators", async () => {
  const sql = await text(MIGRATION);
  const table = sql.match(/create table if not exists public\.analytics_events \(([\s\S]*?)\n\);/)?.[1] || "";
  assert.ok(table, "analytics_events table definition is present");
  assert.doesNotMatch(table, /\b(ip|ip_address|user_id|email|user_agent|url)\b/i);
  assert.match(sql, /alter table public\.analytics_events enable row level security/);
  assert.match(sql, /revoke all on public\.analytics_events from public, anon, authenticated/);
  assert.doesNotMatch(sql, /create policy[^;]*analytics_events/i);
  assert.match(sql, /if not public\.is_admin\(\) then/);
  assert.match(sql, /revoke all on function public\.admin_analytics_summary\(integer\) from public, anon/);
});

test("the site loads analytics and records every canonical route render", async () => {
  for (const root of ["../public/goworkora/", "../github-pages-dist/"]) {
    const html = await readShellSource(root);
    assert.match(html, /<script src="\.\/shared\/analytics\.js\?v=[^"]+"><\/script>/);
    assert.match(html, /goworkoraAnalytics\?\.page\(match\.path,/);
    assert.match(html, /goworkoraAnalytics\?\.track\('auth_code_requested'\)/);
  }
});
