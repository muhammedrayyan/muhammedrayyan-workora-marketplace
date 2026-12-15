import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  LEGAL_DOCUMENTS,
  LEGAL_DRAFT_BANNER,
  legalPlaceholders,
} from "../public/goworkora/pages/legal-content.js";
import { GOSPARK_PACKS, GOSPARK_PROPOSAL_COST, GOSPARK_WELCOME_GRANT } from "../public/goworkora/pages/public-content.js";
import { publicPageContent } from "../public/goworkora/pages/public-pages.js";
import { PUBLIC_ROUTES, matchRoute } from "../public/goworkora/routing/site-routes.js";
import { SITE_FOOTER_GROUPS } from "../public/goworkora/shared/site-chrome.js";

const LEGAL_PATHS = ["/terms", "/privacy", "/cookies", "/fees", "/refunds", "/acceptable-use"];
const LEGAL_FINAL = process.env.GOWORKORA_LEGAL_FINAL === "1";
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const render = (pathname) => publicPageContent(matchRoute(pathname));

test("every legal document is routed, indexable, in the sitemap and in the footer", async () => {
  const sitemap = await read("../public/goworkora/sitemap.xml");
  const footerPaths = SITE_FOOTER_GROUPS.find(([title]) => title === "Legal")[1].map(([, path]) => path);
  assert.deepEqual(Object.keys(LEGAL_DOCUMENTS), LEGAL_PATHS);
  for (const path of LEGAL_PATHS) {
    const route = PUBLIC_ROUTES.find((item) => item.path === path);
    assert.ok(route?.indexable, `${path} must be an indexable public route`);
    assert.ok(sitemap.includes(`<loc>https://www.goworkora.com${path}</loc>`), `${path} is missing from the sitemap`);
    assert.ok(footerPaths.includes(path), `${path} is missing from the footer`);
  }
});

test("legal pages render placeholders visibly, link to real routes and escape copy", async () => {
  for (const path of LEGAL_PATHS) {
    const page = await render(path);
    assert.equal(page.title, LEGAL_DOCUMENTS[path].title);
    assert.match(page.body, /aria-current="page"/, `${path} highlights itself in the legal navigation`);
    for (const [, destination] of page.body.matchAll(/data-route="([^"]+)"/g)) {
      assert.ok(matchRoute(destination.replaceAll("&amp;", "&")), `${path} links to missing route ${destination}`);
    }
    // Every placeholder is wrapped in a highlighted <mark>, never left as bare text.
    const bare = page.body.replace(/<mark class="pp-legal-placeholder" data-legal-placeholder>\[\[[^\]]+\]\]<\/mark>/g, "");
    assert.doesNotMatch(bare, /\[\[|\]\]|\{\{|\}\}/, `${path} has unrendered markup`);
    assert.doesNotMatch(page.body, /<script|\son[a-z]+=/i, path);
  }
});

test("the draft banner is shown on every legal page while it is set", async () => {
  for (const path of LEGAL_PATHS) {
    const page = await render(path);
    if (LEGAL_DRAFT_BANNER) {
      assert.match(page.body, /data-legal-draft-banner/, path);
      assert.ok(page.body.includes(LEGAL_DRAFT_BANNER), path);
    } else {
      assert.doesNotMatch(page.body, /data-legal-draft-banner/, path);
    }
  }
});

test("fee and Spark figures match the product constants", async () => {
  const fees = (await render("/fees")).body;
  assert.match(fees, /10% of the milestone amount, with a minimum of US\$1\.00/);
  assert.match(fees, /on a \$500\.00 milestone, the fee is \$50\.00 and the freelancer receives \$450\.00/);
  assert.ok(fees.includes(`${GOSPARK_WELCOME_GRANT} free Sparks`));
  assert.ok(fees.includes(`uses ${GOSPARK_PROPOSAL_COST} Sparks`));
  for (const pack of GOSPARK_PACKS) assert.ok(fees.includes(`${pack.credits} Sparks for $${(pack.amountMinor / 100).toFixed(2)}`), pack.code);
  const refunds = (await render("/refunds")).body;
  assert.match(refunds, /Partial refunds are not currently available/);
  assert.match(refunds, /up to 15 MB each/);
});

test("the cookie policy lists the browser storage keys the site actually uses", async () => {
  const cookies = (await render("/cookies")).body;
  const sources = await Promise.all([
    read("../public/goworkora/shared/theme.js"),
    read("../public/goworkora/main.js"),
    read("../public/goworkora/features/admin-view-as/workflow.js"),
    read("../public/goworkora/features/payments/workflow.js"),
    read("../public/goworkora/pages/account-pages.js"),
    read("../public/goworkora/features/messaging/experience.js"),
  ]);
  const combined = sources.join("\n");
  for (const key of ["goworkora.theme", "goworkora.presetRole", "goworkora.freelancerSidebarCollapsed", "goworkora.clientSidebarCollapsed", "goworkora.adminViewAs", "workora:payment:", "goworkora.gosparks.purchase.", "goworkora-message-favorites:"]) {
    assert.ok(combined.includes(key), `${key} is no longer used; update the cookie policy`);
    assert.ok(cookies.includes(`<code>${key}`), `${key} is missing from the cookie policy`);
  }
  assert.doesNotMatch(combined, /document\.cookie/, "a cookie is now set; update the cookie policy");
});

// Launch gate: GOWORKORA_LEGAL_FINAL=1 node --test tests/legal-pages.test.mjs
test("no business-detail placeholders remain when legal copy is final", { skip: !LEGAL_FINAL && "set GOWORKORA_LEGAL_FINAL=1 to enforce" }, async () => {
  assert.deepEqual(legalPlaceholders(), [], "fill every [[placeholder]] in pages/legal-content.js");
  for (const path of LEGAL_PATHS) {
    const page = await render(path);
    assert.doesNotMatch(`${page.title}${page.intro}${page.body}`, /\[\[/, `${path} still shows a placeholder`);
  }
  assert.equal(LEGAL_DRAFT_BANNER, "", "clear LEGAL_DRAFT_BANNER once counsel has approved the documents");
});


test("the Terms describe AI and the delivery check as help, never a guarantee, and keep consumer rights", async () => {
  const { LEGAL_DOCUMENTS } = await import("../public/goworkora/pages/legal-content.js");
  const terms = LEGAL_DOCUMENTS["/terms"].sections.find(([heading]) => heading === "AI features and the delivery check");
  assert.ok(terms, "the Terms have the section");
  const text = terms[1].join(" ");
  assert.match(text, /not an inspection, test, audit or certification/);
  assert.match(text, /The client decides whether to approve work/);
  assert.match(text, /not an approval, rejection or guarantee by GoWorkora/);
  assert.match(text, /This does not limit the rights described under Our responsibility to you\./);
  const fees = JSON.stringify(LEGAL_DOCUMENTS["/fees"].sections);
  assert.match(fees, /an automated condition, not an approval or guarantee by GoWorkora/);
  assert.doesNotMatch(fees, /passed GoWorkora’s delivery check/);
  assert.match(JSON.stringify(LEGAL_DOCUMENTS["/refunds"].sections), /is not bound by them/);
});
