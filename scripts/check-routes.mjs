#!/usr/bin/env node
// Broken-route detector. Dependency-free.
//
//   node scripts/check-routes.mjs
//
// 1. The route table is well-formed: unique paths, every protected route names real roles.
// 2. Every internal destination written in the source resolves to a route, or to a redirect that does:
//    data-route="/x", routeLink("/x"), navigateCanonical('/x'), href="/x" in templates, publicRedirectFor targets,
//    the sitemap and the navigation tables. Destinations with ${...} are checked up to the dynamic part.
// A link to a page that does not exist is a bug a visitor finds first; this finds it in CI.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROUTES, AUTHENTICATED_ROUTES, matchRoute, normalizePath, publicRedirectFor } from "../public/goworkora/routing/site-routes.js";

const ROOT = "public/goworkora";
const ROLES = new Set(["client", "freelancer", "admin"]);
const problems = [];
const ALLOW = new Set(existsSync("scripts/check-routes.allow.json") ? JSON.parse(readFileSync("scripts/check-routes.allow.json", "utf8")).allow.map((a) => a.path) : []);

// 1. route table
const seen = new Set();
for (const r of ROUTES) {
  if (seen.has(r.path)) problems.push(`duplicate route ${r.path}`);
  seen.add(r.path);
}
for (const r of AUTHENTICATED_ROUTES) {
  if (!r.roles?.length) problems.push(`protected route ${r.path} names no role`);
  for (const role of r.roles || []) if (!ROLES.has(role)) problems.push(`protected route ${r.path} has unknown role "${role}"`);
}

// 2. destinations in source
const IGNORE_PREFIX = ["/assets/", "/vendor/", "/styles/", "/shared/", "/pages/", "/features/", "/boot/", "/.well-known/", "/api/", "/auth/v1", "/functions/"];
const IGNORE_EXACT = new Set(["/", "/config.js", "/robots.txt", "/sitemap.xml", "/manifest.webmanifest", "/service-worker.js", "/404.html", "/favicon.ico"]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === "vendor" || name === "assets" || name === "node_modules") continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(js|html)$/.test(name)) out.push(p);
  }
  return out;
}

const RE = [
  /data-route=["'`](\/[^"'`\s>]*)/g,
  /routeLink\(\s*["'`](\/[^"'`]*)/g,
  /navigateCanonical\(\s*["'`](\/[^"'`]*)/g,
  /\bhref=["'`](\/[^"'`\s>#]*)/g,
  /\b(?:path|to|destination|returnTo)\s*:\s*["'](\/(?:app|find|how|jobs|categories|help|blog|about|contact|login|signup|trust|terms|privacy|cookies|fees|refunds|managed|merch)[^"']*)["']/g,
];

function resolves(rawPath) {
  if (ALLOW.has(rawPath)) return true;
  const cut = rawPath.split("${")[0]; // dynamic tail: check the static head only
  const dynamic = cut !== rawPath;
  const path = normalizePath(cut.replace(/[?#].*$/, "")) || "/";
  if (IGNORE_EXACT.has(path)) return true;
  if (IGNORE_PREFIX.some((p) => path.startsWith(p))) return true;
  if (/\.[a-z0-9]{2,5}$/i.test(path)) return true; // a file
  if (matchRoute(path)) return true;
  const redirect = publicRedirectFor(path);
  if (redirect && matchRoute(redirect)) return true;
  if (dynamic) {
    // /app/jobs/${id} -> accept if some route lives under the static head
    const head = path.endsWith("/") ? path : `${path}/`;
    return ROUTES.some((r) => r.path.startsWith(head)) || ROUTES.some((r) => r.path === path);
  }
  return false;
}

const unresolved = new Map();
for (const file of walk(ROOT)) {
  const text = readFileSync(file, "utf8");
  for (const re of RE) {
    for (const m of text.matchAll(re)) {
      const dest = m[1];
      if (!resolves(dest)) {
        const key = `${dest}`;
        if (!unresolved.has(key)) unresolved.set(key, new Set());
        unresolved.get(key).add(file.replace(`${ROOT}/`, ""));
      }
    }
  }
}

// 3. sitemap URLs and redirect targets
if (existsSync(`${ROOT}/sitemap.xml`)) {
  for (const m of readFileSync(`${ROOT}/sitemap.xml`, "utf8").matchAll(/<loc>https?:\/\/[^/]+(\/[^<]*)<\/loc>/g)) {
    if (!resolves(m[1])) unresolved.set(`sitemap ${m[1]}`, new Set(["sitemap.xml"]));
  }
}
for (const r of ROUTES) {
  const target = publicRedirectFor(r.path);
  if (target && !matchRoute(target)) problems.push(`redirect from ${r.path} points to ${target}, which is not a route`);
}

for (const [dest, files] of unresolved) problems.push(`${dest} is linked from ${[...files].slice(0, 3).join(", ")}${files.size > 3 ? ` and ${files.size - 3} more` : ""} but matches no route`);

console.log(`Route check: ${ROUTES.length} routes (${AUTHENTICATED_ROUTES.length} protected), ${walk(ROOT).length} source files scanned.`);
if (!problems.length) {
  console.log("No broken routes.");
  process.exit(0);
}
for (const p of problems) console.log(`  BROKEN ${p}`);
process.exit(1);
