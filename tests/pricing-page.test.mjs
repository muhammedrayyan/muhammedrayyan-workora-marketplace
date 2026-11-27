import assert from "node:assert/strict";
import test from "node:test";

import { publicPageContent } from "../public/goworkora/pages/public-pages.js";
import {
  GOSPARK_PACKS,
  GOSPARK_PROPOSAL_COST,
  GOSPARK_WELCOME_GRANT,
  platformFeeMinor,
} from "../public/goworkora/pages/public-content.js";
import { matchRoute } from "../public/goworkora/routing/site-routes.js";

const pricingMatch = () => ({
  pathname: "/pricing",
  path: "/pricing",
  params: {},
  search: "",
});

test("pricing states the real marketplace charges for both sides", async () => {
  const page = await publicPageContent(pricingMatch());

  assert.equal(page.title, "Free to join. One fee when work is paid.");
  assert.equal((page.body.match(/<article class="pp-plan[ "]/g) || []).length, 2);
  assert.match(page.body, /<strong>\$0<\/strong>/);
  assert.match(page.body, /<strong>10%<\/strong><span>of each released milestone, US\$1 minimum/);
  assert.match(page.body, /never on top of it/);
  assert.match(page.body, /Managed engagements are quoted in writing/);
  assert.match(page.body, /AI delivery plans on fixed-price contracts, up to 20 drafts a day/);
  assert.match(page.body, /Does AI planning cost extra\?/);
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
  assert.equal((page.body.match(/<details/g) || []).length, 6);
  for (const [, destination] of page.body.matchAll(/data-route="([^"]+)"/g)) {
    assert.ok(matchRoute(destination), `Missing route for ${destination}`);
  }
});
