#!/usr/bin/env node
// Read-only health probe for www.goworkora.com and its Supabase backend.
//
// Every check uses GET or OPTIONS only, so running it never changes data. It
// never alerts anyone either: the site-health workflow reads the JSON report
// and decides whether to open, update, or close the `site-down` issue.
//
//   node scripts/site-health.mjs              human-readable report
//   node scripts/site-health.mjs --json       JSON report on stdout
//   node scripts/site-health.mjs --report f   also write the JSON report to f
//
// Exit code: 0 when every check passes, 1 when any check fails, 2 on bad usage.

import { writeFile } from "node:fs/promises";
import { connect } from "node:tls";
import { pathToFileURL } from "node:url";

export const DEFAULTS = Object.freeze({
  siteUrl: "https://www.goworkora.com",
  apexUrl: "https://goworkora.com",
  supabaseUrl: "https://zjkoravrmiieclneepiy.supabase.co",
  edgeFunction: "public-page-actions",
  timeoutMs: 10_000,
  retryDelayMs: 3_000,
  minCertificateDays: 14,
});

// Present in index.html and every generated route page (see
// scripts/generate-goworkora-config.mjs), and absent from GitHub's own 404 page.
export const APP_SHELL_MARKER = 'id="goworkora-base"';
const CSP_META = /<meta\s+http-equiv=["']Content-Security-Policy["']\s+content=["'][^"']*default-src/i;
const CONFIG_PATTERN = /WORKORA_CONFIG\s*=\s*Object\.freeze\((\{[\s\S]*?\})\)\s*;?/;

class CheckError extends Error {}

function expect(condition, message) {
  if (!condition) throw new CheckError(message);
}

function trimSlash(value) {
  return String(value).replace(/\/+$/, "");
}

async function request(fetchImpl, url, init, timeoutMs) {
  try {
    return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const reason = error?.name === "TimeoutError" ? `timed out after ${timeoutMs} ms` : error?.message || String(error);
    throw new CheckError(`${init?.method || "GET"} ${url} failed: ${reason}`);
  }
}

async function getPage(context, url) {
  const response = await request(context.fetch, url, { method: "GET", redirect: "follow" }, context.timeoutMs);
  const body = await response.text();
  expect(response.status === 200, `GET ${url} returned HTTP ${response.status}, expected 200.`);
  return { response, body };
}

export function parseBrowserConfig(source) {
  const match = CONFIG_PATTERN.exec(source || "");
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

/** Fetches the peer certificate expiry for host:443. Swapped out in tests. */
export function fetchCertificate(host, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port: 443, servername: host, timeout: timeoutMs }, () => {
      const certificate = socket.getPeerCertificate();
      const authorized = socket.authorized;
      const authorizationError = socket.authorizationError;
      socket.end();
      if (!authorized) {
        reject(new CheckError(`TLS certificate for ${host} is not trusted: ${authorizationError}`));
        return;
      }
      resolve({ validTo: new Date(certificate.valid_to) });
    });
    socket.on("timeout", () => {
      socket.destroy();
      reject(new CheckError(`TLS handshake with ${host} timed out after ${timeoutMs} ms`));
    });
    socket.on("error", (error) => reject(new CheckError(`TLS connection to ${host} failed: ${error.message}`)));
  });
}

