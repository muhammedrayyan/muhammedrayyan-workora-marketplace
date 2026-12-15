// Pure helpers for verify-certification: link parsing, the fetch allow-list,
// issuer response parsing and name matching. No Deno or network APIs, so the
// Node tests import this file directly.

export type Provider = "credly" | "microsoft_learn" | "coursera" | "accredible";

// Issuer JSON is untrusted and loosely shaped; every field read from it is
// type-checked or passed through cleanText/isoDate before use.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted third-party JSON, validated field by field
export type IssuerJson = any;

export type ParsedCredential = {
  provider: Provider;
  credentialId: string;
  canonicalUrl: string;
  username?: string;
  kind?: string;
};

export type IssuerFacts = {
  title: string | null;
  issuer: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  earnerName: string | null;
  revoked?: boolean;
  recipientHash?: { algorithm: string; hash: string; salt: string } | null;
};

export const PROVIDER_LABELS: Record<Provider, string> = {
  credly: "Credly",
  microsoft_learn: "Microsoft Learn",
  coursera: "Coursera",
  accredible: "Accredible",
};

// Hosts a pasted link may use, per provider (exact match, lower case).
export const LINK_HOSTS: Record<Provider, string[]> = {
  credly: ["www.credly.com", "credly.com"],
  microsoft_learn: ["learn.microsoft.com"],
  coursera: ["www.coursera.org", "coursera.org"],
  accredible: ["www.credential.net", "credential.net"],
};

// The only hosts the function ever fetches. Redirects are not followed.
export const FETCH_HOSTS = new Set([
  "api.credly.com",
  "www.credly.com",
  "learn.microsoft.com",
  "www.coursera.org",
  "api.accredible.com",
]);

export class LinkError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseCredentialUrl(raw: unknown): ParsedCredential {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) throw new LinkError("Paste the link to your credential.");
  if (text.length > 2048 || /\s/.test(text)) throw new LinkError("That link is too long or contains spaces.");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new LinkError("That doesn’t look like a web link. Copy the full link from your credential page.");
  }
  if (url.protocol !== "https:") throw new LinkError("Use the secure https:// link to your credential.");
  if (url.username || url.password || url.port) throw new LinkError("That link isn’t a credential page we can check.");
  const host = url.hostname.toLowerCase();
  const provider = (Object.keys(LINK_HOSTS) as Provider[]).find((key) => LINK_HOSTS[key].includes(host));
  if (!provider) {
    throw new LinkError("We can verify links from Credly (including AWS and Google Cloud badges), Microsoft Learn, Coursera and Accredible.");
  }
  const parts = url.pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));

  if (provider === "credly") {
    // /badges/<uuid>, /badges/<uuid>/public_url, /badges/<uuid>/linked_in_profile
    if (parts[0] === "badges" && UUID.test(parts[1] || "")) {
      const id = parts[1].toLowerCase();
      return { provider, credentialId: id, canonicalUrl: `https://www.credly.com/badges/${id}` };
    }
    throw new LinkError("Use the link to one Credly badge, like https://www.credly.com/badges/…");
  }

  if (provider === "microsoft_learn") {
    // /api/credentials/share/<locale>/<user>/<id>  or  [/<locale>]/users/<user>/credentials/<id>
    let username = "", id = "";
    if (parts[0] === "api" && parts[1] === "credentials" && parts[2] === "share" && parts.length >= 6) {
      [username, id] = [parts[4], parts[5]];
    } else {
      const at = parts.indexOf("users");
      if (at >= 0 && at <= 1 && parts[at + 2] === "credentials") [username, id] = [parts[at + 1] || "", parts[at + 3] || ""];
    }
    if (/^[A-Za-z0-9_.-]{1,64}$/.test(username) && /^[0-9a-f]{16}$/i.test(id)) {
      return {
        provider,
        credentialId: id.toUpperCase(),
        username,
        canonicalUrl: `https://learn.microsoft.com/en-us/users/${username}/credentials/${id.toLowerCase()}`,
      };
    }
    throw new LinkError("Use the share link of one Microsoft Learn credential (Profile → Credentials → Share).");
  }

  if (provider === "coursera") {
    // /verify/<code> or /account/accomplishments/<kind>/<code>
    let kind = "", code = "";
    if (parts[0] === "verify" && parts.length === 2) [kind, code] = ["verify", parts[1]];
    else if (parts[0] === "account" && parts[1] === "accomplishments" && parts.length === 4) [kind, code] = [parts[2], parts[3]];
    if (kind === "certificate") kind = "verify";
    if (["verify", "specialization", "professional-cert"].includes(kind) && /^[A-Za-z0-9]{6,24}$/.test(code)) {
      const upper = code.toUpperCase();
      return { provider, kind, credentialId: upper, canonicalUrl: `https://www.coursera.org/account/accomplishments/${kind}/${upper}` };
    }
    throw new LinkError("Use the verify link from your Coursera certificate, like https://www.coursera.org/account/accomplishments/verify/…");
  }

  // Accredible: /<numeric id> or /<uuid>
  const id = parts.length === 1 ? parts[0] : "";
  if (/^[0-9]{1,12}$/.test(id) || UUID.test(id)) {
    const clean = id.toLowerCase();
    return { provider, credentialId: clean, canonicalUrl: `https://www.credential.net/${clean}` };
  }
  throw new LinkError("Use the link to one Accredible credential, like https://www.credential.net/…");
}

