import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Node strips the TypeScript types; providers.ts has no Deno or network APIs.
const providers = await import("../supabase/functions/verify-certification/providers.ts");
const {
  credlyBadgeClassUrl, decide, fetchAllowed, issuerRequests, namesMatch, parseAccredible, parseCoursera,
  parseCredentialUrl, parseCredly, parseMicrosoftLearn, cleanText,
} = providers;

// experience.js escapes with a DOM span; a tiny stand-in is enough here.
globalThis.document ??= {
  createElement: () => {
    let text = "";
    return {
      set textContent(value) { text = String(value); },
      get innerHTML() { return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"); },
    };
  },
};
const { certificationDates, certificationLink, certificationList, detectCertificationProvider } =
  await import("../public/goworkora/features/profile/experience.js");

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const migration = await read("../supabase/migrations/20261129120000_freelancer_certifications.sql");
const fn = await read("../supabase/functions/verify-certification/index.ts");
const profile = await read("../public/goworkora/features/profile/experience.js");
const css = await read("../public/goworkora/styles/features/fl-profile.css");

const UUID = "51400459-0d1f-41a7-897e-984816eb5df6";

test("credential links are parsed into a canonical issuer URL", () => {
  assert.deepEqual(parseCredentialUrl(`https://www.credly.com/badges/${UUID.toUpperCase()}/public_url`), {
    provider: "credly", credentialId: UUID, canonicalUrl: `https://www.credly.com/badges/${UUID}`,
  });
  const ms = parseCredentialUrl("https://learn.microsoft.com/api/credentials/share/en-gb/AlexSample-1234/303A9DC233C1825E?sharingId=464139BD4EB8826F");
  assert.equal(ms.provider, "microsoft_learn");
  assert.equal(ms.credentialId, "303A9DC233C1825E");
  assert.equal(ms.username, "AlexSample-1234");
  assert.equal(ms.canonicalUrl, "https://learn.microsoft.com/en-us/users/AlexSample-1234/credentials/303a9dc233c1825e");
  assert.equal(parseCredentialUrl("https://learn.microsoft.com/en-gb/users/alexsample/credentials/2c8d12775cab5295").credentialId, "2C8D12775CAB5295");
  assert.equal(parseCredentialUrl("https://coursera.org/verify/yassfzwd33ls").canonicalUrl, "https://www.coursera.org/account/accomplishments/verify/YASSFZWD33LS");
  assert.equal(parseCredentialUrl("https://www.coursera.org/account/accomplishments/specialization/ABC123XYZ").canonicalUrl, "https://www.coursera.org/account/accomplishments/specialization/ABC123XYZ");
  assert.equal(parseCredentialUrl("https://credential.net/10000005").canonicalUrl, "https://www.credential.net/10000005");
});

test("only https links on the exact issuer hosts are accepted", () => {
  for (const bad of [
    `http://www.credly.com/badges/${UUID}`,
    `https://www.credly.com.evil.example/badges/${UUID}`,
    `https://evilcredly.com/badges/${UUID}`,
    `https://user:pass@www.credly.com/badges/${UUID}`,
    `https://www.credly.com:8443/badges/${UUID}`,
    "https://www.credly.com/badges/not-a-uuid",
    "https://www.credly.com/users/someone",
    "https://learn.microsoft.com/en-us/users/x/credentials/../../api",
    "https://www.coursera.org/learn/html",
    "https://www.credential.net/../../etc/passwd",
    "javascript:alert(1)",
    "ftp://credential.net/1",
    "https://example.com/certificate/1",
    "",
    "https://www.credly.com/badges/ 1",
  ]) {
    assert.throws(() => parseCredentialUrl(bad), providers.LinkError, bad);
  }
});

test("the function fetches only allow-listed issuer API hosts", () => {
  for (const parsed of [
    parseCredentialUrl(`https://www.credly.com/badges/${UUID}`),
    parseCredentialUrl("https://learn.microsoft.com/api/credentials/share/en-gb/AlexSample-1234/303A9DC233C1825E"),
    parseCredentialUrl("https://www.coursera.org/verify/YASSFZWD33LS"),
    parseCredentialUrl("https://www.credential.net/10000005"),
  ]) {
    for (const url of Object.values(issuerRequests(parsed)).filter(Boolean)) assert.ok(fetchAllowed(url), url);
  }
  assert.equal(fetchAllowed("https://169.254.169.254/latest/meta-data"), false);
  assert.equal(fetchAllowed("http://api.credly.com/v1"), false);
  assert.equal(fetchAllowed("https://api.credly.com:444/v1"), false);
  assert.equal(fetchAllowed("https://localhost/"), false);
  assert.equal(credlyBadgeClassUrl({ badge: "https://evil.example/api/v1/obi/v2/issuers/x" }), null);
  assert.match(credlyBadgeClassUrl({ badge: "https://api.credly.com/api/v1/obi/v2/issuers/1/badge_classes/2" }), /^https:\/\/api\.credly\.com\//);
  // The function never follows redirects to another host and caps the body.
  assert.match(fn, /redirect: "manual"/);
  assert.match(fn, /next\.hostname !== new URL\(target\)\.hostname/);
  assert.match(fn, /MAX_RESPONSE_BYTES = 2 \* 1024 \* 1024/);
  assert.match(fn, /FETCH_TIMEOUT_MS = 8_000/);
});

test("issuer responses are parsed from saved fixtures", () => {
  const credly = parseCredly(
    { type: "Assertion", issuedOn: "2020-07-25T00:00:00.000Z", expires: "2026-04-19T00:00:00.000Z", recipient: { type: "email", identity: "sha256$abc123", hashed: true } },
    { name: "AWS Certified Solutions Architect – Associate", issuer: { name: "Amazon Web Services Training and Certification" } },
    '<meta property="og:title" content="AWS Certified Solutions Architect – Associate was issued by Amazon Web Services Training and Certification to Alex Sample.">',
  );
  assert.deepEqual(
    { ...credly },
    {
      title: "AWS Certified Solutions Architect – Associate", issuer: "Amazon Web Services Training and Certification",
      issuedOn: "2020-07-25", expiresOn: "2026-04-19", earnerName: "Alex Sample", revoked: false,
      recipientHash: { algorithm: "sha256", hash: "abc123", salt: "" },
    },
  );

  const credential = { title: "Microsoft Certified: Azure Data Fundamentals", userId: "u-1", awardedOn: "2022-07-19T11:59:30+00:00", credentialStatus: "Active" };
  assert.equal(parseMicrosoftLearn(credential, { userId: "u-1", displayName: "Alex Sample", isPrivate: false }).earnerName, "Alex Sample");
  assert.equal(parseMicrosoftLearn(credential, { userId: "someone-else", displayName: "Alex Sample" }).earnerName, null);
  assert.equal(parseMicrosoftLearn(credential, null).issuedOn, "2022-07-19");
  assert.equal(parseMicrosoftLearn({ ...credential, credentialStatus: "Revoked" }, null).revoked, true);

  const accredible = parseAccredible({ data: { name: "Example Certificate", issued_on: "2014-08-14", expired_on: null, private: false, revoked_at: null, approve: true, recipient: { name: "Jordan Smiths" }, issuer: { name: "Example Provider" } } });
  assert.deepEqual({ ...accredible }, { title: "Example Certificate", issuer: "Example Provider", issuedOn: "2014-08-14", expiresOn: null, earnerName: "Jordan Smiths", revoked: false });
  assert.throws(() => parseAccredible({ data: { private: true } }), providers.LinkError);

  const coursera = parseCoursera(`<meta property="og:title" content="Completion Certificate for Introduction to HTML5"><meta property="og:description" content="This certificate verifies my successful completion of University of Michigan&#x27;s &quot;Introduction to HTML5&quot; on Coursera"><span>Completed by <strong>Alex Sample</strong></span>,"grantedAt":1508984660625}`);
  assert.deepEqual({ ...coursera }, { title: "Introduction to HTML5", issuer: "University of Michigan via Coursera", issuedOn: "2017-10-26", expiresOn: null, earnerName: "Alex Sample" });
  assert.throws(() => parseCoursera("<html><title>Coursera</title></html>"), providers.LinkError);
});

test("issuer text is reduced to plain text", () => {
  assert.equal(cleanText('<img src=x onerror="alert(1)">Cloud &amp; Data\u0000 Expert'), "Cloud & Data Expert");
  assert.equal(cleanText("x".repeat(400)).length, 300);
  assert.equal(cleanText(42), null);
});

test("earner names are compared loosely", () => {
  assert.ok(namesMatch("Priya Raman", "PRIYA RAMAN"));
  assert.ok(namesMatch("Priya Raman", "Priya S. Raman"));
  assert.ok(namesMatch("José Álvarez", "Jose Alvarez"));
  assert.ok(namesMatch("Mary-Jane O'Neil", "Maryjane ONeil"));
  assert.ok(namesMatch("Priya", "Priya Raman"));
  assert.equal(namesMatch("Priya Raman", "Michael Rosack"), false);
  assert.equal(namesMatch("Priya Raman", "Priya Sharma"), false);
  assert.equal(namesMatch("", "Priya Raman"), false);
});

test("verdicts: verified only when the credential is confirmed to be the freelancer's", () => {
  const facts = { title: "Cert", issuer: "Issuer", issuedOn: null, expiresOn: null, earnerName: "Alex Sample" };
  assert.equal(decide(facts, ["Alex Sample"]).status, "verified");
  assert.equal(decide(facts, ["Someone Else"]).status, "failed");
  assert.match(decide(facts, ["Someone Else"]).reason, /issued to “Alex Sample”/);
  assert.equal(decide({ ...facts, earnerName: null }, ["Alex Sample"]).status, "failed");
  assert.equal(decide({ ...facts, earnerName: null }, ["Alex Sample"], true).matchedBy, "email");
  assert.equal(decide({ ...facts, revoked: true }, ["Alex Sample"], true).status, "failed");
  assert.equal(decide({ ...facts, title: null }, ["Alex Sample"]).status, "failed");
});

test("the profile recognises supported links and only links to the issuer's own host", () => {
  assert.equal(detectCertificationProvider(`https://www.credly.com/badges/${UUID}`), "credly");
  assert.equal(detectCertificationProvider("https://learn.microsoft.com/en-us/users/a/credentials/2c8d12775cab5295"), "microsoft_learn");
  assert.equal(detectCertificationProvider("https://www.coursera.org/verify/ABC123"), "coursera");
  assert.equal(detectCertificationProvider("https://credential.net/1"), "accredible");
  assert.equal(detectCertificationProvider("http://credential.net/1"), null);
  assert.equal(detectCertificationProvider("https://credential.net.evil.example/1"), null);
  assert.equal(detectCertificationProvider("javascript:alert(1)"), null);
  assert.equal(certificationLink({ provider: "credly", credential_url: "https://www.credential.net/1" }), null);
  assert.equal(certificationLink({ provider: "accredible", credential_url: "https://www.credential.net/1" }), "https://www.credential.net/1");
  const today = new Date("2026-11-29T00:00:00Z");
  assert.deepEqual(certificationDates({ issued_on: "2025-03-12", expires_on: "2028-03-12" }, today), { expired: false, label: "Issued Mar 2025 · Expires Mar 2028" });
  assert.deepEqual(certificationDates({ issued_on: "2020-07-25", expires_on: "2023-07-25" }, today), { expired: true, label: "Issued Jul 2020 · Expired Jul 2023" });
});

test("certification cards escape issuer text and open the issuer safely", () => {
  const html = certificationList([{
    id: "c1", provider: "credly", credential_url: `https://www.credly.com/badges/${UUID}`, verification_status: "verified",
    title: '"><img src=x onerror=alert(1)>', issuer: "<b>Issuer</b>", issued_on: "2025-03-12", expires_on: null,
  }, {
    id: "c2", provider: "credly", credential_url: "javascript:alert(1)", verification_status: "verified", title: "Bad link", issuer: "X",
  }], { editable: true });
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /aria-label="Move &quot;&gt;&lt;img/);
  assert.match(html, /href="https:\/\/www\.credly\.com\/badges\/[^"]+" target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /javascript:/);
  // Unverified rows are labelled for the owner and never shown publicly.
  const owner = certificationList([{ id: "c3", provider: "coursera", credential_url: "https://www.coursera.org/account/accomplishments/verify/ABC123", verification_status: "failed", title: "Course", reason: "Issued to someone else" }], { owner: true });
  assert.match(owner, /Couldn’t verify · only you can see this/);
  assert.match(owner, /Issued to someone else/);
  assert.match(profile, /\.eq\('verification_status','verified'\)/);
});

test("the overview shows real profile content with an edit link per section", () => {
  for (const id of ["about", "skills", "work", "portfolio", "certifications", "education", "languages"]) {
    assert.match(profile, new RegExp(`overviewSection\\('${id}'`), id);
  }
  assert.match(profile, /PROFILE_EDIT_TARGETS=Object\.freeze\(\{basics:1,expertise:2,skills:2,about:3,rate:3,languages:3,work:4,education:4,portfolio:4,certifications:4,links:4\}\)/);
  assert.match(profile, /id="pe-edit"/);
  assert.match(profile, /Preview public profile/);
  assert.match(profile, /Back to dashboard/);
  assert.match(profile, /supabase\.functions\.invoke\('verify-certification'/);
  assert.match(profile, /supabase\.rpc\('reorder_my_certifications'/);
  assert.match(profile, /supabase\.rpc\('delete_my_certification'/);
  assert.match(profile, /supabase\.rpc\('list_my_certifications'\)/);
  // The old overview repeated status as badges and as rows.
  assert.doesNotMatch(profile, /pe-profile-status-list/);
});

test("the migration keeps verification fields writable by the service role only", () => {
  assert.match(migration, /create table if not exists public\.freelancer_certifications/);
  assert.match(migration, /alter table public\.freelancer_certifications force row level security;/);
  assert.match(migration, /revoke all on public\.freelancer_certifications from public, anon, authenticated;/);
  assert.match(migration, /grant select, insert, update, delete on public\.freelancer_certifications to service_role;/);
  assert.doesNotMatch(migration, /grant[^;]*(insert|update|delete)[^;]*on public\.freelancer_certifications to[^;]*(anon|authenticated)/i);
  const columnGrant = migration.match(/grant select \(([^)]+)\)\s+on public\.freelancer_certifications to anon, authenticated;/);
  assert.ok(columnGrant, "public columns are granted explicitly");
  assert.doesNotMatch(columnGrant[1], /verification_detail/);
  // Public read reuses the existing public-profile rule plus the demo rule of freelancer_public_profiles.
  assert.match(migration, /public\.is_public_profile\(p_user_id\)/);
  assert.match(migration, /not profile\.is_demo or public\.viewer_sees_demo\(\)/);
  assert.match(migration, /verification_status = 'verified' and public\.can_view_freelancer_certifications\(freelancer_user_id\)/);
  assert.match(migration, /as restrictive for select to authenticated/);
  assert.match(migration, /certification_url_allowed\(provider, credential_url\)/);
  assert.match(migration, />= 25 then/);
  assert.match(migration, /on public\.freelancer_certifications \(credential_url\) where verification_status = 'verified'/);
  assert.match(migration, /force row level security;\s*revoke all on public\.freelancer_certification_checks from public, anon, authenticated;/);
  // Every function is security definer (or immutable) with an empty search path, and execute is revoked first.
  const functions = [...migration.matchAll(/create or replace function public\.(\w+)\([^)]*\)[\s\S]*?as \$\$/g)];
  assert.ok(functions.length >= 6);
  for (const [body, name] of functions) {
    assert.match(body, /set search_path = ''/, name);
    assert.match(migration, new RegExp(`revoke all on function public\\.${name}\\(`), name);
  }
  for (const name of ["list_my_certifications", "delete_my_certification", "reorder_my_certifications"]) {
    assert.match(migration, new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated;`));
  }
  // Re-runnable.
  assert.doesNotMatch(migration, /create table public\.|create (unique )?index (?!if not exists)/);
  for (const [, policy] of migration.matchAll(/create policy (\w+) on/g)) assert.match(migration, new RegExp(`drop policy if exists ${policy} on`));
  for (const [, trigger] of migration.matchAll(/create trigger (\w+) /g)) assert.match(migration, new RegExp(`drop trigger if exists ${trigger} on`));
});

test("the function authenticates, rate-limits and refuses admin view sessions", () => {
  assert.match(fn, /authenticatedUser\(request, supabase\)/);
  assert.match(fn, /requirePost\(request\)/);
  assert.match(fn, /data\.role !== "freelancer" \|\| data\.account_status !== "active"/);
  assert.match(fn, /HOURLY_CHECK_LIMIT = 20/);
  assert.match(fn, /\.eq\("freelancer_user_id", user\.id\)/);
  assert.match(fn, /already verified on another GoWorkora account/);
});

test("new profile styles are scoped and include a phone layout", () => {
  assert.match(css, /@media \(max-width: 640px\)/);
  const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const rule of code.match(/^[^@\s}][^{]*\{/gm)) assert.match(rule, /^body /, rule);
  assert.doesNotMatch(css, /#[0-9a-f]{3,6}\b/i, "colours come from Nocturne tokens");
});
