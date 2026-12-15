import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { criterionFromSite, deliveryUrl, isPublicAddress, parsePage, readLighthouse, siteEvidence, siteFailed, siteTests, testWebsite, urlShapeProblem } from "../supabase/functions/_shared/site-test.ts";
import { safeSiteHref, siteTestMarkup } from "../public/goworkora/features/contracts/verified-delivery.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);

const GOOD = `<!doctype html><html lang="en"><head><title>Bloom Bakery · Fresh bread daily</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="Sourdough and pastries in Leeds.">
<link rel="icon" href="/favicon.ico"></head><body><h1>Bloom <em>Bakery</em></h1>
<img src="/loaf.jpg" alt="Sourdough loaf"><a href="/menu">Menu</a><a href="/contact#form">Contact</a><a href="https://instagram.com/bloom">Instagram</a>
<a href="mailto:hi@bloom.test">Email</a><form action="/send" method="post"><input name="name"><input type="email" name="email"><textarea name="msg"></textarea><input type="hidden" name="t"><button>Send</button></form>
<p>We bake every morning from 6am, with flour from local mills and nothing artificial in any of our loaves or pastries.</p><script>window.x=1</script></body></html>`;

const BAD = `<html><head><title></title></head><body><h1>Welcome</h1><p>Lorem ipsum dolor sit amet. Call us on 123-456-7890. TODO add hours.</p>
<img src="http://cdn.test/a.png"><img src="b.png" alt=""><form><input name="q"></form></body></html>`;

const report = (overrides = {}) => {
  const page = parsePage(GOOD, "https://bloom.test/").facts;
  const base = {
    url: "https://bloom.test/", final_url: "https://bloom.test/", tested_at: "2026-12-02T10:00:00Z", reachable: true, error: null, status: 200,
    https: true, load_ms: 640, bytes: 4096, page, links: { checked: 2, broken: [] },
    lighthouse: { mobile: null, desktop: null, ran: false, error: null }, screenshots: {}, ...overrides,
  };
  return { ...base, tests: siteTests(base) };
};

test("website check: only public addresses are visited", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "172.20.0.5", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1", "2002:c0a8:101::1", "2001:db8::1"]) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of ["104.20.23.154", "8.8.8.8", "2606:4700:10::ac42:93f3", "::ffff:8.8.8.8"]) assert.equal(isPublicAddress(address), true, address);
  assert.match(urlShapeProblem("http://localhost:3000/"), /standard web ports|private/);
  assert.match(urlShapeProblem("http://localhost/"), /private network/);
  assert.match(urlShapeProblem("http://printer.local/"), /private network/);
  assert.match(urlShapeProblem("http://[::1]/"), /private network/);
  assert.match(urlShapeProblem("http://169.254.169.254/latest/meta-data"), /private network/);
  assert.match(urlShapeProblem("ftp://bloom.test/"), /http and https/);
  assert.match(urlShapeProblem("https://admin:pw@bloom.test/"), /password/);
  assert.match(urlShapeProblem("https://bloom.test:8443/"), /ports/);
  assert.equal(urlShapeProblem("https://www.bloom-bakery.co.uk/menu?x=1"), null);
});

test("website check: a host that resolves to a private address, or redirects to one, is refused", async () => {
  const visited = [];
  const deps = {
    resolve: async (host) => host === "evil.test" ? ["10.0.0.7"] : ["93.184.215.14"],
    fetch: async (url) => {
      visited.push(url);
      return new Response(null, { status: 302, headers: { location: "https://evil.test/admin" } });
    },
  };
  const direct = await testWebsite("https://evil.test/", { deps });
  assert.equal(direct.report.reachable, false);
  assert.match(direct.report.error, /private network/);
  assert.deepEqual(visited, [], "nothing is requested from a private address");
  const redirected = await testWebsite("https://nice.test/", { deps });
  assert.match(redirected.report.error, /private network/);
  assert.deepEqual(visited, ["https://nice.test/"], "the redirect target is checked before it is followed");
  assert.equal(siteFailed(redirected.report), true);
});

