import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  WORKSPACE_APP_FOOTER_LINKS,
  isWorkspaceShellRoute,
  workspaceInitials,
  workspaceRedirectFor,
  workspaceSearchDestination,
  workspaceTopBar,
} from "../public/goworkora/shared/workspace-shell.js";
import { CLIENT_WORKSPACE_GROUPS, clientWorkspaceNavigation, isClientWorkspaceRoute } from "../public/goworkora/shared/client-chrome.js";
import { FREELANCER_WORKSPACE_GROUPS, freelancerWorkspaceNavigation, isFreelancerWorkspaceRoute } from "../public/goworkora/shared/freelancer-chrome.js";
import { PUBLIC_NAVIGATION, navigationItemsFor } from "../public/goworkora/shared/site-chrome.js";
import { parseJobsRoute } from "../public/goworkora/features/jobs/workflow.js";
import { matchRoute } from "../public/goworkora/routing/site-routes.js";
import { readShellSource } from "./shell-source.mjs";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const MARKETING_ONLY = ["/how-it-works", "/pricing", "/managed-services", "/signup"];

test("signed-in members are sent from the landing page to their dashboard", () => {
  assert.equal(workspaceRedirectFor("/", "client"), "/app/client");
  assert.equal(workspaceRedirectFor("/", "freelancer"), "/app/freelancer");
  assert.equal(workspaceRedirectFor("/homepage-preview", "client"), "/app/client");
  assert.equal(workspaceRedirectFor("/", "admin"), "", "administrators use the control centre redirect");
  assert.equal(workspaceRedirectFor("/", ""), "");
});

test("discovery pages open the in-app equivalent for each role", () => {
  assert.equal(workspaceRedirectFor("/find-work", "freelancer"), "");
  assert.equal(workspaceRedirectFor("/find-talent", "client"), "");
  assert.equal(workspaceRedirectFor("/find-work", "client"), "/find-talent");
  assert.equal(workspaceRedirectFor("/find-work?q=react%20dev", "client"), "/find-talent?q=react%20dev");
  for (const path of ["/help", "/help/getting-paid", "/blog", "/terms", "/privacy", "/cookies", "/fees", "/refunds", "/acceptable-use", "/accessibility", "/jobs/example"]) {
    assert.equal(workspaceRedirectFor(path, "client"), "", path);
    assert.equal(workspaceRedirectFor(path, "freelancer"), "", path);
  }
});

test("every page except onboarding, sign-in and admin renders inside the workspace", () => {
  for (const path of ["/app/client", "/app/freelancer", "/find-work", "/find-talent", "/find-talent/alex", "/jobs/example", "/help", "/help/article", "/blog", "/terms", "/privacy", "/contact", "/not-a-page"]) {
    assert.equal(isWorkspaceShellRoute(path), true, path);
    assert.equal(isClientWorkspaceRoute(path), true, path);
    assert.equal(isFreelancerWorkspaceRoute(path), true, path);
  }
  for (const path of ["/app/onboarding", "/app/restricted", "/app/access-denied", "/login", "/signup", "/signup/client", "/verify-email", "/auth/callback", "/app/admin", "/app/admin/security"]) {
    assert.equal(isWorkspaceShellRoute(path), false, path);
  }
});

test("the workspace menus never repeat the marketing menu", () => {
  const marketing = new Set(PUBLIC_NAVIGATION.map(([, path]) => path).filter((path) => !["/find-talent", "/find-work"].includes(path)));
  for (const groups of [CLIENT_WORKSPACE_GROUPS, FREELANCER_WORKSPACE_GROUPS]) {
    for (const [, destination] of groups.flatMap((group) => group.items)) {
      assert.ok(!marketing.has(destination), destination);
    }
  }
  for (const markup of [
    clientWorkspaceNavigation({ pathname: "/app/client", logoUrl: "/logo.png" }),
    freelancerWorkspaceNavigation({ pathname: "/app/freelancer", logoUrl: "/logo.png" }),
  ]) {
    for (const path of MARKETING_ONLY) assert.doesNotMatch(markup, new RegExp(`data-route="${path}"`), path);
    assert.doesNotMatch(markup, /data-route="\/"/, "the brand opens the dashboard, not the landing page");
  }
  assert.deepEqual(navigationItemsFor("", true), [], "signed in without a role: no marketing menu");
  assert.equal(navigationItemsFor(null, false), PUBLIC_NAVIGATION);
});

