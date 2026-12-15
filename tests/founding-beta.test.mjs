import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  BETA_INVITE_STORAGE_KEY,
  TALENT_REQUEST_PATH,
  foundingCategory,
  foundingNoteMarkup,
  foundingStateMarkup,
  inviteBannerMarkup,
  inviteCodeFromSearch,
  inviteRedemptionSettled,
  normalizeInviteCode,
  readStoredInvite,
  talentRequestErrorMessage,
  talentRequestPath,
  talentRequestRpcArgs,
  validateTalentRequest,
  writeStoredInvite,
} from "../public/goworkora/shared/founding-beta.js";
import {
  FOUNDING_SECTIONS,
  founderInviteLink,
  renderFoundingSection,
  talentRequestActions,
} from "../public/goworkora/features/admin-control/founding.js";
import { canOpenAdminSection, parseAdminControlRoute, permittedAdminSections } from "../public/goworkora/features/admin-control/workflow.js";
import { parseJobsRoute } from "../public/goworkora/features/jobs/workflow.js";
import { legacyHashFromPath, matchRoute, pathFromLegacyHash } from "../public/goworkora/site-routes.js";
import { publicPageContent } from "../public/goworkora/pages/public-pages.js";
import { readShellSource } from "./shell-source.mjs";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const esc = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const memoryStorage = () => { const data = new Map(); return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: (key) => data.delete(key) }; };

test("empty marketplace states are an honest founding beta with clear next steps", () => {
  const talent = foundingStateMarkup({ audience: "talent", role: "", category: "design and creative" });
  assert.match(talent, /founding beta — we’re hand-picking the first professionals in Design &amp; Creative\./);
  assert.match(talent, /href="\/tell-us-what-you-need\?category=Design\+%26\+Creative&amp;source=find-talent"/);
  assert.match(talent, /Apply as a founding freelancer/);
  assert.match(talent, /class="talent-empty talent-launch-empty founding-state"/);
  const work = foundingStateMarkup({ audience: "work", role: "", prefix: "jobs" });
  assert.match(work, /jobs-empty-actions/);
  assert.match(work, /Apply as a founding freelancer/);
  assert.match(work, /Tell us what you need/);
  // No invented numbers, ratings or testimonials in any variant.
  for (const role of ["", "client", "freelancer", "admin"]) {
    for (const audience of ["talent", "work"]) {
      const markup = foundingStateMarkup({ audience, role }) + foundingNoteMarkup({ audience, role });
      assert.doesNotMatch(markup.replace(/<[^>]*>/g, " "), /\d|★|testimonial|vetted|trusted by/i, `${audience}/${role}`);
    }
  }
  assert.match(foundingStateMarkup({ audience: "talent", role: "client" }), /href="#jobs\/new">Post a task/);
  assert.doesNotMatch(foundingStateMarkup({ audience: "work", role: "freelancer" }), /Tell us what you need/);
  assert.equal(foundingCategory("Underwater basket weaving"), "");
  assert.equal(talentRequestPath({ category: "nope", source: "bogus" }), TALENT_REQUEST_PATH);
});

test("the talent request form validates like the database and sends only known values", () => {
  assert.deepEqual(validateTalentRequest({ name: "Ada", email: "ada@example.com", need: "A bookkeeper for monthly reconciliations.", timeframe: "asap" }), {});
  const errors = validateTalentRequest({ name: "A", email: "nope", need: "short", timeframe: "", budget: "lots", category: "Nope" });
  assert.deepEqual(Object.keys(errors).sort(), ["budget", "category", "email", "name", "need", "timeframe"]);
  const args = talentRequestRpcArgs({ name: " Ada ", email: " ada@example.com ", need: " Need help ", timeframe: "asap", category: "marketing", budget: "", source: "evil", website: "" });
  assert.deepEqual(args, { p_full_name: "Ada", p_email: "ada@example.com", p_need: "Need help", p_timeframe: "asap", p_category: "Sales & Marketing", p_budget_range: null, p_source: null, p_website: null });
  assert.equal(talentRequestErrorMessage({ code: "P0001", message: "We already have your recent requests." }), "We already have your recent requests.");
  assert.match(talentRequestErrorMessage({ code: "42501", message: "permission denied for table talent_requests" }), /could not be sent/);
});

