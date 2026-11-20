import assert from "node:assert/strict";
import test from "node:test";

import { publicPageContent } from "../public/goworkora/pages/public-pages.js";
import { matchRoute, publicRedirectFor } from "../public/goworkora/routing/site-routes.js";

const howItWorksMatch = (search = "") => ({
  pathname: "/how-it-works",
  path: "/how-it-works",
  params: {},
  search,
});

test("how it works is the single marketplace explainer for both audiences", async () => {
  const page = await publicPageContent(howItWorksMatch());

  assert.equal(page.title, "Agree the work. Fund it safely. Release it when it’s right.");
  assert.equal((page.body.match(/role="tab"/g) || []).length, 2);
  assert.equal((page.body.match(/role="tabpanel"/g) || []).length, 2);
  assert.match(page.body, /data-pp-tab="clients"[^>]*>I want to hire/);
  assert.match(page.body, /data-pp-tab="freelancers"[^>]*>I want to work/);
  // Clients are selected by default; the freelancer panel starts hidden.
  assert.match(page.body, /aria-selected="true" tabindex="0" data-pp-tab="clients"/);
  assert.match(page.body, /data-pp-panel="freelancers" hidden/);
});

test("the for= query opens the requested audience", async () => {
  const page = await publicPageContent(howItWorksMatch("?for=freelancers"));

  assert.match(page.body, /aria-selected="true" tabindex="0" data-pp-tab="freelancers"/);
  assert.match(page.body, /data-pp-panel="clients" hidden/);
});

test("how it works explains escrow, GoSparks and fees with the enforced numbers", async () => {
  const page = await publicPageContent(howItWorksMatch());

  for (const stage of ["Agree", "Fund", "Deliver", "Approve", "Release"]) {
    assert.match(page.body, new RegExp(`<h3>${stage}</h3>`));
  }
  assert.match(page.body, /starts with 20 GoSparks/);
  assert.match(page.body, /Applying to a public job uses 4 GoSparks/);
  assert.match(page.body, /US\$4, US\$8 or US\$13/);
  assert.match(page.body, /10% of each milestone when it is released, with a US\$1 minimum/);
  assert.match(page.body, /data-pp-fee-calculator/);
  assert.equal((page.body.match(/<details/g) || []).length, 6);
});

test("how it works never queries data and only links to real routes", async () => {
  const page = await publicPageContent(howItWorksMatch(), {
    supabase: {
      from(table) {
        throw new Error(`How It Works must not query ${table}`);
      },
    },
  });
  const destinations = [...page.body.matchAll(/data-route="([^"]+)"/g)].map((match) => match[1].replaceAll("&amp;", "&"));
  assert.ok(destinations.length >= 6);
  for (const destination of destinations) {
    assert.ok(matchRoute(destination), `Missing route for ${destination}`);
    assert.equal(publicRedirectFor(destination), "", `${destination} should link to the canonical page`);
  }
});

test("retired audience pages redirect to the matching how-it-works view", () => {
  assert.equal(publicRedirectFor("/how-it-works/clients"), "/how-it-works?for=clients");
  assert.equal(publicRedirectFor("/how-it-works/freelancers/"), "/how-it-works?for=freelancers");
  assert.equal(publicRedirectFor("/how-it-works"), "");
});
