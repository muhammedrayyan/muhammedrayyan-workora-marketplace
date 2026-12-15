import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const ROOT = new URL("../supabase/functions/", import.meta.url).pathname;
function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
  });
}

test("every Edge Function dependency is pinned to an exact, tested version", () => {
  // An unpinned npm: import resolves to the newest release at deploy time. That
  // shipped a Stripe SDK on a newer API than the one tested, and every
  // Checkout Session failed in production.
  const loose = [];
  for (const path of files(ROOT)) {
    for (const [, specifier] of readFileSync(path, "utf8").matchAll(/from\s+"((?:npm|jsr):[^"]+)"/g)) {
      if (!/@\d+\.\d+\.\d+(?:\/[^"]*)?$/.test(specifier.replace(/^(npm|jsr):@?[^@]+/, ""))) loose.push(`${path.replace(ROOT, "")}: ${specifier}`);
    }
  }
  assert.deepEqual(loose, []);
});

test("Stripe and Supabase use one version across all functions", () => {
  const versions = new Set();
  for (const path of files(ROOT)) {
    for (const [, specifier] of readFileSync(path, "utf8").matchAll(/from\s+"(npm:(?:stripe|@supabase\/supabase-js)@[^"]+)"/g)) versions.add(specifier);
  }
  assert.deepEqual([...versions].sort(), ["npm:@supabase/supabase-js@2.57.4", "npm:stripe@18.5.0"]);
});

test("Stripe writes are keyed on their parameters, so a fixed request is not stuck behind an old failure", () => {
  for (const name of ["stripe-fund-milestone", "stripe-buy-gosparks", "stripe-refund-milestone", "stripe-release-milestone"]) {
    // Releases (manual and automatic) share _shared/milestone-release.ts.
    const source = readFileSync(name === "stripe-release-milestone" ? join(ROOT, "_shared", "milestone-release.ts") : join(ROOT, name, "index.ts"), "utf8");
    assert.match(source, /idempotencyKey: await stripeIdempotencyKey\(`[a-z_]+_\$\{[a-z.]+\.id\}`, stripeParams\)/, name);
  }
  const shared = readFileSync(join(ROOT, "_shared", "workora.ts"), "utf8");
  assert.match(shared, /crypto\.subtle\.digest\("SHA-256", new TextEncoder\(\)\.encode\(JSON\.stringify\(params\)\)\)/);
});