test("the request page is a public, non-indexed route with a honeypot", async () => {
  const route = matchRoute("/tell-us-what-you-need?category=Healthcare&source=category");
  assert.equal(route.access, "public");
  assert.equal(route.indexable, false);
  const page = await publicPageContent(route, {});
  assert.match(page.body, /id="talent-request-form"/);
  assert.match(page.body, /class="public-honeypot" aria-hidden="true">Website<input name="website" tabindex="-1"/);
  assert.match(page.body, /<option value="Healthcare" selected>/);
  assert.match(page.body, /name="source" value="category"/);
  const sitemap = await read("../public/goworkora/sitemap.xml");
  assert.doesNotMatch(sitemap, /tell-us-what-you-need/);
});

test("category pages say plainly that GoWorkora is in its founding beta", async () => {
  const supabase = {
    from(table) {
      const rows = table === "skills" ? [{ name: "Bookkeeping", slug: "bookkeeping", category: "Finance & Accounting" }] : [];
      const query = { select: () => query, eq: () => query, order: () => query, then: (resolve) => resolve({ data: rows, error: null }) };
      return query;
    },
  };
  const page = await publicPageContent(matchRoute("/categories/finance-accounting"), { supabase });
  assert.match(page.body, /hand-picking the first professionals in Finance &amp; Accounting/);
  assert.match(page.body, /href="\/tell-us-what-you-need\?category=Finance\+%26\+Accounting&amp;source=category"/);
});

test("Find work keeps the category from category pages", () => {
  assert.deepEqual(parseJobsRoute("#jobs?category=Healthcare"), { view: "discover", savedOnly: false, category: "Healthcare" });
  assert.equal(legacyHashFromPath("/find-work?category=Healthcare", "freelancer"), "#jobs?category=Healthcare");
});

test("invite codes are normalised, stored per tab and explained in the sign-up modal", () => {
  assert.equal(inviteCodeFromSearch("?invite=abcd-efgh-23"), "ABCDEFGH23");
  assert.equal(inviteCodeFromSearch("?invite=<script>"), "");
  assert.equal(normalizeInviteCode("ab"), "");
  const storage = memoryStorage();
  writeStoredInvite(storage, { code: "ABCDEFGH23", status: "valid", role: "freelancer" });
  assert.deepEqual(readStoredInvite(storage), { code: "ABCDEFGH23", status: "valid", role: "freelancer" });
  storage.setItem(BETA_INVITE_STORAGE_KEY, JSON.stringify({ code: "x", status: "valid" }));
  assert.equal(readStoredInvite(storage), null);
  writeStoredInvite(storage, null);
  assert.equal(storage.getItem(BETA_INVITE_STORAGE_KEY), null);
  assert.match(inviteBannerMarkup({ code: "ABCDEFGH23", status: "valid", role: "freelancer" }), /You’ve been invited to GoWorkora’s founding beta/);
  assert.match(inviteBannerMarkup({ code: "ABCDEFGH23", status: "valid", role: "freelancer" }), /still reviewed before it goes live/);
  assert.match(inviteBannerMarkup({ code: "ABCDEFGH23", status: "expired" }), /expired[\s\S]*Sign-up is open/);
  assert.equal(inviteBannerMarkup(null), "");
  assert.equal(inviteRedemptionSettled("redeemed"), true);
  assert.equal(inviteRedemptionSettled(undefined), false);
});

test("sign-up records the invite after the profile exists and never requires one", async () => {
  const shell = await readShellSource();
  assert.match(shell, /if\(path\.startsWith\('\/signup'\)\)void captureInvite\(search\)/);
  assert.match(shell, /supabase\.rpc\('founding_invite_preview',\{p_code:code\}\)/);
  assert.match(shell, /supabase\.rpc\('redeem_founding_invite',\{p_code:invite\.code\}\)/);
  assert.match(shell, /if\(result\.authorized&&result\.role\)await redeemStoredInvite\(\)/);
  assert.match(shell, /await loadProfileForUser\(currentUser,false\);await redeemStoredInvite\(\);/);
  assert.match(shell, /supabase\.rpc\('choose_account_role',\{p_role:role\}\)/);
  const roleChoice = await read("../public/goworkora/features/profile/role-choice.js");
  assert.match(roleChoice, /\$\{invite\}/);
});