test("the sidebar footer links to help and legal pages that exist", () => {
  for (const [, destination] of WORKSPACE_APP_FOOTER_LINKS) assert.ok(matchRoute(destination), destination);
});

test("the top bar carries search, notifications, messages and the account menu", () => {
  const freelancer = workspaceTopBar({ role: "freelancer", pathname: "/app/messages", fullName: "Alex & Taylor", headline: "Designer" });
  assert.match(freelancer, /data-workspace-search="freelancer" action="\/find-work"/);
  assert.match(freelancer, /data-gosparks-balance/);
  assert.match(freelancer, /href="\/app\/notifications" data-route="\/app\/notifications"/);
  assert.match(freelancer, /href="\/app\/messages" data-route="\/app\/messages"[^>]*aria-current="page"/);
  assert.match(freelancer, /data-workspace-review-slot/);
  assert.match(freelancer, /Alex &amp; Taylor/);
  assert.match(freelancer, /data-workspace-theme-slot/);
  assert.match(freelancer, /data-workspace-signout/);
  assert.match(freelancer, /href="\/app\/settings"/);
  assert.match(freelancer, /href="\/app\/support"/);
  assert.doesNotMatch(freelancer, /\son[a-z]+=/i, "no inline handlers under the CSP");

  const client = workspaceTopBar({ role: "client", pathname: "/app/client", fullName: "Clara Client", headline: "" , email: "c@example.com" });
  assert.match(client, /data-workspace-search="client" action="\/find-talent"/);
  assert.doesNotMatch(client, /data-gosparks-balance/, "GoSparks are a freelancer balance");
  assert.match(client, /href="\/app\/company"/);
  assert.equal(workspaceInitials("Clara Client"), "CC");
});

test("top-bar search goes to the role's discovery page", () => {
  assert.equal(workspaceSearchDestination("client", " react "), "/find-talent?q=react");
  assert.equal(workspaceSearchDestination("freelancer", "logo & brand"), "/find-work?q=logo%20%26%20brand");
  assert.equal(workspaceSearchDestination("freelancer", ""), "/find-work");
  assert.equal(workspaceSearchDestination("admin", "x"), "");
  assert.deepEqual(parseJobsRoute("#jobs?q=react"), { view: "discover", savedOnly: false, query: "react" });
});