export function buildChecks(options) {
  const site = trimSlash(options.siteUrl);
  const apex = trimSlash(options.apexUrl);
  const expectedSupabase = trimSlash(options.supabaseUrl);
  const siteHost = new URL(site).hostname;

  // The publishable key comes from the environment when set, otherwise from the
  // live config.js. Checks marked needsKey start after runtime-config settles.
  const state = { publishableKey: options.publishableKey || "" };

  function supabaseKey() {
    expect(state.publishableKey, "No Supabase publishable key: set GOWORKORA_SUPABASE_PUBLISHABLE_KEY or fix config.js.");
    return state.publishableKey;
  }

  return [
    {
      name: "homepage",
      description: `${site}/ returns 200 with the app shell and a Content-Security-Policy`,
      async run(context) {
        const { response, body } = await getPage(context, `${site}/`);
        expect(body.includes(APP_SHELL_MARKER), `Homepage is missing the app shell marker ${APP_SHELL_MARKER}.`);
        const header = response.headers.get("content-security-policy");
        expect(header || CSP_META.test(body), "Homepage serves no Content-Security-Policy header or meta tag.");
        return header ? "CSP via header" : "CSP via meta tag";
      },
    },
    {
      name: "apex-redirect",
      description: `${apex} redirects to ${site}`,
      async run(context) {
        const response = await request(context.fetch, `${apex}/`, { method: "GET", redirect: "manual" }, context.timeoutMs);
        await response.body?.cancel?.();
        expect(response.status >= 300 && response.status < 400, `${apex}/ returned HTTP ${response.status}, expected a redirect.`);
        const location = response.headers.get("location") || "";
        let target;
        try {
          target = new URL(location, `${apex}/`);
        } catch {
          target = null;
        }
        expect(
          target && target.protocol === "https:" && target.hostname === siteHost,
          `${apex}/ redirects to "${location}", expected https://${siteHost}.`,
        );
        return `HTTP ${response.status} -> ${target.origin}`;
      },
    },
    {
      name: "tls-certificate",
      description: `TLS certificate for ${siteHost} is valid for more than ${options.minCertificateDays} days`,
      async run(context) {
        const { validTo } = await context.getCertificate(siteHost, context.timeoutMs);
        expect(validTo instanceof Date && !Number.isNaN(validTo.getTime()), "Could not read the certificate expiry date.");
        const daysLeft = Math.floor((validTo.getTime() - context.now().getTime()) / 86_400_000);
        expect(
          daysLeft > options.minCertificateDays,
          `TLS certificate expires ${validTo.toISOString()} (${daysLeft} days left, need more than ${options.minCertificateDays}).`,
        );
        return `${daysLeft} days left (expires ${validTo.toISOString().slice(0, 10)})`;
      },
    },
    ...["/login", "/find-talent"].map((path) => ({
      name: `page${path.replace(/\//g, "-")}`,
      description: `${site}${path} returns 200 with the app shell`,
      async run(context) {
        const { body } = await getPage(context, `${site}${path}`);
        expect(body.includes(APP_SHELL_MARKER), `${path} is missing the app shell marker ${APP_SHELL_MARKER}.`);
        return "HTTP 200";
      },
    })),
    {
      name: "runtime-config",
      description: `${site}/config.js targets production and ${expectedSupabase}`,
      async run(context) {
        const { body } = await getPage(context, `${site}/config.js`);
        const config = parseBrowserConfig(body);
        expect(config, "config.js does not define WORKORA_CONFIG.");
        if (!state.publishableKey && typeof config.supabasePublishableKey === "string") {
          state.publishableKey = config.supabasePublishableKey;
        }
        expect(config.environment === "production", `config.js environment is "${config.environment}", expected "production".`);
        expect(
          trimSlash(config.supabaseUrl || "") === expectedSupabase,
          `config.js points at ${config.supabaseUrl}, expected ${expectedSupabase}.`,
        );
        return `build ${config.buildId || "unknown"}`;
      },
    },
    {
      name: "supabase-auth",
      description: "Supabase Auth /auth/v1/health returns 200",
      needsKey: true,
      async run(context) {
        const key = supabaseKey();
        const url = `${expectedSupabase}/auth/v1/health`;
        const response = await request(context.fetch, url, { method: "GET", headers: { apikey: key } }, context.timeoutMs);
        await response.text();
        expect(response.status === 200, `GET ${url} returned HTTP ${response.status}, expected 200.`);
        return "HTTP 200";
      },
    },
    {
      name: "supabase-rest",
      description: "Supabase REST serves the public skills list to anonymous visitors",
      needsKey: true,
      async run(context) {
        const key = supabaseKey();
        // The same anonymous read the logged-out homepage makes (skills_select_active RLS policy).
        const url = `${expectedSupabase}/rest/v1/skills?select=id&is_active=eq.true&limit=1`;
        const response = await request(
          context.fetch,
          url,
          { method: "GET", headers: { apikey: key, Accept: "application/json" } },
          context.timeoutMs,
        );
        const body = await response.text();
        expect(response.status === 200, `GET /rest/v1/skills returned HTTP ${response.status}, expected 200.`);
        let rows;
        try {
          rows = JSON.parse(body);
        } catch {
          rows = null;
        }
        expect(Array.isArray(rows), "GET /rest/v1/skills did not return a JSON array.");
        return `HTTP 200, ${rows.length} row(s)`;
      },
    },
    {
      name: "edge-functions",
      description: `CORS preflight to the ${options.edgeFunction} edge function succeeds`,
      async run(context) {
        const url = `${expectedSupabase}/functions/v1/${options.edgeFunction}`;
        // OPTIONS is answered by the shared preflight helper before any handler logic runs.
        const response = await request(
          context.fetch,
          url,
          {
            method: "OPTIONS",
            headers: {
              Origin: site,
              "Access-Control-Request-Method": "POST",
              "Access-Control-Request-Headers": "authorization, apikey, content-type",
            },
          },
          context.timeoutMs,
        );
        await response.text();
        expect(response.status >= 200 && response.status < 300, `OPTIONS ${url} returned HTTP ${response.status}, expected 2xx.`);
        const allowOrigin = response.headers.get("access-control-allow-origin");
        expect(
          allowOrigin === site || allowOrigin === "*",
          `OPTIONS ${url} allowed origin "${allowOrigin}", expected ${site}.`,
        );
        return `HTTP ${response.status}`;
      },
    },
  ];
}

