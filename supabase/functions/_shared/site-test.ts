// Website check: when a freelancer delivers a live link, Ora visits it and
// tests it the way an expert reviewer would, for clients who can't judge the
// work themselves. Used by delivery-check-run.ts; the report is stored on
// milestone_delivery_checks.site_test (20261202110000_website_check.sql).
//
// What it does: loads the page (HTTPS, status, time), reads the HTML (title,
// description, phone layout tag, images, forms, placeholder text), follows up
// to 20 links on the same site, and, when PAGESPEED_API_KEY is set, runs
// Google Lighthouse on phone and desktop for speed, accessibility and
// screenshots. It never submits forms or clicks buttons.
//
// Safety: only public http(s) addresses on the standard ports. Every address
// (and every redirect) is resolved and refused if it points at a private,
// loopback, link-local or otherwise reserved network. Responses are capped in
// size and time. No imports, so the pure parts can be unit-tested in Node.

export type SiteTestStatus = "pass" | "warn" | "fail" | "skip";
export type SiteTest = { key: string; label: string; status: SiteTestStatus; detail: string };
export type Scores = { performance: number | null; accessibility: number | null; seo: number | null; best_practices: number | null };
export type PageForm = { action: string; method: string; fields: number; has_submit: boolean };
export type PageFacts = {
  title: string;
  description: string;
  lang: string;
  viewport: boolean;
  h1: string[];
  images: { total: number; missing_alt: number };
  forms: PageForm[];
  internal_links: string[];
  external_links: number;
  mixed_content: number;
  placeholders: { phrase: string; severe: boolean }[];
  noindex: boolean;
  favicon: boolean;
  text_length: number;
  js_only: boolean;
};
export type SiteReport = {
  url: string;
  final_url: string | null;
  tested_at: string;
  reachable: boolean;
  error: string | null;
  status: number | null;
  https: boolean;
  load_ms: number | null;
  bytes: number;
  page: PageFacts | null;
  links: { checked: number; broken: { url: string; status: number | null }[] };
  lighthouse: { mobile: Scores | null; desktop: Scores | null; ran: boolean; error: string | null };
  screenshots: { mobile?: string; desktop?: string };
  tests: SiteTest[];
};

const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 12_000;
const LIGHTHOUSE_TIMEOUT_MS = 45_000;
const MAX_REDIRECTS = 5;
const MAX_LINKS = 20;
const MAX_SCREENSHOT_CHARS = 450_000;
const USER_AGENT = "GoWorkora-DeliveryCheck/1.0 (+https://www.goworkora.com)";

// ---------------------------------------------------------------------------
// Which link to test.
// ---------------------------------------------------------------------------

// Links to files, code or designs: not a website to test (unless marked "Live site:").
const NOT_A_SITE = /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|drive\.google\.com|docs\.google\.com|dropbox\.com|figma\.com|loom\.com|youtube\.com|youtu\.be|vimeo\.com|wetransfer\.com|we\.tl|canva\.com|notion\.so|onedrive\.live\.com|1drv\.ms)$/i;
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const trimUrl = (raw: string) => raw.replace(/[),.;:!?\]}>'"”’]+$/, "");

/** The live link in a submission note: a "Live site:" line first, else the first website link. */
export function deliveryUrl(note: string): string | null {
  const text = String(note || "");
  const marked = text.match(/^\s*live\s+(?:site|link|website|url)\s*:\s*(https?:\/\/\S+)/im);
  if (marked) return normaliseUrl(trimUrl(marked[1]));
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = normaliseUrl(trimUrl(match[0]));
    if (url && !NOT_A_SITE.test(new URL(url).hostname)) return url;
  }
  return null;
}

