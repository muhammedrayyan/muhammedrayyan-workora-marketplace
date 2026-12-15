# GEO Audit Report: GoWorkora

**Audit Date:** 2 December 2026
**URL:** https://www.goworkora.com
**Business Type:** SaaS marketplace (two-sided: clients and freelancers; pricing plans, sign-up CTAs, AI features)
**Pages Analyzed:** 21 sitemap URLs fetched as a crawler sees them (no JavaScript), 14 key pages also rendered in a browser

---

## Executive Summary

**Overall GEO Score: 21/100 (Critical)**

GoWorkora has good content once a browser runs its JavaScript, but AI crawlers mostly don't run JavaScript, and to them every address on the site returns the same home-page shell: one title, one H1, 478 words. The About page, Fees page, How it works and every blog post are effectively invisible to ChatGPT, Claude, Perplexity and Google's first crawl pass. On top of that there is no structured data, no llms.txt, no canonical links, and no third-party presence yet, so AI systems have nothing to recognise "GoWorkora" as an entity. The fix with the biggest payoff is pre-rendering each public page to real HTML at build time. The site is fast, HTTPS is correct and crawlers are allowed in, so the foundation is sound.

### Score Breakdown

| Category | Score | Weight | Weighted Score |
|---|---|---|---|
| AI Citability | 30/100 | 25% | 7.5 |
| Brand Authority | 5/100 | 20% | 1.0 |
| Content E-E-A-T | 35/100 | 20% | 7.0 |
| Technical GEO | 30/100 | 15% | 4.5 |
| Schema & Structured Data | 0/100 | 10% | 0.0 |
| Platform Optimization | 10/100 | 10% | 1.0 |
| **Overall GEO Score** | | | **21/100** |

---

## Critical Issues (Fix Immediately)

1. **Every page serves the home page's HTML to crawlers (client-side rendering only).**
   `/about`, `/how-it-works`, `/fees`, `/find-talent`, `/managed-services`, `/help`, `/blog` and `/blog/*` all return a byte-identical copy of `/`: title "GoWorkora — Hire with a plan. See it done.", H1 "Hire with a plan. See it done.", 478 words. The real page (for example 962 words on How it works, 768 on Fees) is only drawn by JavaScript.
   *Fix:* pre-render every public route to its own static `index.html` at build time (route-specific `<title>`, meta description, canonical, H1 and full body text), and keep the JavaScript app for interactivity. See "How to fix the rendering" below.

2. **No structured data anywhere.** 0 JSON-LD blocks on any page, even after rendering.
   *Fix:* add Organization + WebSite on every page, plus page-specific schema (list under Schema).

3. **Brand not recognised by AI or search engines.** Searches for "GoWorkora" return similarly named companies (GoWorkaBit, GoWork, go2work) and offer them as corrections; `site:goworkora.com` returns nothing yet. The site launched on 27 November 2026, so this is expected, but it needs deliberate work (see Brand Authority).

## High Priority Issues

4. **Unknown URLs return 200 (soft 404s).** `/this-page-does-not-exist-xyz` returns 200 with the home page. Crawlers can index endless duplicate URLs.
   *Fix:* make CloudFront return a real 404 for paths that aren't app or public routes. The app's own routes (`/app/*`) can keep the fallback.
5. **No llms.txt.** `/llms.txt` and `/llms-full.txt` return 404.
   *Fix:* publish `/llms.txt` with a one-paragraph summary and links to How it works, Fees, Trust and safety, Managed services and the blog (draft below).
6. **No canonical links.** No page declares `<link rel="canonical">`, so duplicates can't be resolved.
7. **Identical title and description on every URL** (as crawlers see them).
8. **No author attribution on blog posts.** The three posts have no named author, credentials or dates in the HTML.

## Medium Priority Issues

9. **Thin blog content.** Posts are about 300 words each (297, 336). AI systems prefer about 800 to 1,500 words with clear question-and-answer sections, numbers and steps.
10. **Few question-format headings.** Only How it works (6) and Managed services (4) have question-style headings. Fees and Help have none, despite answering common questions ("What does GoWorkora charge?", "How does payment protection work?").
11. **Sitemap has no `<lastmod>` dates.**
12. **No HTTP security headers from the server** (HSTS, X-Content-Type-Options, frame protection). The CSP is set only in a `<meta>` tag.
    *Fix:* add a CloudFront response-headers policy. HSTS also counts as a trust signal.
13. **Find Talent renders a stray "Checking your session…" H1** before the real heading. Two H1s and a confusing first heading.

## Low Priority Issues

14. Home page `og:image` exists, but inner pages inherit it. Use per-page Open Graph titles and images after pre-rendering.
15. `cache-control: no-cache` on HTML is fine for freshness. Static assets should use long, immutable cache headers (check after the rendering change).
16. No `Last-Modified` per page. Every route reports the same 27 November date.

---

## Category Deep Dives

### AI Citability (30/100)
**What a crawler sees:** the same 478 words on every URL. Only the home page's hero and section headings are quotable, so no page-specific answer exists for an AI to cite.