test("website check: the live link comes from the note", () => {
  assert.equal(deliveryUrl("Live site: https://bloom.test/home.\n\nAll done!"), "https://bloom.test/home");
  assert.equal(deliveryUrl("Code is at https://github.com/me/bloom and the site is live at https://bloom.test)"), "https://bloom.test/");
  assert.equal(deliveryUrl("Designs: https://www.figma.com/file/abc"), null);
  assert.equal(deliveryUrl("Live link: https://github.com/me/pages"), "https://github.com/me/pages", "an explicit live link is always tested");
  assert.equal(deliveryUrl("No link here"), null);
});

test("website check: reads the page like a reviewer would", () => {
  const good = parsePage(GOOD, "https://bloom.test/").facts;
  assert.equal(good.title, "Bloom Bakery · Fresh bread daily");
  assert.equal(good.viewport, true);
  assert.deepEqual(good.h1, ["Bloom Bakery"]);
  assert.deepEqual(good.internal_links, ["https://bloom.test/menu", "https://bloom.test/contact"]);
  assert.equal(good.external_links, 1);
  assert.deepEqual(good.forms, [{ action: "/send", method: "post", fields: 3, has_submit: true }]);
  assert.deepEqual(good.images, { total: 1, missing_alt: 0 });
  assert.deepEqual(good.placeholders, []);
  const bad = parsePage(BAD, "https://bloom.test/").facts;
  assert.equal(bad.viewport, false);
  assert.equal(bad.mixed_content, 1);
  assert.deepEqual(bad.images, { total: 2, missing_alt: 1 }, "an empty alt is a deliberate choice");
  assert.deepEqual(bad.placeholders.map((item) => item.phrase), ["Lorem ipsum", "dolor sit amet", "a dummy phone number", "TODO / TBD notes"]);
  assert.equal(bad.forms[0].has_submit, false);
  assert.equal(parsePage("<html><body><div id=root></div><script src=/app.js></script></body></html>", "https://app.test/").facts.js_only, true);
});

test("website check: plain-English results, and which ones stop automatic payout", () => {
  const good = report();
  assert.deepEqual(good.tests.map((item) => `${item.key}:${item.status}`), ["loads:pass", "https:pass", "mobile:pass", "speed:pass", "links:pass", "placeholder:pass", "basics:pass", "images:pass", "forms:pass"]);
  assert.equal(siteFailed(good), false);
  const badPage = parsePage(BAD, "http://bloom.test/").facts;
  const bad = report({ page: badPage, https: false, final_url: "http://bloom.test/", links: { checked: 3, broken: [{ url: "https://bloom.test/about", status: 404 }] } });
  const status = Object.fromEntries(bad.tests.map((item) => [item.key, item.status]));
  assert.deepEqual(status, { loads: "pass", https: "fail", mobile: "fail", speed: "pass", links: "fail", placeholder: "fail", basics: "warn", images: "warn", forms: "warn" });
  assert.match(bad.tests.find((item) => item.key === "links").detail, /1 link of 3 checked is broken: \/about \(404\)/);
  assert.equal(siteFailed(bad), true);
  const down = report({ reachable: false, status: null, error: "The site didn't answer within 12 seconds." });
  assert.deepEqual(down.tests, [{ key: "loads", label: "Site opens", status: "fail", detail: "The site didn't answer within 12 seconds." }]);
  const slow = report({ lighthouse: { mobile: { performance: 22, accessibility: 81, seo: 90, best_practices: 100 }, desktop: { performance: 64 }, ran: true, error: null } });
  assert.match(slow.tests.find((item) => item.key === "speed").detail, /22\/100 on a phone \(64 on desktop\)/);
  assert.equal(slow.tests.find((item) => item.key === "speed").status, "fail");
  assert.equal(slow.tests.find((item) => item.key === "accessibility").status, "warn");
});