/** A clean absolute http(s) URL, or null. */
export function normaliseUrl(raw: string): string | null {
  try {
    const url = new URL(String(raw || "").trim());
    if (!["http:", "https:"].includes(url.protocol)) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public addresses only.
// ---------------------------------------------------------------------------

function ipv4Parts(address: string): number[] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const numbers = parts.map((part) => /^\d{1,3}$/.test(part) ? Number(part) : NaN);
  return numbers.every((value) => value >= 0 && value <= 255) ? numbers : null;
}

function publicIpv4([a, b, c]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false; // this network, private, loopback, multicast/reserved
  if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
  if (a === 169 && b === 254) return false; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // protocol assignments, documentation
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

/** Expands an IPv6 address to eight 16-bit groups, or null. */
function ipv6Groups(address: string): number[] | null {
  let text = address.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const v4 = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const parts = ipv4Parts(v4[1]);
    if (!parts) return null;
    text = text.slice(0, -v4[1].length) + `${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.map((group) => parseInt(group, 16));
}

/** True for addresses on the public internet; false for private, loopback, reserved or malformed ones. */
export function isPublicAddress(address: string): boolean {
  const v4 = ipv4Parts(address);
  if (v4) return publicIpv4(v4);
  const g = ipv6Groups(address);
  if (!g) return false;
  const embedded = [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255];
  if (g.slice(0, 6).every((value) => value === 0)) return false; // ::, ::1, IPv4-compatible
  if (g.slice(0, 5).every((value) => value === 0) && g[5] === 0xffff) return publicIpv4(embedded); // IPv4-mapped
  if (g[0] === 0x64 && g[1] === 0xff9b) return publicIpv4(embedded); // NAT64
  if ((g[0] & 0xfe00) === 0xfc00) return false; // unique local
  if ((g[0] & 0xffc0) === 0xfe80) return false; // link-local
  if ((g[0] & 0xff00) === 0xff00) return false; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false; // documentation
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return false; // discard
  if (g[0] === 0x2002) return publicIpv4([g[1] >> 8, g[1] & 255, g[2] >> 8, g[2] & 255]); // 6to4
  return true;
}

/** Why this URL can't be visited, or null when its shape is fine (DNS is checked separately). */
export function urlShapeProblem(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return "That isn't a web address."; }
  if (!["http:", "https:"].includes(url.protocol)) return "Only http and https links can be checked.";
  if (url.username || url.password) return "Links with a username or password can't be checked.";
  if (url.port && !["80", "443"].includes(url.port)) return "Only sites on the standard web ports can be checked.";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return "That isn't a web address.";
  const literal = host.replace(/^\[|\]$/g, "");
  if (ipv4Parts(literal) || literal.includes(":")) return isPublicAddress(literal) ? null : "That address is on a private network.";
  if (!host.includes(".") || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|home\.arpa)$/.test(host)) {
    return "That address is on a private network.";
  }
  return null;
}

type Deps = { fetch: typeof fetch; resolve: (host: string) => Promise<string[]> };

async function denoResolve(host: string): Promise<string[]> {
  const deno = (globalThis as { Deno?: { resolveDns: (name: string, type: "A" | "AAAA") => Promise<string[]> } }).Deno;
  if (!deno) throw new Error("dns_unavailable");
  const [a, aaaa] = await Promise.all([
    deno.resolveDns(host, "A").catch(() => [] as string[]),
    deno.resolveDns(host, "AAAA").catch(() => [] as string[]),
  ]);
  return [...a, ...aaaa];
}

const DEFAULT_DEPS: Deps = { fetch: (...args) => fetch(...args), resolve: denoResolve };

class SiteError extends Error {}

async function assertVisitable(raw: string, deps: Deps) {
  const shape = urlShapeProblem(raw);
  if (shape) throw new SiteError(shape);
  const host = new URL(raw).hostname.replace(/^\[|\]$/g, "");
  if (ipv4Parts(host) || host.includes(":")) return;
  const addresses = await deps.resolve(host);
  if (!addresses.length) throw new SiteError("That site's address doesn't exist (no DNS record).");
  if (addresses.some((address) => !isPublicAddress(address))) throw new SiteError("That address is on a private network.");
}

type Fetched = { url: string; status: number; ms: number; body: string; bytes: number; type: string };

/** GET (or HEAD) with every redirect re-checked, a time limit and a size cap. */
async function safeFetch(start: string, deps: Deps, options: { method?: "GET" | "HEAD"; read?: boolean } = {}): Promise<Fetched> {
  const began = Date.now();
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await assertVisitable(url, deps);
    const response = await deps.fetch(url, {
      method: options.method || "GET",
      redirect: "manual",
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
      await response.body?.cancel();
      url = new URL(response.headers.get("location")!, url).toString();
      continue;
    }
    let body = "";
    let bytes = 0;
    if (options.read && response.body) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      while (bytes < MAX_PAGE_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        bytes += value.length;
      }
      await reader.cancel().catch(() => {});
      const all = new Uint8Array(Math.min(bytes, MAX_PAGE_BYTES));
      let offset = 0;
      for (const chunk of chunks) {
        const part = chunk.subarray(0, all.length - offset);
        all.set(part, offset);
        offset += part.length;
        if (offset >= all.length) break;
      }
      body = new TextDecoder("utf-8", { fatal: false }).decode(all);
    } else {
      await response.body?.cancel();
    }
    return { url, status: response.status, ms: Date.now() - began, body, bytes, type: response.headers.get("content-type") || "" };
  }
  throw new SiteError("The link redirects too many times.");
}

// ---------------------------------------------------------------------------
// Reading the page.
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", "#39": "'" };
const decode = (text: string) => text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi, (whole, name: string) => {
  const key = name.toLowerCase();
  if (key in ENTITIES) return ENTITIES[key];
  if (key.startsWith("#x")) return String.fromCodePoint(parseInt(key.slice(2), 16) || 32);
  if (key.startsWith("#")) return String.fromCodePoint(Number(key.slice(1)) || 32);
  return whole;
});
const squash = (text: string, max = 200) => decode(text).replace(/\s+/g, " ").trim().slice(0, max);

/** Attributes of one tag, lower-cased names. */
export function tagAttributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const inner = tag.replace(/^<\s*[a-zA-Z0-9-]+/, "").replace(/\/?>$/, "");
  for (const match of inner.matchAll(pattern)) {
    const name = match[1].toLowerCase();
    if (!(name in out)) out[name] = decode(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return out;
}

const tags = (html: string, name: string) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "gi"))].map((match) => tagAttributes(match[0]));

// Placeholder text a finished site shouldn't show. Severe ones mean unfinished content.
const PLACEHOLDERS: { pattern: RegExp; phrase: string; severe: boolean }[] = [
  { pattern: /\blorem ipsum\b/i, phrase: "Lorem ipsum", severe: true },
  { pattern: /\bdolor sit amet\b/i, phrase: "dolor sit amet", severe: true },
  { pattern: /\bjust another wordpress site\b/i, phrase: "Just another WordPress site", severe: true },
  { pattern: /\bhello world!/i, phrase: "Hello world!", severe: false },
  { pattern: /\bsample page\b/i, phrase: "Sample Page", severe: false },
  { pattern: /\byour (?:company|business|brand) name\b/i, phrase: "Your company name", severe: true },
  { pattern: /\b(?:insert|add|enter) (?:your )?(?:text|content|title|description) here\b/i, phrase: "…text here", severe: true },
  { pattern: /\bexample@(?:example|email|domain)\.com\b/i, phrase: "example@… email address", severe: true },
  { pattern: /\b(?:123[-. ]456[-. ]7890|\(555\) ?\d{3}-\d{4}|555-0\d{3})\b/, phrase: "a dummy phone number", severe: true },
  { pattern: /\bTODO\b|\bTBD\b|\bFIXME\b/, phrase: "TODO / TBD notes", severe: false },
  { pattern: /\bcoming soon\b/i, phrase: "Coming soon", severe: false },
  { pattern: /\bunder construction\b/i, phrase: "Under construction", severe: false },
];

/** Facts about one HTML page. `text` is the visible text (for Ora, not stored). */
export function parsePage(html: string, pageUrl: string): { facts: PageFacts; text: string } {
  const source = String(html || "");
  const head = (source.match(/<head\b[\s\S]*?<\/head>/i) || [source.slice(0, 20_000)])[0];
  const metas = tags(head, "meta");
  const meta = (name: string) => metas.find((item) => (item.name || item.property || "").toLowerCase() === name)?.content || "";
  const visible = source
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<head\b[\s\S]*?<\/head>/i, " ");
  const text = squash(visible.replace(/<[^>]+>/g, " "), 100_000);
  const page = new URL(pageUrl);

  const internal = new Set<string>();
  let external = 0;
  for (const link of tags(source, "a")) {
    const href = (link.href || "").trim();
    if (!href || /^(#|mailto:|tel:|javascript:|data:|sms:)/i.test(href)) continue;
    let target: URL;
    try { target = new URL(href, page); } catch { continue; }
    if (!["http:", "https:"].includes(target.protocol)) continue;
    target.hash = "";
    if (target.hostname.replace(/^www\./, "") === page.hostname.replace(/^www\./, "")) {
      if (target.toString() !== page.toString()) internal.add(target.toString());
    } else external += 1;
  }

  const images = tags(source, "img");
  const forms = [...source.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form>/gi)].map((match) => {
    const attrs = tagAttributes(match[0].match(/<form\b[^>]*>/i)![0]);
    const body = match[1];
    const fields = (body.match(/<(input|textarea|select)\b/gi) || []).length
      - tags(body, "input").filter((input) => ["hidden", "submit", "button", "image", "reset"].includes((input.type || "").toLowerCase())).length;
    const hasSubmit = /<button\b(?![^>]*type\s*=\s*["']?(?:button|reset))[^>]*>/i.test(body)
      || tags(body, "input").some((input) => ["submit", "image"].includes((input.type || "").toLowerCase()));
    return { action: (attrs.action || "").slice(0, 200), method: (attrs.method || "get").toLowerCase(), fields: Math.max(0, fields), has_submit: hasSubmit };
  });

  const mixed = page.protocol === "https:"
    ? (source.match(/<(?:img|script|iframe|video|audio|source)\b[^>]*\bsrc\s*=\s*["']?http:\/\//gi) || []).length
      + (source.match(/<link\b[^>]*rel\s*=\s*["']?stylesheet[^>]*href\s*=\s*["']?http:\/\//gi) || []).length
    : 0;
  const robots = `${meta("robots")} ${meta("googlebot")}`.toLowerCase();
  const scripts = (source.match(/<script\b/gi) || []).length;
  // A page that builds itself in the browser: an empty app root, or almost no text.
  const emptyRoot = /<div\b[^>]*\bid\s*=\s*["']?(root|app|__next|__nuxt|svelte)\b["']?[^>]*>\s*<\/div>/i.test(source);
  const placeholders = PLACEHOLDERS.filter((item) => item.pattern.test(text)).map(({ phrase, severe }) => ({ phrase, severe }));

  return {
    text,
    facts: {
      title: squash((source.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "", 160),
      description: squash(meta("description") || meta("og:description"), 300),
      lang: (tags(source, "html")[0]?.lang || "").slice(0, 20),
      viewport: /width\s*=\s*device-width/i.test(meta("viewport")),
      h1: [...source.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((match) => squash(match[1].replace(/<[^>]+>/g, " "), 120)).filter(Boolean).slice(0, 5),
      images: { total: images.length, missing_alt: images.filter((image) => !("alt" in image)).length },
      forms: forms.slice(0, 10),
      internal_links: [...internal].slice(0, 200),
      external_links: external,
      mixed_content: mixed,
      placeholders,
      noindex: /\bnoindex\b/.test(robots),
      favicon: tags(head, "link").some((link) => /\bicon\b/i.test(link.rel || "")),
      text_length: text.length,
      js_only: scripts > 0 && (text.length < 80 || (emptyRoot && text.length < 400)),
    },
  };
}

// ---------------------------------------------------------------------------
// Google Lighthouse (PageSpeed Insights API), when a key is set.
// ---------------------------------------------------------------------------

const score = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) : null;
const screenshot = (value: unknown) => {
  const data = String(value || "");
  return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data) && data.length <= MAX_SCREENSHOT_CHARS ? data : undefined;
};

/** Scores and screenshot from one PageSpeed Insights response. */
export function readLighthouse(json: unknown): { scores: Scores; screenshot?: string } | null {
  const result = (json as { lighthouseResult?: { categories?: Record<string, { score?: unknown }>; audits?: Record<string, { details?: { data?: unknown } }> } })?.lighthouseResult;
  if (!result?.categories) return null;
  const categories = result.categories;
  return {
    scores: {
      performance: score(categories.performance?.score),
      accessibility: score(categories.accessibility?.score),
      seo: score(categories.seo?.score),
      best_practices: score(categories["best-practices"]?.score),
    },
    screenshot: screenshot(result.audits?.["final-screenshot"]?.details?.data),
  };
}

async function lighthouse(url: string, strategy: "mobile" | "desktop", key: string, deps: Deps) {
  const query = new URLSearchParams({ url, strategy, key });
  for (const category of ["performance", "accessibility", "seo", "best-practices"]) query.append("category", category);
  const response = await deps.fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${query}`, { signal: AbortSignal.timeout(LIGHTHOUSE_TIMEOUT_MS) });
  const json = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`lighthouse_${response.status}`);
  return readLighthouse(json);
}