**What the content could score once rendered.** The rendered text is good raw material:
- **Fees page (768 words):** concrete, citable facts, such as the 10% fee on released milestones with a $1 minimum, and that nothing is charged while money waits in escrow. Strong candidates for AI answers to "how much does GoWorkora charge".
- **How it works (962 words):** a clear step sequence (post a job → AI plan → track → verify → pay). Perfect for HowTo-style extraction.

**Rewrite suggestions:**
- Open each key page with a 40 to 60 word answer paragraph that stands on its own. For example, on How it works: *"GoWorkora is a freelance marketplace where AI turns a job post into a plan of priced, dated milestones. Clients fund each milestone into escrow, follow progress on a live work board, and pay only when the delivery passes an agreed checklist."*
- Turn existing statements into question headings: "What does GoWorkora charge?", "When is my money released?", "What happens if work isn't delivered?".
- Add specific numbers wherever they're true (fee %, auto-release days, video length limit, response times).

### Brand Authority (5/100)
| Platform | Presence |
|---|---|
| Wikipedia / Wikidata | None |
| LinkedIn company page | Not found |
| Reddit | No mentions |
| YouTube | None (two demo videos now exist locally; publish them) |
| Product Hunt | None |
| G2 / Capterra / Trustpilot | None |
| Press / directories | None |

The name is close to existing brands (GoWorkaBit, GoWork), so AI systems will confuse it until consistent third-party mentions exist. Use the exact name "GoWorkora" with the same one-line description everywhere.

### Content E-E-A-T (35/100)
- **Strengths:**
  - real legal pages (Terms, Privacy, Cookies, Refunds, Acceptable use, Accessibility);
  - a Trust and safety page that explains safeguards, including AI safeguards;
  - a transparent Fees page;
  - an About page.
- **Gaps:**
  - no named founder or team on About;
  - no author bylines or dates on posts;
  - no company details (registered entity, location);
  - no customer stories or numbers;
  - blog posts are short.
- **Experience signals to add:**
  - a short founder note (who you are, why you built it);
  - a worked example (the landing-page story from the demo video works well);
  - real figures once you have them (milestones completed, average review time).

### Technical GEO (30/100)
| Check | Result |
|---|---|
| robots.txt | ✅ Allows all crawlers (GPTBot, ClaudeBot, PerplexityBot included); blocks `/app/` and auth pages correctly |
| Sitemap | ✅ 21 URLs, referenced from robots.txt · ⚠️ no lastmod |
| HTTPS and redirects | ✅ `goworkora.com` and `http://` 301 to `https://www.` |
| Speed | ✅ 0.29 s to first byte, 44 KB HTML (CloudFront) |
| Server-side rendering | ❌ None: identical shell for every route |
| Status codes | ❌ Soft 404s (unknown paths return 200) |
| Canonicals | ❌ Missing |
| llms.txt | ❌ Missing |
| Security headers | ⚠️ Only a CSP meta tag; no HSTS or nosniff headers |

### Schema & Structured Data (0/100)
Nothing present. Recommended JSON-LD:

| Page | Schema |
|---|---|
| All pages | `Organization` (name, url, logo, sameAs: LinkedIn, X, YouTube, Product Hunt once they exist), `WebSite` |
| Home, How it works | `SoftwareApplication` / `WebApplication` (applicationCategory: BusinessApplication, offers: Free / Pro $29 / Team $79) |
| How it works | `HowTo` (the 5 steps) |
| Fees, Help, How it works | `FAQPage` with the real Q&As shown on the page |
| Managed services | `Service` |
| Blog posts | `BlogPosting` with `author` (`Person`), `datePublished`, `dateModified` |
| All inner pages | `BreadcrumbList` |

### Platform Optimization (10/100)
- **Google AI Overviews / Gemini:** need indexed, pre-rendered pages and FAQ/HowTo content. Not indexed yet.
- **ChatGPT search / Bing Copilot:** use Bing's index. Submit the sitemap in **Bing Webmaster Tools** (search-console-mcp can also read Bing once connected).
- **Perplexity:** favours pages with clear, cited facts and recent dates. Needs the rendering fix plus dated posts.
- **Claude:** relies on crawlable HTML and llms.txt.

---

## How to fix the rendering (GoWorkora-specific)
The public site is a static build (`public/goworkora` → `github-pages-dist`) served from S3 + CloudFront, where every path falls back to `index.html`. Recommended approach:
1. **Build-time pre-render:** after the static build, load each public route in a headless browser (the repo already uses Playwright) and save the rendered HTML to `/<route>/index.html`, with route-specific title, description, canonical, Open Graph tags and JSON-LD. The JavaScript app still boots on top, so nothing changes for visitors.
2. **CloudFront:** serve `/<route>/index.html` for known public routes; return a real **404** page for unknown paths; keep the SPA fallback only for `/app/*` and auth routes.
3. **Add `/llms.txt`, `<lastmod>` in the sitemap, and a CloudFront security-headers policy.**