test("the Control Centre lists talent requests and invites for founding permissions only", () => {
  assert.deepEqual([...FOUNDING_SECTIONS].sort(), ["beta-invites", "talent-requests", "waitlist"]);
  assert.equal(canOpenAdminSection("talent-requests", ["founding.read"]), true);
  assert.equal(canOpenAdminSection("beta-invites", ["users.read"]), false);
  assert.deepEqual(permittedAdminSections(["founding.read"]).map((item) => item.key), ["talent-requests", "waitlist", "beta-invites"]);
  assert.equal(parseAdminControlRoute("#admin/talent-requests?status=contacted").status, "contacted");
  assert.equal(matchRoute("/app/admin/talent-requests").access, "protected");
  assert.equal(pathFromLegacyHash("#admin/beta-invites", "admin"), "/app/admin/beta-invites");
  assert.deepEqual(talentRequestActions("new").map(([status]) => status), ["contacted", "closed"]);
  assert.deepEqual(talentRequestActions("closed").map(([status]) => status), ["new"]);
  assert.equal(founderInviteLink("ABCDEFGH23", "freelancer"), "https://www.goworkora.com/signup/freelancer?invite=ABCDEFGH23");

  const requests = renderFoundingSection({ section: "talent-requests", status: null, query: "", page: 1 }, {
    can_manage: true, total: 1, counts: { new: 1 },
    rows: [{ id: "r1", reference_code: "TR-1", full_name: "<b>Ada</b>", email: "ada@example.com", need: "<img src=x onerror=alert(1)>", category: null, budget_range: "500_2000", timeframe: "asap", source: "find-talent", status: "new", created_at: "2026-11-25T10:00:00Z" }],
  }, esc);
  assert.doesNotMatch(requests, /<b>Ada|<img/);
  assert.match(requests, /data-talent-status="contacted" data-request-id="r1"/);
  assert.match(requests, /US\$500 – 2,000/);
  const readOnly = renderFoundingSection({ section: "talent-requests", status: null, query: "", page: 1 }, { can_manage: false, rows: [{ id: "r1", status: "new", need: "x", email: "a@b.co" }] }, esc);
  assert.doesNotMatch(readOnly, /data-talent-status/);

  const invites = renderFoundingSection({ section: "beta-invites", page: 1 }, {
    can_manage: true, total: 1,
    rows: [{ id: "i1", code: "ABCDEFGH23", role: "client", max_uses: 5, use_count: 1, state: "active", expires_at: "2026-12-25T10:00:00Z", created_at: "2026-11-25T10:00:00Z", redemptions: [{ name: "New Client", account_role: "client", review_status: "pending", redeemed_at: "2026-11-25T11:00:00Z" }] }],
  }, esc, "https://www.goworkora.com/");
  assert.match(invites, /id="founding-invite-create"/);
  assert.match(invites, /https:\/\/www\.goworkora\.com\/signup\/client\?invite=ABCDEFGH23/);
  assert.match(invites, /data-revoke-invite="i1"/);
  assert.match(invites, /Pending approval/);
});

test("the founding beta migration keeps visitors write-only and guards every new table", async () => {
  const sql = await read("../supabase/migrations/20261125110000_founding_beta.sql");
  assert.match(sql.trim(), /select public\.attach_admin_view_session_guards\(\);$/);
  for (const table of ["talent_requests", "founding_invites", "founding_invite_redemptions"]) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security;`));
    assert.match(sql, new RegExp(`revoke all on public\\.${table} from public, anon, authenticated;`));
  }
  assert.match(sql, /grant execute on function public\.submit_talent_request\([^)]*\) to anon, authenticated;/);
  assert.match(sql, /grant execute on function public\.redeem_founding_invite\(text\) to authenticated;/);
  assert.doesNotMatch(sql, /grant select on public\.(talent_requests|founding_invites)/);
  assert.match(sql, /require_admin_permission\('founding\.manage', true\)/);
  assert.doesNotMatch(sql, /profile_review_status\s*=/, "invites never change profile approval");
});