// Issuer URLs fetched for a parsed link, in order.
export function issuerRequests(parsed: ParsedCredential): Record<string, string | null> {
  const id = encodeURIComponent(parsed.credentialId);
  switch (parsed.provider) {
    case "credly":
      return {
        assertion: `https://api.credly.com/v1/obi/v2/badge_assertions/${id}`,
        page: `https://www.credly.com/badges/${id}`,
      };
    case "microsoft_learn":
      return {
        credential: `https://learn.microsoft.com/api/credentials/${id}`,
        profile: `https://learn.microsoft.com/api/profiles/${encodeURIComponent(parsed.username || "")}`,
        // Learn share links sometimes carry a numbered alias ("name-1234") of the username.
        profileFallback: /-\d{1,6}$/.test(parsed.username || "")
          ? `https://learn.microsoft.com/api/profiles/${encodeURIComponent((parsed.username || "").replace(/-\d{1,6}$/, ""))}`
          : null,
      };
    case "coursera":
      return { page: parsed.canonicalUrl };
    case "accredible":
      return { credential: `https://api.accredible.com/v1/credential-net/credentials/${id}` };
  }
}

export function fetchAllowed(raw: string) {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && FETCH_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
export function decodeEntities(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) && point > 0 && point < 0x110000 ? String.fromCodePoint(point) : "";
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}

// Plain one-line text from issuer data: entities decoded, tags and control characters removed.
export function cleanText(value: unknown, max = 300): string | null {
  if (typeof value !== "string") return null;
  const text = decodeEntities(value.replace(/<[^>]*>/g, " ")).replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

export function isoDate(value: unknown): string | null {
  if (value == null || value === "") return null;
  const date = typeof value === "number" ? new Date(value) : new Date(String(value));
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getUTCFullYear();
  if (year < 1950 || year > 2200) return null;
  return date.toISOString().slice(0, 10);
}

function metaContent(html: string, property: string) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]*content=["']([^"']*)["']`, "i"))
    || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${escaped}["']`, "i"));
  return match ? decodeEntities(match[1]) : null;
}

// Credly: Open Badges 2.0 assertion + badge class (title, issuer, dates,
// hashed recipient email) and the public badge page (earner name).
export function parseCredly(assertion: IssuerJson, badgeClass: IssuerJson, html: string | null): IssuerFacts {
  if (!assertion || assertion.type !== "Assertion") throw new LinkError("Credly didn’t return this badge.");
  const recipient = assertion.recipient && typeof assertion.recipient === "object" ? assertion.recipient : null;
  const identity = typeof recipient?.identity === "string" ? recipient.identity : "";
  const hashMatch = identity.match(/^(sha256|md5)\$([0-9a-f]+)$/i);
  let earnerName: string | null = null;
  const ogTitle = html ? metaContent(html, "og:title") : null;
  if (ogTitle) {
    // "<Badge> was issued by <Issuer> to <Name>."
    const at = ogTitle.lastIndexOf(" to ");
    if (/ was issued by /.test(ogTitle) && at > 0) earnerName = cleanText(ogTitle.slice(at + 4).replace(/\.\s*$/, ""), 160);
  }
  const issuerName = badgeClass?.issuer && typeof badgeClass.issuer === "object" ? badgeClass.issuer.name : null;
  return {
    title: cleanText(badgeClass?.name),
    issuer: cleanText(issuerName, 200),
    issuedOn: isoDate(assertion.issuedOn),
    expiresOn: isoDate(assertion.expires),
    earnerName,
    revoked: assertion.revoked === true,
    recipientHash: hashMatch && recipient?.hashed !== false
      ? { algorithm: hashMatch[1].toLowerCase(), hash: hashMatch[2].toLowerCase(), salt: typeof recipient?.salt === "string" ? recipient.salt : "" }
      : null,
  };
}

// The badge class link inside a Credly assertion; only api.credly.com is fetched.
export function credlyBadgeClassUrl(assertion: IssuerJson): string | null {
  const value = typeof assertion?.badge === "string" ? assertion.badge : null;
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "api.credly.com" && url.pathname.startsWith("/api/v1/obi/v2/issuers/") ? url.href : null;
  } catch {
    return null;
  }
}