// ---------------------------------------------------------------------------
// The checks, in plain English.
// ---------------------------------------------------------------------------

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const shortUrl = (raw: string) => { try { const url = new URL(raw); return `${url.pathname}${url.search}`.slice(0, 60) || "/"; } catch { return raw.slice(0, 60); } };

/** The pass / warn / fail list shown to both sides. "fail" items stop automatic payout. */
export function siteTests(report: Omit<SiteReport, "tests">): SiteTest[] {
  const tests: SiteTest[] = [];
  const add = (key: string, label: string, status: SiteTestStatus, detail: string) => tests.push({ key, label, status, detail });
  if (!report.reachable || !report.status || report.status >= 400) {
    add("loads", "Site opens", "fail", report.error || `The page answered with an error (${report.status}).`);
    return tests;
  }
  const page = report.page;
  const mobile = report.lighthouse.mobile;
  const desktop = report.lighthouse.desktop;
  const seconds = report.load_ms != null ? `${(report.load_ms / 1000).toFixed(1)}s` : "";
  add("loads", "Site opens", "pass", `Opened ${report.final_url && report.final_url !== report.url ? `(redirected to ${shortUrl(report.final_url)}) ` : ""}in ${seconds}.`);
  add("https", "Secure connection (HTTPS)", report.https ? "pass" : "fail", report.https ? "Opens over HTTPS, with the padlock." : "Opens without HTTPS, so browsers show “Not secure”.");

  if (!page) return tests;
  const jsOnly = page.js_only && !mobile;
  const unreadable = "This site builds its pages with JavaScript, so Ora couldn't read it without the browser test.";

  add("mobile", "Works on phones", page.viewport ? "pass" : "fail",
    page.viewport ? `Set up for phone screens${report.screenshots.mobile ? "; see the phone screenshot" : ""}.` : "No phone layout tag, so phones will show a tiny desktop page.");

  if (mobile?.performance != null) {
    const value = mobile.performance;
    add("speed", "Speed on phones", value >= 70 ? "pass" : value >= 30 ? "warn" : "fail", `Google Lighthouse speed score ${value}/100 on a phone${desktop?.performance != null ? ` (${desktop.performance} on desktop)` : ""}.`);
  } else if (report.load_ms != null) {
    add("speed", "Speed", report.load_ms <= 1500 ? "pass" : "warn", `The page arrived in ${seconds}${report.bytes ? ` (${Math.max(1, Math.round(report.bytes / 1024))} KB)` : ""}. Full speed test needs Lighthouse.`);
  }

  if (report.links.broken.length) {
    const list = report.links.broken.slice(0, 3).map((item) => `${shortUrl(item.url)} (${item.status ?? "no answer"})`).join(", ");
    add("links", "No broken links", "fail", `${plural(report.links.broken.length, "link")} of ${report.links.checked} checked ${report.links.broken.length === 1 ? "is" : "are"} broken: ${list}.`);
  } else if (report.links.checked) {
    add("links", "No broken links", "pass", `All ${plural(report.links.checked, "link")} to other pages work.`);
  } else {
    add("links", "No broken links", "skip", jsOnly ? unreadable : "No links to other pages on the home page.");
  }

  const severe = page.placeholders.filter((item) => item.severe);
  if (jsOnly) add("placeholder", "No placeholder text", "skip", unreadable);
  else if (page.placeholders.length) {
    add("placeholder", "No placeholder text", severe.length ? "fail" : "warn", `Found ${page.placeholders.map((item) => `“${item.phrase}”`).join(", ")} on the page.`);
  } else add("placeholder", "No placeholder text", "pass", "No dummy text, sample content or TODO notes found.");

  const missingBasics = [!page.title && "page title", !page.description && "Google description"].filter(Boolean);
  add("basics", "Title and Google description", missingBasics.length ? "warn" : "pass",
    missingBasics.length ? `Missing a ${missingBasics.join(" and a ")}, which hurts how it shows in Google.` : `Title: “${page.title.slice(0, 70)}”.`);
  if (page.noindex) add("indexing", "Visible to Google", "warn", "The page tells Google not to list it (noindex). Fine for a test site, not for launch.");

  if (jsOnly) add("images", "Images have descriptions", "skip", unreadable);
  else if (page.images.total) {
    add("images", "Images have descriptions", page.images.missing_alt ? "warn" : "pass",
      page.images.missing_alt ? `${page.images.missing_alt} of ${plural(page.images.total, "image")} ${page.images.missing_alt === 1 ? "has" : "have"} no description (alt text) for screen readers and Google.` : page.images.total === 1 ? "The image has a description." : `All ${page.images.total} images have descriptions.`);
  }

  if (page.forms.length) {
    const broken = page.forms.filter((form) => !form.has_submit);
    add("forms", "Forms", broken.length ? "warn" : "pass",
      `${plural(page.forms.length, "form")} found${broken.length ? `, ${broken.length} without a send button` : ""}. Ora doesn't send test messages, so submit one yourself to make sure it arrives.`);
  }

  if (mobile?.accessibility != null) {
    add("accessibility", "Easy to use for everyone", mobile.accessibility >= 90 ? "pass" : "warn", `Google Lighthouse accessibility score ${mobile.accessibility}/100.`);
  }
  if (page.mixed_content) add("mixed", "Everything loads securely", "warn", `${plural(page.mixed_content, "file")} load over plain http on a secure page.`);
  return tests;
}

