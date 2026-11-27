import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { publicPageContent } from "../public/goworkora/pages/public-pages.js";
import { GUIDES, HELP_ARTICLES } from "../public/goworkora/pages/public-content.js";
import { matchRoute, publicRedirectFor } from "../public/goworkora/routing/site-routes.js";
import { readShellSource } from "./shell-source.mjs";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const route = (pathname, search = "") => {
  const matched = matchRoute(`${pathname}${search}`);
  return { ...matched, search };
};

test("every retired public URL redirects to one canonical page that exists", () => {
  const expected = {
    "/careers": "/about?section=careers",
    "/industries": "/categories",
    "/industries/healthcare": "/categories",
    "/how-it-works/clients": "/how-it-works?for=clients",
    "/how-it-works/freelancers": "/how-it-works?for=freelancers",
    "/forgot-password": "/login",
    "/reset-password?returnTo=%2Fapp": "/login?returnTo=%2Fapp",
  };
  for (const [from, to] of Object.entries(expected)) {
    assert.ok(matchRoute(from), `${from} must stay a known route so old links work`);
    assert.equal(matchRoute(from).indexable, false, `${from} must not be indexed`);
    assert.equal(publicRedirectFor(from), to, from);
    assert.ok(matchRoute(to), `${to} must exist`);
    assert.equal(publicRedirectFor(to), "", `${to} must be canonical`);
  }
});

test("the router applies public redirects before rendering", async () => {
  const shell = await readShellSource();
  assert.match(shell, /const retiredDestination=publicRedirectFor\(current\);if\(retiredDestination\)\{navigateCanonical\(retiredDestination,true\);return\}/);
});

test("the sitemap lists only canonical, indexable public pages", async () => {
  const sitemap = await read("../public/goworkora/sitemap.xml");
  const paths = [...sitemap.matchAll(/<loc>https:\/\/www\.goworkora\.com([^<]*)<\/loc>/g)].map((match) => match[1] || "/");
  assert.ok(paths.length > 10);
  for (const path of paths) {
    const matched = matchRoute(path);
    assert.ok(matched, `sitemap path ${path} is not routed`);
    assert.equal(matched.indexable, true, `sitemap path ${path} is not indexable`);
    assert.equal(publicRedirectFor(path), "", `sitemap path ${path} redirects`);
  }
});

test("every help and guide link used anywhere in the app resolves to an article", async () => {
  const helpSlugs = new Set(HELP_ARTICLES.map((article) => article.slug));
  const guideSlugs = new Set(GUIDES.map((guide) => guide.slug));
  const files = [];
  const walk = async (directory) => {
    for (const entry of await readdir(new URL(directory, import.meta.url), { withFileTypes: true })) {
      const path = `${directory}${entry.name}`;
      if (entry.isDirectory()) await walk(`${path}/`);
      else if (/\.(?:js|html)$/.test(entry.name)) files.push(path);
    }
  };
  await walk("../public/goworkora/");
  for (const file of files) {
    const source = await read(file);
    for (const [, slug] of source.matchAll(/["'(=]\/help\/([a-z0-9-]+)/g)) assert.ok(helpSlugs.has(slug), `${file} links to missing help article ${slug}`);
    for (const [, slug] of source.matchAll(/["'(=]\/blog\/([a-z0-9-]+)/g)) assert.ok(guideSlugs.has(slug) || publicRedirectFor(`/blog/${slug}`), `${file} links to missing guide ${slug}`);
  }
});

test("content pages render, link only to real routes and avoid invented social proof", async () => {
  const pages = [
    ["/about"], ["/trust-and-safety"], ["/accessibility"], ["/help"], ["/blog"], ["/contact"], ["/terms"], ["/privacy"], ["/cookies"], ["/fees"], ["/refunds"], ["/acceptable-use"],
    ...HELP_ARTICLES.map((article) => [`/help/${article.slug}`]),
    ...GUIDES.map((guide) => [`/blog/${guide.slug}`]),
  ];
  for (const [pathname] of pages) {
    const page = await publicPageContent(route(pathname));
    assert.ok(page?.title, `${pathname} did not render`);
    assert.ok(page.body.length > 400, `${pathname} looks like a stub`);
    assert.doesNotMatch(page.body, /lorem|TODO|coming soon|Most popular|trusted by \d|\d+,?\d*\+ (?:clients|freelancers|companies)|★/i, pathname);
    for (const [, destination] of page.body.matchAll(/data-route="([^"]+)"/g)) {
      const clean = destination.replaceAll("&amp;", "&");
      assert.ok(matchRoute(clean), `${pathname} links to missing route ${clean}`);
    }
  }
});

test("about absorbs careers with an honest hiring status", async () => {
  const page = await publicPageContent(route("/about"));
  assert.match(page.body, /data-pp-section="careers"/);
  assert.match(page.body, /We’re not hiring right now\./);
  assert.match(page.body, /never asks candidates for an application fee/);
});

test("public motion is progressive and respects reduced motion", async () => {
  const motion = await read("../public/goworkora/pages/public-motion.js");
  const nocturne = await read("../public/goworkora/styles/nocturne.css");
  assert.match(motion, /prefers-reduced-motion: reduce/);
  assert.match(motion, /"IntersectionObserver" in window/);
  assert.match(motion, /classList\.add\("nx-reveal--armed"\)/);
  // The hidden pre-reveal state only exists on the JS-added class.
  assert.doesNotMatch(nocturne, /\.nx-reveal\s*\{[^}]*opacity:\s*0/);
  assert.match(nocturne, /\.nx-reveal--armed\s*\{\s*opacity:\s*0;/);
  for (const token of ["--nx-ease-out", "--nx-dur-fast", "--nx-dur:", "--nx-dur-slow"]) assert.ok(nocturne.includes(token), token);
  assert.match(nocturne, /@media \(prefers-reduced-motion: reduce\) \{\s*\.nx-reveal--armed,/);
});
