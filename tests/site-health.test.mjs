import assert from "node:assert/strict";
import test from "node:test";

import {
  APP_SHELL_MARKER,
  evaluate,
  formatReport,
  parseBrowserConfig,
  runSiteHealth,
} from "../scripts/site-health.mjs";

const SITE = "https://www.goworkora.com";
const SUPABASE = "https://zjkoravrmiieclneepiy.supabase.co";
const KEY = "sb_publishable_test-key-not-real-0000";
const NOW = new Date("2026-11-25T00:00:00Z");

const shell = `<!doctype html><base ${APP_SHELL_MARKER} href="/"><meta http-equiv="Content-Security-Policy" content="default-src 'self'">`;
const configJs = (overrides = {}) =>
  `globalThis.WORKORA_CONFIG = Object.freeze(${JSON.stringify({
    environment: "production",
    buildId: "abc123",
    basePath: "/",
    publicSiteUrl: SITE,
    supabaseUrl: SUPABASE,
    supabasePublishableKey: KEY,
    ...overrides,
  })});\n`;

function healthyRoutes() {
  return {
    [`GET ${SITE}/`]: () => new Response(shell, { status: 200 }),
    [`GET https://goworkora.com/`]: () =>
      new Response(null, { status: 301, headers: { location: `${SITE}/` } }),
    [`GET ${SITE}/login`]: () => new Response(shell, { status: 200 }),
    [`GET ${SITE}/find-talent`]: () => new Response(shell, { status: 200 }),
    [`GET ${SITE}/config.js`]: () => new Response(configJs(), { status: 200 }),
    [`GET ${SUPABASE}/auth/v1/health`]: (init) =>
      new Response("{}", { status: init.headers.apikey === KEY ? 200 : 401 }),
    [`GET ${SUPABASE}/rest/v1/skills?select=id&is_active=eq.true&limit=1`]: (init) =>
      new Response(init.headers.apikey === KEY ? '[{"id":"1"}]' : "{}", {
        status: init.headers.apikey === KEY ? 200 : 401,
      }),
    [`OPTIONS ${SUPABASE}/functions/v1/public-page-actions`]: (init) =>
      new Response("ok", { status: 200, headers: { "access-control-allow-origin": init.headers.Origin } }),
  };
}

function fakeFetch(routes, calls = []) {
  return async (url, init = {}) => {
    const method = init.method || "GET";
    calls.push(`${method} ${url}`);
    const handler = routes[`${method} ${url}`];
    if (!handler) throw new TypeError(`fetch failed: no fake route for ${method} ${url}`);
    return handler(init);
  };
}

const validCertificate = async () => ({ validTo: new Date("2027-02-01T00:00:00Z") });

function run(routes, extra = {}) {
  const calls = [];
  return runSiteHealth({
    fetch: fakeFetch(routes, calls),
    getCertificate: validCertificate,
    now: () => NOW,
    retryDelayMs: 0,
    ...extra,
  }).then((report) => ({ report, calls }));
}

test("every check passes against a healthy fake site", async () => {
  const { report, calls } = await run(healthyRoutes());
  assert.equal(report.ok, true, formatReport(report));
  assert.deepEqual(report.failed, []);
  assert.equal(report.results.length, 9);
  assert.ok(report.results.every((result) => result.attempts === 1));
  // Read-only: only GET and OPTIONS requests are ever made.
  assert.ok(calls.every((call) => /^(GET|OPTIONS) /.test(call)), calls.join("\n"));
  assert.equal(report.checkedAt, NOW.toISOString());
});

test("an outage fails the right checks and the report names them", async () => {
  const routes = healthyRoutes();
  routes[`GET ${SITE}/`] = () => new Response("Site not found", { status: 404 });
  routes[`GET ${SUPABASE}/auth/v1/health`] = () => new Response("down", { status: 503 });
  const { report } = await run(routes);
  assert.equal(report.ok, false);
  assert.deepEqual(report.failed.sort(), ["homepage", "supabase-auth"]);
  const homepage = report.results.find((result) => result.name === "homepage");
  assert.match(homepage.detail, /HTTP 404/);
  assert.equal(homepage.attempts, 2);
  assert.match(formatReport(report), /FAIL {2}homepage/);
});