// Microsoft Learn: credential JSON + the public Learn profile it belongs to.
export function parseMicrosoftLearn(credential: IssuerJson, profile: IssuerJson): IssuerFacts {
  if (!credential || typeof credential.title !== "string") throw new LinkError("Microsoft Learn didn’t return this credential.");
  const sameUser = profile && typeof profile.userId === "string" && profile.userId === credential.userId && profile.isPrivate !== true;
  const status = String(credential.credentialStatus || "").toLowerCase();
  return {
    title: cleanText(credential.title),
    issuer: "Microsoft",
    issuedOn: isoDate(credential.awardedOn),
    expiresOn: isoDate(credential.expiresOn ?? credential.expirationDate ?? credential.expiration),
    earnerName: sameUser ? cleanText(profile.displayName, 160) : null,
    revoked: ["revoked", "inactive", "suspended"].includes(status),
  };
}

// Accredible: public credential JSON.
export function parseAccredible(body: IssuerJson): IssuerFacts {
  const data = body?.data ?? body?.credential;
  if (!data || typeof data !== "object" || data.private === true) throw new LinkError("Accredible didn’t return this credential. Check it is public.");
  return {
    title: cleanText(data.name) || cleanText(data.group?.course_name),
    issuer: cleanText(data.issuer?.name, 200),
    issuedOn: isoDate(data.issued_on),
    expiresOn: isoDate(data.expired_on),
    earnerName: cleanText(data.recipient?.name, 160),
    revoked: Boolean(data.revoked_at) || data.approve === false,
  };
}

// Coursera: the public verify page ("Completed by <name>", og:title, grant time).
export function parseCoursera(html: string): IssuerFacts {
  const completed = html.match(/Completed by\s*<strong>([^<]{1,160})<\/strong>/i);
  const ogTitle = metaContent(html, "og:title");
  const description = metaContent(html, "og:description") || metaContent(html, "description") || "";
  if (!completed || !ogTitle) throw new LinkError("Coursera didn’t return this certificate. Check the link and that the certificate is shared.");
  const title = ogTitle.replace(/^(?:Completion|Specialization|Professional)?\s*Certificate for\s+/i, "");
  // "...completion of University of Michigan's "Introduction to HTML5" on Coursera"
  const partner = description.match(/completion of (.+?)['’]s\s+["“]/i)?.[1] || null;
  const granted = html.match(/"grantedAt":\s*(\d{12,14})/);
  return {
    title: cleanText(title),
    issuer: cleanText(partner ? `${partner} via Coursera` : "Coursera", 200),
    issuedOn: granted ? isoDate(Number(granted[1])) : null,
    expiresOn: null,
    earnerName: cleanText(completed[1], 160),
  };
}

function nameTokens(value: unknown) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s'-]/g, " ")
    .replace(/['-]/g, "")
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

// Loose name check: the first and last names of one side both appear in the
// other (so middle names, order and accents don't matter). A one-word name
// must match one word exactly.
export function namesMatch(expected: unknown, actual: unknown) {
  const a = nameTokens(expected), b = nameTokens(actual);
  if (!a.length || !b.length) return false;
  const covers = (x: string[], y: string[]) => {
    if (x.length === 1) return y.includes(x[0]);
    return y.includes(x[0]) && y.includes(x[x.length - 1]);
  };
  return covers(a, b) || covers(b, a);
}

export function anyNameMatches(candidates: unknown[], actual: unknown) {
  return candidates.some((candidate) => namesMatch(candidate, actual));
}

export type Decision = { status: "verified" | "failed"; reason: string | null; matchedBy: string | null };

// Turns issuer facts into a verdict. emailMatches is the Credly hashed-email check.
export function decide(facts: IssuerFacts, names: unknown[], emailMatches = false): Decision {
  if (facts.revoked) return { status: "failed", reason: "The issuer reports this credential as revoked.", matchedBy: null };
  if (!facts.title || !facts.issuer) return { status: "failed", reason: "The issuer page didn’t include the credential details.", matchedBy: null };
  if (emailMatches) return { status: "verified", reason: null, matchedBy: "email" };
  if (!facts.earnerName) {
    return { status: "failed", reason: "The issuer doesn’t show who earned this credential, so we can’t confirm it’s yours. Make the credential (and your issuer profile) public, then try again.", matchedBy: null };
  }
  if (!anyNameMatches(names, facts.earnerName)) {
    return { status: "failed", reason: `This credential was issued to “${facts.earnerName}”, which doesn’t match the name on your GoWorkora profile.`, matchedBy: null };
  }
  return { status: "verified", reason: null, matchedBy: "name" };
}