export const siteFailed = (report: Pick<SiteReport, "tests"> | null | undefined) => Boolean(report?.tests?.some((test) => test.status === "fail"));

// ---------------------------------------------------------------------------
// Running it.
// ---------------------------------------------------------------------------

async function checkLinks(urls: string[], deps: Deps) {
  const picked = urls.slice(0, MAX_LINKS);
  const broken: { url: string; status: number | null }[] = [];
  let index = 0;
  const worker = async () => {
    while (index < picked.length) {
      const url = picked[index++];
      try {
        let result = await safeFetch(url, deps, { method: "HEAD" });
        if ([403, 405, 501].includes(result.status)) result = await safeFetch(url, deps, { method: "GET" });
        if (result.status >= 400) broken.push({ url, status: result.status });
      } catch (error) {
        // A link we refuse to visit (private address) isn't "broken"; one that doesn't answer is.
        if (!(error instanceof SiteError && /private network|ports|password/.test(error.message))) broken.push({ url, status: null });
      }
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  return { checked: picked.length, broken };
}

const friendly = (error: unknown) => {
  if (error instanceof SiteError) return error.message;
  const text = String((error as { name?: string; message?: string })?.name === "TimeoutError" ? "timeout" : (error as { message?: string })?.message || error);
  if (/timeout|timed out|aborted/i.test(text)) return "The site didn't answer within 12 seconds.";
  if (/certificate|tls|ssl/i.test(text)) return "The site's security certificate isn't valid.";
  if (/dns|lookup|resolve|not known/i.test(text)) return "That site's address doesn't exist (no DNS record).";
  return "The site couldn't be opened.";
};

/** Visits the link and builds the full report. `text` is the page's visible text, for Ora only. */
export async function testWebsite(raw: string, options: { pagespeedKey?: string; deps?: Partial<Deps> } = {}): Promise<{ report: SiteReport; text: string }> {
  const deps: Deps = { ...DEFAULT_DEPS, ...options.deps };
  const url = normaliseUrl(raw) || raw;
  const base: Omit<SiteReport, "tests"> = {
    url, final_url: null, tested_at: new Date().toISOString(), reachable: false, error: null, status: null, https: false,
    load_ms: null, bytes: 0, page: null, links: { checked: 0, broken: [] },
    lighthouse: { mobile: null, desktop: null, ran: false, error: null }, screenshots: {},
  };
  let text = "";
  try {
    const page = await safeFetch(url, deps, { read: true });
    Object.assign(base, { final_url: page.url, reachable: true, status: page.status, https: page.url.startsWith("https:"), load_ms: page.ms, bytes: page.bytes });
    if (page.status < 400 && (/html|xml/i.test(page.type) || /<html|<!doctype html/i.test(page.body.slice(0, 2000)))) {
      const parsed = parsePage(page.body, page.url);
      base.page = parsed.facts;
      text = parsed.text;
    }
  } catch (error) {
    base.error = friendly(error);
  }

  if (base.reachable && base.status && base.status < 400) {
    const key = options.pagespeedKey?.trim();
    const [links, mobile, desktop] = await Promise.all([
      base.page ? checkLinks(base.page.internal_links, deps) : Promise.resolve({ checked: 0, broken: [] }),
      key ? lighthouse(base.final_url!, "mobile", key, deps).catch((error) => ({ error: String(error?.message || error) })) : Promise.resolve(null),
      key ? lighthouse(base.final_url!, "desktop", key, deps).catch((error) => ({ error: String(error?.message || error) })) : Promise.resolve(null),
    ]);
    base.links = links;
    if (key) {
      base.lighthouse.ran = true;
      for (const [name, result] of [["mobile", mobile], ["desktop", desktop]] as const) {
        if (result && "scores" in result) {
          base.lighthouse[name] = result.scores;
          if (result.screenshot) base.screenshots[name] = result.screenshot;
        } else if (result && "error" in result) base.lighthouse.error = result.error;
      }
    }
  }
  if (base.page) base.page.internal_links = base.page.internal_links.slice(0, 30);
  return { report: { ...base, tests: siteTests(base) }, text };
}

/** The report as plain evidence for Ora's check (the screenshots are sent as images). */
export function siteEvidence(report: SiteReport, text: string): string {
  const lines = [`Link tested: ${report.url}${report.final_url && report.final_url !== report.url ? ` (ended at ${report.final_url})` : ""}`];
  for (const test of report.tests) lines.push(`- ${test.label}: ${test.status.toUpperCase()}. ${test.detail}`);
  const page = report.page;
  if (page) {
    if (page.h1.length) lines.push(`Main headings: ${page.h1.join(" | ")}`);
    if (page.description) lines.push(`Google description: ${page.description}`);
    lines.push(`Links to other pages: ${page.internal_links.slice(0, 15).map(shortUrl).join(", ") || "none"}`);
    if (page.forms.length) lines.push(`Forms: ${page.forms.map((form) => `${form.fields} fields${form.has_submit ? " with a send button" : ", no send button"}`).join("; ")}`);
  }
  const shots = [report.screenshots.mobile && "phone", report.screenshots.desktop && "desktop"].filter(Boolean);
  if (shots.length) lines.push(`Screenshots attached: ${shots.join(" and ")} (from Google Lighthouse).`);
  if (text) lines.push(`Visible text on the page (start):\n${text.slice(0, 5000)}`);
  return lines.join("\n");
}

// Done-means items a website test answers directly (used by the rule-based check).
const CRITERIA_TESTS: { pattern: RegExp; key: string }[] = [
  { pattern: /\b(mobile|phones?|responsive|tablets?)\b/i, key: "mobile" },
  { pattern: /\b(fast|speed|quick(ly)?|performance|load(s|ing)? (in|under|within))\b/i, key: "speed" },
  { pattern: /\b(broken links?|links? work|all links)\b/i, key: "links" },
  { pattern: /\b(https|ssl|secure|padlock)\b/i, key: "https" },
  { pattern: /\b(seo|meta (title|description)|page titles?)\b/i, key: "basics" },
  { pattern: /\b(alt text|accessib\w*)\b/i, key: "accessibility" },
  { pattern: /\b(placeholder|lorem|dummy text|final (copy|content|text))\b/i, key: "placeholder" },
  { pattern: /\b(contact|enquiry|inquiry|booking|sign-?up|newsletter)? ?forms?\b/i, key: "forms" },
  { pattern: /\b(live|online|deployed|launched|published|hosted|goes? live|domain)\b/i, key: "loads" },
];

/** The rule-based status for one done-means item from the website test, or null. */
export function criterionFromSite(criterion: string, report: SiteReport): { status: "met" | "partly_met" | "not_met"; evidence: string } | null {
  const match = CRITERIA_TESTS.find((item) => item.pattern.test(criterion));
  const test = match && (report.tests.find((item) => item.key === match.key) || (match.key === "accessibility" ? report.tests.find((item) => item.key === "images") : undefined));
  if (!test || test.status === "skip") return null;
  const status = test.key === "forms" ? (test.status === "pass" ? "partly_met" : "not_met")
    : test.status === "pass" ? "met" : test.status === "warn" ? "partly_met" : "not_met";
  return { status, evidence: `Website test: ${test.detail}`.slice(0, 160) };
}
