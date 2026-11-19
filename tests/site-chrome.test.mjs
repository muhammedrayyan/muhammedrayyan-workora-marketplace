import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  BRAND_WORDMARK_DARK_URL,
  BRAND_WORDMARK_LIGHT_URL,
  BRAND_WORDMARK_URL,
  FREELANCER_HIDDEN_PUBLIC_DESTINATIONS,
  PUBLIC_NAVIGATION,
  SITE_FOOTER_GROUPS,
  footerGroupsFor,
  brandWordmarkImage,
  isFreelancerHiddenPublicDestination,
  navigationItemsFor,
} from "../public/goworkora/shared/site-chrome.js";
import { matchRoute } from "../public/goworkora/routing/site-routes.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("shared chrome uses the approved index-page wordmark everywhere", async () => {
  const shell = await read("../public/goworkora/index.html");
  const homepage = await read("../public/goworkora/pages/homepage-preview.js");
  const sharedChrome = await read("../public/goworkora/shared/site-chrome.js");
  const theme = await read("../public/goworkora/styles/platform-theme.css");

  assert.match(BRAND_WORDMARK_URL, /goworkora-wordmark-transparent\.png$/);
  assert.equal(BRAND_WORDMARK_URL, BRAND_WORDMARK_DARK_URL);
  assert.match(BRAND_WORDMARK_LIGHT_URL, /goworkora-wordmark-on-white\.png$/);
  assert.match(brandWordmarkImage(), /class="gw-brand-wordmark"/);
  assert.match(brandWordmarkImage("gw-brand-wordmark", "light"), /goworkora-wordmark-on-white\.png/);
  assert.match(homepage, /goworkora-wordmark-transparent\.png/);
  assert.match(homepage, /ke-brand-logo/);
  assert.match(shell, /id="global-header"[\s\S]*?data-logo-surface="dark"[\s\S]*?goworkora-wordmark-transparent\.png/);
  assert.match(shell, /id="global-footer"[\s\S]*?data-logo-surface="dark"[\s\S]*?goworkora-wordmark-transparent\.png/);
  // The dialog's brand panel is dark on desktop, so it uses the transparent
  // artwork (inverted there) instead of the white-boxed on-white PNG.
  assert.match(shell, /class="modal"[\s\S]*?data-logo-surface="adaptive"[\s\S]*?goworkora-wordmark-transparent\.png/);
  assert.match(shell, /goworkora-wordmark-(?:transparent|on-white)\.png" width="2172" height="724"/);
  assert.match(sharedChrome, /brandWordmarkImage/);
  assert.match(sharedChrome, /data-logo-surface="dark"/);
  assert.match(theme, /\.gw-brand-wordmark/);
  assert.match(theme, /\.gw-brand-home/);
  assert.match(
    theme,
    /body:not\(\.goworkora-home\) #global-header \.gw-brand-wordmark,[\s\S]*?#global-footer \.gw-brand-wordmark,[\s\S]*?filter: invert\(1\) hue-rotate\(180deg\);/,
  );
  assert.match(
    theme,
    /body:not\(\.goworkora-home\) #global-header \.gw-brand-home,[\s\S]*?background: transparent;[\s\S]*?border: 0;/,
  );
});

test("public and protected headers expose context-appropriate navigation", () => {
  assert.equal(navigationItemsFor(null, false), PUBLIC_NAVIGATION);
  assert.deepEqual(
    navigationItemsFor(null, false).map(([label]) => label),
    ["Find Talent", "Find Work", "How It Works", "Pricing", "Managed Services"],
  );
  assert.deepEqual(
    navigationItemsFor("client", true).map(([label]) => label),
    ["Dashboard", "My Jobs", "Find Talent", "Proposals", "Contracts", "Messages"],
  );
  assert.deepEqual(
    navigationItemsFor("freelancer", true).map(([label]) => label),
    ["Dashboard", "Find Work", "Proposals", "Contracts", "Messages", "Reports"],
  );
  assert.deepEqual(
    navigationItemsFor("freelancer", false).map(([label]) => label),
    ["Find Work", "How It Works"],
  );
  assert.deepEqual(
    navigationItemsFor("admin", true).map(([label]) => label),
    ["Dashboard", "Users", "Reports", "Disputes", "Security"],
  );

  for (const role of [null, "client", "freelancer", "admin"]) {
    for (const [, destination] of navigationItemsFor(role, role !== null)) {
      assert.ok(matchRoute(destination), `${role || "public"} header route is missing: ${destination}`);
    }
  }
});

test("authenticated freelancer chrome excludes client pricing and managed-service destinations", () => {
  assert.deepEqual(FREELANCER_HIDDEN_PUBLIC_DESTINATIONS, ["/find-talent", "/pricing", "/managed-services"]);
  assert.equal(isFreelancerHiddenPublicDestination("/find-talent"), true);
  assert.equal(isFreelancerHiddenPublicDestination("/pricing"), true);
  assert.equal(isFreelancerHiddenPublicDestination("/managed-services?service=customer-support"), true);
  assert.equal(isFreelancerHiddenPublicDestination("/contact?subject=managed-services"), true);
  assert.equal(isFreelancerHiddenPublicDestination("/find-work"), false);
  assert.equal(isFreelancerHiddenPublicDestination("/contact?subject=support"), false);
});