test("website check: Lighthouse scores and screenshots are read safely, and Ora gets the facts", () => {
  const shot = `data:image/jpeg;base64,${"A".repeat(100)}`;
  const parsed = readLighthouse({ lighthouseResult: { categories: { performance: { score: 0.873 }, accessibility: { score: 1 }, "best-practices": { score: 0.5 } }, audits: { "final-screenshot": { details: { data: shot } } } } });
  assert.deepEqual(parsed.scores, { performance: 87, accessibility: 100, seo: null, best_practices: 50 });
  assert.equal(parsed.screenshot, shot);
  assert.equal(readLighthouse({ lighthouseResult: { categories: {}, audits: { "final-screenshot": { details: { data: "javascript:alert(1)" } } } } }).screenshot, undefined);
  assert.equal(readLighthouse({ error: { message: "quota" } }), null);
  const evidence = siteEvidence(report(), "We bake every morning");
  assert.match(evidence, /^Link tested: https:\/\/bloom\.test\//);
  assert.match(evidence, /- Works on phones: PASS\./);
  assert.match(evidence, /Visible text on the page \(start\):\nWe bake/);
});

test("website check: done-means items about phones, speed and links use the test", () => {
  const bad = report({ page: parsePage(BAD, "https://bloom.test/").facts });
  assert.deepEqual(criterionFromSite("Works on mobile phones and tablets", bad), { status: "not_met", evidence: "Website test: No phone layout tag, so phones will show a tiny desktop page." });
  assert.equal(criterionFromSite("Final copy everywhere, no placeholder text", bad).status, "not_met");
  assert.equal(criterionFromSite("Contact form on the home page", report()).status, "partly_met", "forms are never submitted, so never fully met");
  assert.equal(criterionFromSite("Site is live on the client's domain", report()).status, "met");
  assert.equal(criterionFromSite("Three logo concepts as PNG", report()), null);
});

test("website check: the report on the milestone page is escaped and only shows real screenshots", () => {
  const shot = `data:image/jpeg;base64,${"QUJD".repeat(10)}`;
  const site = report({ final_url: "https://bloom.test/<x>", screenshots: { mobile: shot, desktop: "data:text/html;base64,PHNjcmlwdD4=" }, lighthouse: { mobile: { performance: 91, accessibility: 72, seo: 40, best_practices: null }, desktop: null, ran: true, error: null } });
  site.tests.push({ key: "x", label: "<img src=x onerror=alert(1)>", status: "warn", detail: "\"quoted\"" });
  const html = siteTestMarkup(site, esc);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x/);
  assert.match(html, /alt="Phone screenshot of bloom\.test"/);
  assert.doesNotMatch(html, /data:text\/html/, "only image data is shown");
  assert.match(html, /Works, with 2 things to look at/, "accessibility 72 and the extra item");
  assert.match(html, /vd-score--good"><strong>91<\/strong><span>Speed/);
  assert.match(html, /vd-score--poor"><strong>40<\/strong><span>Google basics/);
  assert.match(html, /rel="noopener noreferrer">Open the site ↗/);
  assert.equal(siteTestMarkup(null, esc), "");
  assert.equal(safeSiteHref("javascript:alert(1)"), "");
  assert.equal(safeSiteHref("https://u:p@bloom.test/"), "");
  assert.match(siteTestMarkup(report({ reachable: false, status: null, error: "The site couldn't be opened." }), esc), /1 problem found/);
});

test("website check: wired into the delivery check, the submit form and the database", async () => {
  const [run, experience, migration, prompt] = await Promise.all([
    read("supabase/functions/_shared/delivery-check-run.ts"), read("public/goworkora/features/contracts/experience.js"),
    read("supabase/migrations/20261202110000_website_check.sql"), read("supabase/functions/_shared/delivery-check.ts"),
  ]);
  assert.match(run, /const liveUrl = deliveryUrl\(deliverable\.message\)/);
  assert.match(run, /const overall = \(site && siteFailed\(site\)\) \|\| offTarget \? "needs_attention" : overallFor\(results\)/, "a failed website test or off-target work never auto-pays");
  assert.match(run, /update\(\{ site_test: site \}\)/);
  assert.match(experience, /data-submit-link="\$\{milestone\.id\}" type="url"/);
  assert.match(experience, /const message = link \? `Live site: \$\{link\}/);
  assert.match(migration, /add column if not exists site_test jsonb/);
  assert.match(migration, /pg_column_size\(site_test\) <= 1500000/);
  assert.match(prompt, /<website>, and <messages>|<website> and <messages>/);
});
