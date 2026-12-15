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

  assert.equal(page.title, "Post a task. Get an AI plan. Watch it get done.");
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

test("how it works explains the AI planner, the work board and escrow, and keeps fee detail off the page", async () => {
  const page = await publicPageContent(howItWorksMatch());

  for (const stage of ["Agree", "Fund", "Deliver", "Approve", "Release"]) {
    assert.match(page.body, new RegExp(`<h3>${stage}</h3>`));
  }
  for (const label of ["On track", "At risk", "Overdue", "Awaiting your review", "Not started", "Complete"]) {
    assert.match(page.body, new RegExp(`<h3>${label}</h3>`));
  }
  assert.match(page.body, /<h3>What it reads<\/h3>/);
  assert.match(page.body, /add up exactly to the money left on the contract/);
  assert.match(page.body, /Under 70% done with three days or less to go/);
  // Fees, GoSpark packs and the protections list each live on one other page.
  assert.doesNotMatch(page.body, /data-pp-fee-calculator|US\$4, US\$8 or US\$13|Moderated marketplace/);
  // Pricing is hidden for now, so nothing links to it.
  assert.doesNotMatch(page.body, /data-route="\/pricing"/);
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