## Quick Wins (Implement This Week)
1. **Publish `/llms.txt`** (draft below). Expected impact: AI assistants get an accurate summary of GoWorkora immediately.
2. **Add Organization + WebSite JSON-LD to `index.html`.** One block, all pages, immediate entity signal.
3. **Submit the sitemap to Google Search Console and Bing Webmaster Tools**, and request indexing for the home, How it works and Fees pages.
4. **Create the LinkedIn company page, an X account and a YouTube channel**, and upload the two demo videos with descriptions that say "GoWorkora — AI-planned freelance marketplace". Add them as `sameAs`.
5. **Fix the stray "Checking your session…" H1** on Find Talent, and add `lastmod` to the sitemap.

## 30-Day Action Plan

### Week 1: Be readable
- [ ] Build-time pre-rendering for all 21 public routes, with unique titles, descriptions and canonicals
- [ ] CloudFront: real 404s for unknown paths; security-headers policy
- [ ] llms.txt; Organization + WebSite JSON-LD

### Week 2: Be understood
- [ ] FAQPage schema on Fees, Help and How it works (with visible Q&A sections)
- [ ] HowTo on How it works; SoftwareApplication with plan offers; BlogPosting with author and dates
- [ ] Founder note and company details on About

### Week 3: Be cited
- [ ] Rewrite the three blog posts to 900+ words with question headings, steps and numbers
- [ ] Two new posts targeting real questions, e.g. "How does milestone escrow work for freelancers?" and "How to check a website a freelancer delivered"
- [ ] Open each key page with a self-contained answer paragraph

### Week 4: Be known
- [ ] Launch on Product Hunt; list on G2, Capterra and relevant directories
- [ ] Publish the demo videos on YouTube; post the launch story on LinkedIn
- [ ] Join two or three Reddit and Indie Hackers discussions where milestone payments or freelancer trust come up (helpful answers, not ads)
- [ ] Re-run `/geo-audit` and compare with `/geo-compare`

---

## Draft `/llms.txt`

```
# GoWorkora

> GoWorkora is a freelance marketplace where AI plans the work. Clients describe what they need; Ora, GoWorkora's AI, turns it into a task post and a plan of priced, dated milestones with a checklist of what "done" means. Clients fund each milestone into escrow, follow progress on a live work board, and pay when the delivery passes the agreed checklist. For websites, GoWorkora opens the delivered site and tests it before payment. All payments are in US dollars.

## Key pages
- [How it works](https://www.goworkora.com/how-it-works): post a task, get an AI plan, track the work, verify, pay
- [Fees and payment protection](https://www.goworkora.com/fees): 10% fee on released milestones ($1 minimum); nothing charged while money waits in escrow
- [Trust and safety](https://www.goworkora.com/trust-and-safety): safeguards in every contract, including the AI
- [Managed services](https://www.goworkora.com/managed-services): staffed and managed remote teams
- [Find talent](https://www.goworkora.com/find-talent) · [Find work](https://www.goworkora.com/find-work)

## Guides
- [Write a clear project brief](https://www.goworkora.com/blog/write-a-clear-project-brief)
- [Review an AI plan before you use it](https://www.goworkora.com/blog/review-an-ai-plan)
- [Catch problems early with the work board](https://www.goworkora.com/blog/catch-problems-early-with-the-work-board)
```

---

## Appendix: Pages Analyzed

| URL | Crawler sees (no JS) | Rendered title | Rendered words | Issues |
|---|---|---|---|---|
| / | Home shell, 478 words | GoWorkora — Hire with a plan. See it done. | 1,639 | No schema, no canonical |
| /about | Home shell | We built a marketplace where AI writes the plan. | 487 | CSR only, no founder/team |
| /how-it-works | Home shell | Post a job. Get an AI plan. Watch it get done. | 962 | CSR only, no HowTo/FAQ schema |
| /find-talent | Home shell | Find Talent | 655 | CSR only, stray H1 |
| /find-work | Home shell | Find Work | 164 | CSR only, thin |
| /managed-services | Home shell | Your operation, staffed and managed. | 784 | CSR only |
| /fees | Home shell | Fees and Payment Protection | 768 | CSR only, no FAQ headings |
| /trust-and-safety | Home shell | Safeguards built into every contract, including the AI. | 658 | CSR only |
| /help | Home shell | How can we help? | 365 | CSR only, thin |
| /blog | Home shell | Get more out of AI-planned work. | 259 | CSR only |
| /blog/review-an-ai-plan | Home shell | Review an AI plan before you use it | 297 | CSR only, thin, no author/date |
| /blog/write-a-clear-project-brief | Home shell | Write a job post the AI can turn into a great plan | 336 | CSR only, thin, no author/date |
| /categories | Home shell | Browse the marketplace by skill. | 248 | CSR only |
| /contact | Home shell | Talk to the GoWorkora team. | 226 | CSR only |
| /this-page-does-not-exist-xyz | Home shell, **200** | — | — | Soft 404 |
| Remaining sitemap URLs (/blog/catch-problems-early-with-the-work-board, /terms, /privacy, /cookies, /refunds, /acceptable-use, /accessibility) | Home shell | — | — | Same CSR issue |

*Fetch notes: `/sitemap_index.xml` timed out (no such file; `/sitemap.xml` is the real sitemap). Brand searches on 2 Dec 2026 found no GoWorkora mentions.*
