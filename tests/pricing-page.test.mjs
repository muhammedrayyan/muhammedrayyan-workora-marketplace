import assert from "node:assert/strict";
import test from "node:test";

import { publicPageContent } from "../public/goworkora/pages/public-pages.js";
import {
  GOSPARK_PACKS,
  GOSPARK_PROPOSAL_COST,
  GOSPARK_WELCOME_GRANT,
  platformFeeMinor,
} from "../public/goworkora/pages/public-content.js";
import { matchRoute, publicRedirectFor } from "../public/goworkora/routing/site-routes.js";
import { AI_FEATURES, escapeHtml as escape } from "../public/goworkora/shared/plans.js";

const pricingMatch = () => ({
  pathname: "/pricing",
  path: "/pricing",
  params: {},
  search: "",
});

test("pricing states the real marketplace charges for both sides", async () => {
  const page = await publicPageContent(pricingMatch());

  assert.equal(page.title, "Hire for free. Add AI when it saves you time.");
  // Free, Pro and Team for clients, plus the freelancer plan.
  assert.equal((page.body.match(/<article class="pp-plan[ "]/g) || []).length, 4);
  assert.match(page.body, /<strong>\$0<\/strong><span>forever, with no card needed/);
  assert.match(page.body, /<strong>\$29<\/strong><span>a month, or \$290 a year \(2 months free\)/);
  assert.match(page.body, /<strong>\$79<\/strong><span>a month, or \$790 a year \(2 months free\)/);
  assert.match(page.body, /<strong>10%<\/strong><span>of each released milestone, US\$1 minimum/);
  assert.match(page.body, /never on top of it/);
  assert.match(page.body, /Managed engagements are quoted in writing/);
  assert.match(page.body, /14 days of Pro/);
  assert.match(page.body, /What happens when my Pro trial ends\?/);
  assert.doesNotMatch(page.body, /no charge for AI planning|There is no AI subscription/);
});

test("pricing explains every AI feature and what Free does instead", async () => {
  const page = await publicPageContent(pricingMatch());
  for (const feature of AI_FEATURES) {
    assert.ok(page.body.includes(`<h3>${feature.name}</h3>`), feature.name);
    assert.ok(page.body.includes(escape(feature.free)), feature.free);
  }
  assert.match(page.body, /Everything done by hand, end to end/);
  assert.match(page.body, /for up to 5 people/);
  assert.match(page.body, /About 1,000 Ask Ora messages a month/);
});

test("/pricing renders instead of redirecting to How it works", () => {
  assert.equal(publicRedirectFor("/pricing"), "");
  assert.equal(matchRoute("/pricing")?.access, "public");
});

test("GoSpark packs match the configured catalogue", async () => {
  const page = await publicPageContent(pricingMatch());

  assert.deepEqual(GOSPARK_PACKS.map((pack) => [pack.code, pack.credits, pack.amountMinor]), [
    ["spark-20", 20, 400],
    ["spark-50", 50, 800],
    ["spark-100", 100, 1300],
  ]);
  assert.equal(GOSPARK_WELCOME_GRANT, 20);
  assert.equal(GOSPARK_PROPOSAL_COST, 4);
  for (const price of ["$4", "$8", "$13"]) assert.match(page.body, new RegExp(`<b>\\${price}</b>`));
  assert.match(page.body, /no cash value and cannot be withdrawn or transferred/);
});

test("the fee mirrors the release function: 10% with a US$1 floor, never above the amount", () => {
  assert.equal(platformFeeMinor(100000), 10000);
  assert.equal(platformFeeMinor(12345), 1234);
  assert.equal(platformFeeMinor(500), 100);
  assert.equal(platformFeeMinor(50), 50);
  assert.equal(platformFeeMinor(0), 0);
});

test("pricing makes no social-proof or popularity claims and never queries data", async () => {
  const page = await publicPageContent(pricingMatch(), {
    supabase: {
      from(table) {
        throw new Error(`Pricing must not query ${table}`);
      },
    },
  });

  assert.doesNotMatch(page.body, /Most popular|trusted by|customers love|★|rated \d/i);
  assert.doesNotMatch(page.body, /platform_settings|stripe_test_mode|minimum_milestone/i);
  assert.equal((page.body.match(/<details/g) || []).length, 8);
  for (const [, destination] of page.body.matchAll(/data-route="([^"]+)"/g)) {
    assert.ok(matchRoute(destination), `Missing route for ${destination}`);
  }
});