async function runOne(check, context) {
  const started = Date.now();
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const detail = await check.run(context);
      return { name: check.name, description: check.description, ok: true, detail: detail || "ok", attempts: attempt, durationMs: Date.now() - started };
    } catch (error) {
      lastError = error;
      if (attempt === 1 && context.retryDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, context.retryDelayMs));
    }
  }
  return {
    name: check.name,
    description: check.description,
    ok: false,
    detail: lastError instanceof CheckError ? lastError.message : `Unexpected error: ${lastError?.message || lastError}`,
    attempts: 2,
    durationMs: Date.now() - started,
  };
}

/** Runs every check concurrently (one retry each) and returns the report. */
export async function runSiteHealth(overrides = {}) {
  const options = { ...DEFAULTS, ...Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined)) };
  const context = {
    fetch: options.fetch || globalThis.fetch,
    getCertificate: options.getCertificate || fetchCertificate,
    now: options.now || (() => new Date()),
    timeoutMs: options.timeoutMs,
    retryDelayMs: options.retryDelayMs,
  };
  const checkedAt = context.now().toISOString();
  const checks = buildChecks(options);
  const configDone = runOne(checks.find((check) => check.name === "runtime-config"), context);
  const results = await Promise.all(
    checks.map((check) => {
      if (check.name === "runtime-config") return configDone;
      if (check.needsKey) return configDone.then(() => runOne(check, context));
      return runOne(check, context);
    }),
  );
  return evaluate(results, checkedAt);
}

export function evaluate(results, checkedAt = new Date().toISOString()) {
  const failed = results.filter((result) => !result.ok).map((result) => result.name);
  return { ok: failed.length === 0, checkedAt, failed, results };
}

export function formatReport(report) {
  const lines = [`GoWorkora site health at ${report.checkedAt}: ${report.ok ? "ALL CHECKS PASSED" : `${report.failed.length} CHECK(S) FAILED`}`];
  for (const result of report.results) {
    const retried = result.attempts > 1 ? `, ${result.attempts} attempts` : "";
    lines.push(`  ${result.ok ? "PASS" : "FAIL"}  ${result.name.padEnd(17)} ${result.detail} (${result.durationMs} ms${retried})`);
  }
  return lines.join("\n");
}

function parseArguments(argv) {
  const args = { json: false, report: null };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--json") args.json = true;
    else if (value === "--report") {
      args.report = argv[index + 1];
      index += 1;
      if (!args.report || args.report.startsWith("--")) throw new Error("--report requires a file path.");
    } else if (value === "--help" || value === "-h") args.help = true;
    else throw new Error(`Unknown argument: ${value}`);
  }
  return args;
}

async function main() {
  let args;
  try {
    args = parseArguments(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }
  if (args.help) {
    console.log("Usage: node scripts/site-health.mjs [--json] [--report <file>]");
    return;
  }
  const report = await runSiteHealth({
    siteUrl: process.env.GOWORKORA_SITE_URL?.trim() || undefined,
    supabaseUrl: process.env.GOWORKORA_SUPABASE_URL?.trim() || undefined,
    publishableKey: process.env.GOWORKORA_SUPABASE_PUBLISHABLE_KEY?.trim() || undefined,
  });
  if (args.report) await writeFile(args.report, `${JSON.stringify(report, null, 2)}\n`);
  console.log(args.json ? JSON.stringify(report, null, 2) : formatReport(report));
  process.exitCode = report.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