test("a transient failure recovers on the single retry", async () => {
  const routes = healthyRoutes();
  let attempts = 0;
  routes[`GET ${SITE}/login`] = () => {
    attempts += 1;
    if (attempts === 1) throw new TypeError("fetch failed: ECONNRESET");
    return new Response(shell, { status: 200 });
  };
  const { report } = await run(routes);
  assert.equal(report.ok, true, formatReport(report));
  assert.equal(report.results.find((result) => result.name === "page-login").attempts, 2);
});

test("GitHub's own 404 page without the app shell fails the SPA route checks", async () => {
  const routes = healthyRoutes();
  routes[`GET ${SITE}/find-talent`] = () => new Response("<html>404</html>", { status: 200 });
  const { report } = await run(routes);
  assert.deepEqual(report.failed, ["page-find-talent"]);
});

test("missing CSP, wrong redirect, and expiring certificates are reported", async () => {
  const routes = healthyRoutes();
  routes[`GET ${SITE}/`] = () => new Response(`<base ${APP_SHELL_MARKER}>`, { status: 200 });
  routes["GET https://goworkora.com/"] = () =>
    new Response(null, { status: 302, headers: { location: "https://example.com/" } });
  const { report } = await run(routes, {
    getCertificate: async () => ({ validTo: new Date("2026-12-01T00:00:00Z") }),
  });
  assert.deepEqual(report.failed.sort(), ["apex-redirect", "homepage", "tls-certificate"]);
  assert.match(report.results.find((result) => result.name === "tls-certificate").detail, /6 days left/);
});

test("a CSP response header satisfies the homepage check", async () => {
  const routes = healthyRoutes();
  routes[`GET ${SITE}/`] = () =>
    new Response(`<base ${APP_SHELL_MARKER}>`, {
      status: 200,
      headers: { "content-security-policy": "default-src 'self'" },
    });
  const { report } = await run(routes);
  assert.equal(report.ok, true, formatReport(report));
});

test("a non-production config.js fails, and its key still lets Supabase checks run", async () => {
  const routes = healthyRoutes();
  routes[`GET ${SITE}/config.js`] = () =>
    new Response(configJs({ environment: "development" }), { status: 200 });
  const { report } = await run(routes);
  assert.deepEqual(report.failed, ["runtime-config"]);
});

test("without any publishable key the Supabase key checks fail clearly", async () => {
  const routes = healthyRoutes();
  routes[`GET ${SITE}/config.js`] = () => new Response("not config", { status: 200 });
  const { report } = await run(routes);
  assert.deepEqual(report.failed.sort(), ["runtime-config", "supabase-auth", "supabase-rest"]);
  assert.match(
    report.results.find((result) => result.name === "supabase-auth").detail,
    /No Supabase publishable key/,
  );
});

test("an explicit publishable key is used when config.js is unavailable", async () => {
  const routes = healthyRoutes();
  routes[`GET ${SITE}/config.js`] = () => new Response("gone", { status: 404 });
  const { report } = await run(routes, { publishableKey: KEY });
  assert.deepEqual(report.failed, ["runtime-config"]);
});

test("timeouts are reported as failures, not crashes", async () => {
  const routes = healthyRoutes();
  routes[`OPTIONS ${SUPABASE}/functions/v1/public-page-actions`] = (init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason));
    });
  // AbortSignal.timeout uses an unreferenced timer; on Node 22 the test runner
  // can exit while it is the only thing pending, so hold the event loop open.
  const keepAlive = setInterval(() => {}, 1000);
  try {
    const { report } = await run(routes, { timeoutMs: 20 });
    assert.deepEqual(report.failed, ["edge-functions"]);
    assert.match(report.results.find((result) => result.name === "edge-functions").detail, /timed out after 20 ms/);
  } finally {
    clearInterval(keepAlive);
  }
});

test("edge function preflight must allow the site origin", async () => {
  const routes = healthyRoutes();
  routes[`OPTIONS ${SUPABASE}/functions/v1/public-page-actions`] = () => new Response("ok", { status: 200 });
  const { report } = await run(routes);
  assert.deepEqual(report.failed, ["edge-functions"]);
});

test("evaluate and parseBrowserConfig are pure helpers", () => {
  assert.deepEqual(evaluate([{ name: "a", ok: true }, { name: "b", ok: false }], "t"), {
    ok: false,
    checkedAt: "t",
    failed: ["b"],
    results: [{ name: "a", ok: true }, { name: "b", ok: false }],
  });
  assert.equal(parseBrowserConfig(configJs()).environment, "production");
  assert.equal(parseBrowserConfig("console.log(1)"), null);
});