test("the shell wires the workspace environment and keeps marketing chrome for signed-out visitors", async () => {
  const [shell, css] = await Promise.all([readShellSource(), read("../public/goworkora/styles/workspace-shell.css")]);
  assert.match(shell, /<div class="workspace-topbar" id="workspace-topbar" role="banner" hidden><\/div>/);
  assert.match(shell, /styles\/workspace-shell\.css\?v=workspace-shell-20261122/);
  assert.match(shell, /const isWorkspaceMember=\(\)=>/);
  assert.match(shell, /workspaceRedirectFor\(current,currentRole\(\)\)/);
  assert.match(shell, /match\.pathname==='\/'\|\|match\.pathname==='\/homepage-preview'\)\)\{const destination=signedInDestination\(\)/);
  assert.match(shell, /protectedArea=Boolean\(currentUser\)/);
  assert.match(shell, /hideGlobalFooter=[^;]*\|\|Boolean\(currentUser\)/);
  assert.match(shell, /if\(!storedSessionHint\(\)\)\{await renderCanonicalRoute\(\)/);
  assert.match(shell, /roots:\[freelancerWorkspaceSidebar,clientWorkspaceSidebar,workspaceTopbar\]/);
  // Sign-out clears the user before the shell re-renders; the top bar must not read it.
  assert.match(shell, /function refreshWorkspaceTopbar\(pathname\)\{\s*const visible=isWorkspaceMember\(\)&&/);
  assert.match(shell, /currentUser=null;currentProfile=null;syncDemoAccountBanner\(null\);refreshWorkspaceTopbar\('\/'\);[\s\S]*?navigateCanonical\('\/',true\)/);
  assert.match(css, /body\.goworkora-workspace > #public-route/);
  assert.match(css, /@media \(max-width: 900px\)/);
  assert.match(css, /prefers-reduced-motion/);
});

test("public pages keep their styling inside the workspace while app pages opt out", async () => {
  const [shell, publicCss] = await Promise.all([readShellSource(), read("../public/goworkora/styles/pages/public-pages.css")]);
  assert.doesNotMatch(publicCss, /body:not\(\.goworkora-client-workspace\):not\(\.goworkora-freelancer-workspace\)/);
  assert.match(publicCss, /body:not\(\.goworkora-client-app\):not\(\.goworkora-freelancer-app\) > #public-route > h1/);
  assert.match(shell, /document\.body\.classList\.toggle\('goworkora-client-app',document\.body\.classList\.contains\('goworkora-client-workspace'\)\)/);
  assert.match(shell, /publicRoute\.classList\.add\('route-public-in-workspace'\);document\.body\.classList\.remove\('goworkora-client-app','goworkora-freelancer-app'\)/);
});

test("an administrator view-as session renders the viewed member's workspace below the gold bar", async () => {
  const [shell, css, messaging] = await Promise.all([
    readShellSource(),
    read("../public/goworkora/styles/workspace-shell.css"),
    read("../public/goworkora/styles/features/messaging.css"),
  ]);
  assert.match(shell, /initAdminViewAs\(/, "view-as boot stays wired");
  assert.match(shell, /createViewAsAwareFetch\(\)/);
  assert.match(shell, /function syncViewAsBarOffset\(\)/);
  assert.match(shell, /setProperty\('--gw-view-as-bar-h'/);
  assert.match(css, /html\.is-viewing-as body\.goworkora-workspace \{ --ws-viewas-h: var\(--gw-view-as-bar-h, 48px\); \}/);
  assert.match(css, /top: calc\(var\(--ws-banner-h\) \+ var\(--ws-viewas-h\)\)/);
  assert.match(css, /--ws-fixed-top: calc\(var\(--ws-top-offset\) \+ var\(--ws-viewas-h\)\)/);
  assert.match(messaging, /:not\(\.workspace-topbar\):not\(\[data-view-as-bar\]\)/, "messaging must not hide the top bar or the view-as bar");
});

test("old #payments links land on each role's own money page", async () => {
  const { workspaceRedirectFor } = await import("../public/goworkora/shared/workspace-shell.js");
  assert.equal(workspaceRedirectFor("/app/payments", "freelancer"), "/app/earnings");
  assert.equal(workspaceRedirectFor("/app/earnings", "client"), "/app/payments");
  assert.equal(workspaceRedirectFor("/app/payments", "client"), "");
});

test("emails and push links that open /#route reach the canonical page", async () => {
  const { readFileSync } = await import("node:fs");
  const main = readFileSync(new URL("../public/goworkora/main.js", import.meta.url), "utf8");
  const locationRoute = main.slice(main.indexOf("function locationRoute(){"), main.indexOf("function browserDestination("));
  assert.match(locationRoute, /safeLegacyAppHash\(url\.hash,''\)/);
  assert.match(locationRoute, /pathFromLegacyHash\(legacy/);
  const { safeLegacyAppHash } = await import("../public/goworkora/shared/security.js");
  assert.equal(safeLegacyAppHash("#contracts/abc", ""), "#contracts/abc");
  assert.equal(safeLegacyAppHash("#access_token=x&type=magiclink", ""), "");
  assert.equal(safeLegacyAppHash("#how-it-works", ""), "");
});
