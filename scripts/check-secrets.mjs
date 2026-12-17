#!/usr/bin/env node
// Secret detection gate. Dependency-free so it runs anywhere Node runs.
//
//   node scripts/check-secrets.mjs            scan every tracked file
//   node scripts/check-secrets.mjs --history  also scan every commit's added lines (slow)
//   node scripts/check-secrets.mjs --staged   scan only staged changes (for a pre-commit hook)
//
// Exits 1 if anything that looks like a live credential is found. Matches are printed
// REDACTED. A known-safe value (a published local-demo key, a test fixture) is allowed
// only through .secret-scan-allow.json, with a written reason. See docs/development-safeguards.md.

import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const MAX_BYTES = 1_500_000;
const SKIP_PATH = /(^|\/)(node_modules|vendor|dist|\.next|github-pages-dist\/vendor)\//;
const SKIP_EXT = /\.(png|jpe?g|gif|webp|ico|mp4|webm|mov|woff2?|ttf|otf|pdf|zip|gz|lock|svg)$/i;

// name, regex. Every pattern is specific enough that a match is worth a human look.
const PATTERNS = [
  ["aws-access-key-id", /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["aws-secret-access-key", /aws_secret_access_key\s*[=:]\s*["']?[A-Za-z0-9/+=]{40}\b/i],
  ["stripe-live-secret", /\b(sk|rk)_live_[0-9a-zA-Z]{16,}\b/],
  ["stripe-test-secret", /\b(sk|rk)_test_[0-9a-zA-Z]{24,}\b/],
  ["stripe-webhook-secret", /\bwhsec_[0-9a-zA-Z]{20,}\b/],
  ["supabase-secret-key", /\bsb_secret_[A-Za-z0-9_-]{20,}\b/],
  ["anthropic-key", /\bsk-ant-[A-Za-z0-9_-]{20,}\b/],
  ["resend-key", /\bre_[A-Za-z0-9]{20,}\b/],
  ["github-token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["slack-token", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ["google-api-key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["age-secret-key", /\bAGE-SECRET-KEY-1[0-9A-Z]{50,}\b/],
  ["private-key-block", /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/],
  // A database URL with an inline password. Placeholders and localhost are fine.
  ["database-url-with-password", /\bpostgres(?:ql)?:\/\/[^:\s/@"'`]+:(?!\[|<|\$|%|\*|YOUR|password|postgres@|postgres\b)[^@\s"'`]{6,}@(?!(?:127\.0\.0\.1|localhost|host\.docker))[^\s"'`/]+/i],
];

/** A JWT whose payload says role=service_role is a server credential, whatever it looks like. */
function serviceRoleJwt(text) {
  const out = [];
  for (const m of text.matchAll(/\beyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}\b/g)) {
    try {
      const payload = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
      if (payload.role === "service_role") out.push(m[0]);
    } catch {
      /* not a JWT */
    }
  }
  return out;
}

const redact = (v) => (v.length <= 10 ? "***" : `${v.slice(0, 4)}…${v.slice(-2)} (${v.length} chars)`);
const allow = existsSync(".secret-scan-allow.json") ? JSON.parse(readFileSync(".secret-scan-allow.json", "utf8")).allow || [] : [];
const allowed = (file, name, value) =>
  allow.some((a) => (a.path === file || (a.pathPrefix && file.startsWith(a.pathPrefix))) && (!a.pattern || a.pattern === name) && (!a.valueStartsWith || value.startsWith(a.valueStartsWith)));

function scanText(file, text, where) {
  const hits = [];
  for (const [name, re] of PATTERNS) {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    for (const m of text.matchAll(g)) if (!allowed(file, name, m[0])) hits.push({ file, where, name, value: m[0] });
  }
  for (const v of serviceRoleJwt(text)) if (!allowed(file, "service-role-jwt", v)) hits.push({ file, where, name: "service-role-jwt", value: v });
  return hits;
}

const git = (args, opts = {}) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 29, ...opts });
const mode = process.argv.includes("--staged") ? "staged" : "tracked";
const hits = [];
let scanned = 0;

if (mode === "staged") {
  for (const file of git(["diff", "--cached", "--name-only", "--diff-filter=ACM"]).split("\n").filter(Boolean)) {
    if (SKIP_PATH.test(file) || SKIP_EXT.test(file)) continue;
    hits.push(...scanText(file, git(["show", `:${file}`]), "staged"));
    scanned++;
  }
} else {
  for (const file of git(["ls-files", "--cached", "--others", "--exclude-standard"]).split("\n").filter(Boolean)) {
    if (SKIP_PATH.test(file) || SKIP_EXT.test(file) || !existsSync(file)) continue;
    let buf;
    try {
      buf = readFileSync(file);
    } catch {
      continue;
    }
    if (buf.length > MAX_BYTES || buf.includes(0)) continue;
    hits.push(...scanText(file, buf.toString("utf8"), "working tree"));
    scanned++;
  }
}

if (process.argv.includes("--history")) {
  // Added lines of every commit, so a secret that was committed and later deleted is still found.
  const log = git(["log", "--all", "-p", "--no-color", "--diff-filter=AM", "--unified=0", "--format=commit %h", "--", ".", ":(exclude)*.lock", ":(exclude)**/vendor/**"]);
  let commit = "";
  let file = "";
  for (const line of log.split("\n")) {
    if (line.startsWith("commit ")) commit = line.slice(7);
    else if (line.startsWith("+++ b/")) file = line.slice(6);
    else if (line.startsWith("+") && !line.startsWith("+++") && !SKIP_PATH.test(file) && !SKIP_EXT.test(file)) hits.push(...scanText(file, line.slice(1), `commit ${commit}`));
  }
}

const seen = new Set();
const unique = hits.filter((h) => {
  const k = `${h.file}|${h.name}|${h.value}`;
  return seen.has(k) ? false : seen.add(k);
});

console.log(`Secret scan (${mode}${process.argv.includes("--history") ? " + history" : ""}): ${scanned} files checked, ${PATTERNS.length + 1} detectors.`);
if (!unique.length) {
  console.log("No secrets found.");
  process.exit(0);
}
for (const h of unique) console.log(`  FOUND ${h.name} in ${h.file} (${h.where}): ${redact(h.value)}`);
console.log(`\n${unique.length} possible secret(s). Remove and rotate anything real. A known-safe value needs an entry with a reason in .secret-scan-allow.json.`);
process.exit(1);
