import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  hasActiveTalentFilters,
  talentFiltersFromQuery,
  talentTimezoneRegion,
  timezoneRangeForRegion,
} from "../public/goworkora/features/talent/workflow.js";
import { workspaceTabBar } from "../public/goworkora/shared/workspace-tabbar.js";
import { CLIENT_WORKSPACE_TABS, clientWorkspaceNavigation } from "../public/goworkora/shared/client-chrome.js";
import { FREELANCER_WORKSPACE_TABS, freelancerWorkspaceNavigation } from "../public/goworkora/shared/freelancer-chrome.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("workspace chromes render a five-item mobile tab bar with a More sheet trigger", () => {
  assert.deepEqual(CLIENT_WORKSPACE_TABS.map(([label]) => label), ["Dashboard", "Tasks", "Messages", "Contracts"]);
  assert.deepEqual(FREELANCER_WORKSPACE_TABS.map(([label]) => label), ["Dashboard", "Tasks", "Messages", "Contracts"]);
  const client = clientWorkspaceNavigation({ pathname: "/app/jobs", logoUrl: "/logo.png" });
  assert.match(client, /<nav class="workspace-tabbar" aria-label="Client workspace shortcuts">/);
  assert.match(client, /data-route="\/app\/jobs" aria-current="page"><svg/);
  assert.match(client, /data-workspace-more aria-controls="client-workspace-sidebar" aria-expanded="false">/);
  const freelancer = freelancerWorkspaceNavigation({ pathname: "/app/earnings", logoUrl: "/logo.png" });
  assert.match(freelancer, /data-workspace-more aria-controls="freelancer-workspace-sidebar" aria-expanded="false" data-more-active="true">/);
});

test("tab bar labels are escaped", () => {
  const html = workspaceTabBar({
    items: [["<b>x</b>", "/a\"b", "home"]],
    pathname: "/",
    isActive: () => false,
    iconFor: () => "",
    sheetId: "s",
    label: "L",
  });
  assert.doesNotMatch(html, /<b>x<\/b>/);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(html, /href="\/a&quot;b"/);
});

test("talent discovery distinguishes an empty marketplace from filtered results", () => {
  assert.equal(hasActiveTalentFilters(talentFiltersFromQuery("")), false);
  assert.equal(hasActiveTalentFilters(talentFiltersFromQuery("sort=rating&page=2")), false);
  assert.equal(hasActiveTalentFilters(talentFiltersFromQuery("q=design")), true);
  assert.equal(hasActiveTalentFilters(talentFiltersFromQuery("verified=1")), true);
});

test("working-region filter maps onto the existing UTC offset range", () => {
  const range = timezoneRangeForRegion("europe-africa");
  assert.deepEqual(range, { timezoneMin: "-60", timezoneMax: "180" });
  assert.equal(talentTimezoneRegion({ ...talentFiltersFromQuery(""), ...range }), "europe-africa");
  assert.equal(talentTimezoneRegion(talentFiltersFromQuery("tzMin=-30&tzMax=30")), "custom");
  assert.deepEqual(timezoneRangeForRegion(""), { timezoneMin: "", timezoneMax: "" });
});

test("confirm dialog never renders strings as HTML and no native confirm remains", async () => {
  const dialog = await read("../public/goworkora/shared/confirm-dialog.js");
  assert.match(dialog, /textContent = title/);
  assert.doesNotMatch(dialog, /innerHTML/);
  for (const path of [
    "../public/goworkora/features/jobs/experience.js",
    "../public/goworkora/pages/account-pages.js",
  ]) {
    assert.doesNotMatch(await read(path), /window\.confirm\(|globalThis\.confirm\(/);
  }
});

test("talent cards hide zero ratings and contract counts", async () => {
  const talent = await read("../public/goworkora/features/talent/experience.js");
  assert.doesNotMatch(talent, /★ \$\{Number\(person\.average_rating\)\.toFixed\(2\)\}/);
  assert.match(talent, /Number\(person\.average_rating\)>0\?/);
  assert.match(talent, /class="talent-card-primary"/);
  assert.match(talent, /class="talent-card-secondary"/);
  assert.doesNotMatch(talent, /UTC offset range \(minutes\)/);
});