test("every logged-out public surface uses the shared public menu", async () => {
  const shell = await read("../public/goworkora/index.html");
  const homepage = await read("../public/goworkora/pages/homepage-preview.js");
  const theme = await read("../public/goworkora/styles/platform-theme.css");

  assert.match(homepage, /import \{ footerGroupsFor, navigationItemsFor \}/);
  assert.match(homepage, /navigationItemsFor\(navigationRole, false\)/);
  assert.match(homepage, /authReady \? role : "freelancer"/);
  assert.match(shell, /loggedOutFeature=feature&&!currentUser&&!workspace/);
  assert.doesNotMatch(shell, /loggedOutFeature=feature&&authReady/);
  assert.match(shell, /classList\.toggle\('goworkora-public-feature',loggedOutFeature\)/);
  assert.match(theme, /body\.goworkora-public-feature :is\([\s\S]*?\.talent-header[\s\S]*?display: none !important;/);
  assert.match(theme, /body\.goworkora-public-feature\.workora-marketplace-active > #global-header[\s\S]*?display: flex !important;/);
  assert.match(
    theme,
    /body\.goworkora-public-feature > :is\([\s\S]*?\.workora-jobs-root,[\s\S]*?\.workora-profile-root[\s\S]*?position: relative;[\s\S]*?z-index: auto;/,
  );
  assert.match(shell, /platform-theme\.css\?v=ui-refresh-20261119/);
});

test("every feature workspace renders the shared linked wordmark", async () => {
  const sources = await Promise.all([
    "../public/goworkora/features/profile/experience.js",
    "../public/goworkora/features/jobs/experience.js",
    "../public/goworkora/features/contracts/experience.js",
    "../public/goworkora/features/talent/experience.js",
    "../public/goworkora/features/payments/experience.js",
    "../public/goworkora/features/messaging/experience.js",
    "../public/goworkora/features/trust-admin/experience.js",
  ].map(read));

  for (const source of sources) {
    assert.match(source, /featureBrand(?:Button|Link)/);
    assert.doesNotMatch(source, /<span class="(?:mark|brand-mark)">G<\/span>/);
  }
});

test("feature menus remain available at compact widths", async () => {
  const theme = await read("../public/goworkora/styles/platform-theme.css");

  assert.match(theme, /@media \(max-width: 1050px\)/);
  assert.match(theme, /grid-column: 1 \/ -1 !important/);
  assert.match(theme, /overflow-x: auto/);
  assert.match(theme, /white-space: nowrap/);
  assert.match(theme, /\.gw-brand-home/);
  assert.match(theme, /\.gw-brand-wordmark/);
});

test("homepage and global footers share one link definition", async () => {
  const shell = await read("../public/goworkora/index.html");
  const homepage = await read("../public/goworkora/pages/homepage-preview.js");
  assert.match(homepage, /footerGroupsFor\(role, authReady\)/);
  const staticFooter = shell.match(/<nav class="footer-links" aria-label="Footer">([\s\S]*?)<\/nav>/)?.[1] || "";
  for (const [title, links] of SITE_FOOTER_GROUPS) {
    assert.ok(staticFooter.includes(`<h2>${title}</h2>`), `static footer is missing ${title}`);
    for (const [label, path] of links) {
      const escaped = label.replace("&", "&amp;");
      assert.ok(staticFooter.includes(`data-route="${path}">${escaped}</a>`), `static footer is missing ${label}`);
      assert.ok(matchRoute(path), `footer route is missing: ${path}`);
    }
  }
  const freelancerLinks = footerGroupsFor("freelancer", true).flatMap(([, links]) => links.map(([, path]) => path));
  assert.ok(!freelancerLinks.includes("/pricing"));
  assert.ok(!freelancerLinks.includes("/managed-services"));
});

test("shared mobile menu matches the homepage drawer", async () => {
  const shell = await read("../public/goworkora/index.html");
  const chrome = await read("../public/goworkora/styles/site-chrome.css");
  // Round floating menu control (desktop) that reads "MENU" in the phone bottom bar.
  assert.ok(shell.includes('<button class="menu" type="button" aria-label="Open menu" aria-controls="mobile-navigation" aria-expanded="false"><span class="menu-word" aria-hidden="true">Menu</span><span class="menu-glyph" aria-hidden="true"><i></i><i></i><i></i><i></i></span></button>'));
  assert.match(shell, /class="gw-brand-compact" aria-hidden="true"><img src="\.\/assets\/brand\/goworkora-mark-transparent\.png"/);
  assert.doesNotMatch(shell, /\u2630/);
  assert.match(shell, /class="mobile-menu-close" type="button" aria-label="Close menu"/);
  assert.ok(shell.includes('<div class="mobile-auth-actions"><button class="btn btn-outline" type="button" data-modal="login">Log In</button><button class="btn btn-dark" type="button" data-modal="signup">Sign Up</button>'));
  // The header never carries a backdrop-filter itself (that would trap the fixed
  // full-screen menu); the blur lives on a pseudo-element instead.
  assert.match(chrome, /body:not\(\.goworkora-home\) #global-header \{\s*-webkit-backdrop-filter: none;\s*backdrop-filter: none;/);
  assert.match(chrome, /#global-header::before \{\s*-webkit-backdrop-filter: blur\(16px\);/);
  assert.match(chrome, /#global-header\.mobile-open > \.nav \{[\s\S]*?inset: 0;[\s\S]*?position: fixed;/);
  assert.match(chrome, /@media \(max-width: 820px\) \{\s*body:not\(\.goworkora-home\) #global-header \{[\s\S]*?bottom: 12px;[\s\S]*?position: fixed;/);
});

test("sign-in dialog keeps focus inside and links its legal terms", async () => {
  const shell = await read("../public/goworkora/index.html");
  assert.match(shell, /function syncModalInertness\(\)/);
  assert.ok(shell.includes("region.setAttribute('inert','')"));
  assert.ok(shell.includes('<a href="./terms" target="_blank" rel="noopener noreferrer">Terms</a>'));
  assert.ok(shell.includes('<a href="./privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>'));
});
