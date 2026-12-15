import {
  formatTalentRate,
  talentFiltersFromQuery,
  talentRpcArgs,
} from "../features/talent/workflow.js?v=fl-pages-20261129";
import { formatMoney } from "../features/jobs/workflow.js?v=fl-pages-20261129";
import { safePublicDisplayName, safePublicProfessionalTitle } from "../shared/public-privacy.js?v=20260811";
import { footerGroupsFor, navigationItemsFor } from "../shared/site-chrome.js?v=fl-pages-20261129";
import { bindProcessReel, processDialogMarkup, processStripMarkup } from "./process-reel.js?v=fl-pages-20261129";
import { talentRequestPath } from "../shared/founding-beta.js?v=fl-pages-20261129";
import { themeSwitchMarkup } from "../shared/theme-switch.js?v=theme-switch-20261127";
import { loadClientFeatureFlags } from "../shared/payment-mode.js";
import { bindHeroScene } from "./hero-scene.js?v=hero-scene-20261127";
import { FOOTAGE, ambientVideoMarkup, bindAmbientVideos, bindProductShowcase, productShowcaseMarkup, videoAsset } from "../shared/ambient-video.js?v=fl-pages-20261129";

let activeRoot = null;
let menuCleanup = null;
let revealCleanup = null;
let interactionCleanup = null;
let renderVersion = 0;
let inviteOnlySignups = false;

// While sign-up is invitation only, every sign-up button says what actually happens.
const INVITE_ONLY_LABELS = new Map([
  ["Post a task free", "Join the waitlist"],
  ["Start freelancing", "Join the waitlist"],
  ["Start Freelancing", "Join the waitlist"],
  ["Start Hiring", "Join the waitlist"],
  ["Sign Up", "Join waitlist"],
]);

function applyInviteOnlyLabels(root) {
  if (!inviteOnlySignups) return;
  root.querySelectorAll("a, button").forEach((element) => {
    if (element.children.length) return;
    const next = INVITE_ONLY_LABELS.get(element.textContent.trim());
    if (next) element.textContent = next;
  });
}
const brandLogoUrl = new URL("../assets/brand/goworkora-wordmark-transparent.png", import.meta.url).href;
const brandMarkUrl = new URL("../assets/brand/goworkora-mark-transparent.png", import.meta.url).href;
const marketplaceImageUrl = new URL("../goworkora-hero-marketplace.jpg", import.meta.url).href;

const escapeHtml = (value) => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

const slugify = (value) => String(value || "")
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-|-$/g, "");

const titleCase = (value) => String(value || "")
  .replaceAll("_", " ")
  .replace(/\b\w/g, (letter) => letter.toUpperCase());

const displayDate = (value) => {
  if (!value) return "Open deadline";
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value));
  } catch {
    return "Date available on task";
  }
};

async function ensurePreviewStyles() {
  const existing = document.querySelector("#kinetic-ember-preview-styles");
  if (existing?.dataset.loaded === "true") return;
  if (existing) {
    await new Promise((resolve) => {
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener("error", resolve, { once: true });
    });
    return;
  }
  const link = document.createElement("link");
  link.id = "kinetic-ember-preview-styles";
  link.rel = "stylesheet";
  link.href = new URL("../styles/pages/homepage-preview.css?v=theme-switch-20261127", import.meta.url).href;
  document.head.append(link);
  await new Promise((resolve) => {
    link.addEventListener("load", () => {
      link.dataset.loaded = "true";
      resolve();
    }, { once: true });
    link.addEventListener("error", () => {
      link.dataset.loaded = "true";
      resolve();
    }, { once: true });
  });
}

function routeLink(path, label, className = "") {
  return `<a class="${escapeHtml(className)}" href="${escapeHtml(path)}" data-route="${escapeHtml(path)}">${escapeHtml(label)}</a>`;
}

function publicNavigationLinks(role, authReady) {
  const navigationRole = authReady ? role : "freelancer";
  return navigationItemsFor(navigationRole, false).map(([label, path]) => routeLink(path, label)).join("");
}

function brandMarkup() {
  return `<img class="ke-brand-logo" src="${escapeHtml(brandLogoUrl)}" alt="GoWorkora">`;
}

function brandLink(className = "") {
  return `<a class="ke-brand ${escapeHtml(className)}" href="/" data-route="/" aria-label="GoWorkora home">${brandMarkup()}<span class="ke-brand-compact" aria-hidden="true">${brandMarkMarkup()}<span>GoWorkora</span></span></a>`;
}

function brandMarkMarkup() {
  return `<img src="${escapeHtml(brandMarkUrl)}" alt="" aria-hidden="true">`;
}

// Four-dot glyph used on the round floating menu control.
const MENU_GLYPH = '<i class="ke-menu-glyph" aria-hidden="true"><b></b><b></b><b></b><b></b></i>';

function menuNavigationLinks(role, authReady) {
  const navigationRole = authReady ? role : "freelancer";
  return navigationItemsFor(navigationRole, false)
    .map(([label, path], index) => `<a href="${escapeHtml(path)}" data-route="${escapeHtml(path)}"><span>${String(index + 1).padStart(2, "0")}</span>${escapeHtml(label)}</a>`)
    .join("");
}

function previewHeader({ user, role, authReady }) {
  const dashboardDestination = role === "admin"
    ? "/app/admin"
    : role === "freelancer"
      ? "/app/freelancer"
      : role === "client"
        ? "/app/client"
        : "/app/access-denied";
  const accountActions = !authReady
    ? `<button class="ke-nav-status" type="button" disabled>Checking session…</button>`
    : user
      ? `${routeLink(dashboardDestination, "Dashboard", "ke-button ke-button-coral ke-button-small")}<button class="ke-button ke-button-ghost ke-button-small" type="button" data-ke-signout>Sign out</button>`
      : `${routeLink("/login", "Log In", "ke-nav-login")}${routeLink("/signup", "Sign Up", "ke-button ke-button-coral ke-button-small")}`;
  return `<header class="ke-header">
    <div class="ke-header-inner">
      ${brandLink("ke-brand-dark")}
      <nav class="ke-desktop-nav" aria-label="Primary navigation">
        ${publicNavigationLinks(role, authReady)}
      </nav>
      <div class="ke-header-actions">${themeSwitchMarkup({ compact: true, className: "ke-theme-switch" })}${accountActions}<button class="ke-menu-trigger" type="button" aria-expanded="false" aria-controls="ke-mobile-menu" aria-label="Open menu"><span class="ke-menu-word" aria-hidden="true">Menu</span>${MENU_GLYPH}</button></div>
    </div>
    <div class="ke-mobile-backdrop" data-ke-menu-backdrop hidden></div>
    <nav class="ke-mobile-menu" id="ke-mobile-menu" aria-label="Mobile primary navigation" hidden>
      <div class="ke-mobile-menu-head">${brandLink("ke-brand-light")}<button type="button" data-ke-menu-close aria-label="Close menu"><span aria-hidden="true">Close</span><i aria-hidden="true">×</i></button></div>
      <p class="ke-menu-label" aria-hidden="true">Navigate</p>
      <div class="ke-menu-links">${menuNavigationLinks(role, authReady)}</div>
      <div class="ke-mobile-account">${accountActions}</div>
      ${themeSwitchMarkup({ className: "ke-menu-theme" })}
      <p class="ke-menu-foot" aria-hidden="true"><span>Hire freelancers</span><span>Pay when it’s done</span></p>
    </nav>
  </header>`;
}

function heroDecor() {
  return `<div class="ke-hero-decor" aria-hidden="true">
      <span class="ke-arc"><i></i><i></i></span>
      <span class="ke-cross ke-cross-a">+</span><span class="ke-cross ke-cross-b">+</span><span class="ke-cross ke-cross-c">+</span><span class="ke-cross ke-cross-d">+</span>
    </div>`;
}

function previewHero(role, authReady) {
  return `<section class="ke-hero" aria-labelledby="ke-hero-title">
    <canvas class="ke-hero-scene" data-ke-hero-scene aria-hidden="true"></canvas>
    <div class="ke-shell ke-hero-stage">
      ${heroDecor()}
      <p class="ke-hero-tag"><span>GoWorkora</span><span>Online freelance marketplace</span></p>
      <div class="ke-hero-aside">
        <p class="ke-eyebrow">Hire freelancers online.<br>Pay only for approved work.</p>
        <p class="ke-hero-word" aria-hidden="true">post · hire · track · pay</p>
        ${routeLink("/signup/freelancer", "Start freelancing", "ke-button ke-button-violet")}
      </div>
      <div class="ke-hero-rule" aria-hidden="true">
        <span class="ke-rule-label">01 · Need</span>
        <span class="ke-rule-label">Talent · Tasks · Work</span>
        <span class="ke-rule-label ke-rule-label-end">04 · Outcome</span>
      </div>
      ${processStripMarkup()}
      <div class="ke-hero-main">
        <h1 id="ke-hero-title" class="ke-hero-promise"><span class="ke-hero-small">Hire freelancers.</span><span class="ke-hero-big">See it done.</span></h1>
      </div>
      <div class="ke-hero-closing">
        <p class="ke-hero-lede">GoWorkora is an online marketplace where businesses hire freelancers. AI turns each job into a priced, dated plan, and you pay only for work you approve.</p>
        <div class="ke-hero-actions">
          ${routeLink("/signup/client", "Post a task free", "ke-button ke-button-coral")}
          <button class="ke-button ke-button-violet" type="button" data-ke-usp-jump>See how it works</button>
          ${authReady && role !== "freelancer" ? routeLink("/managed-services", "Explore Managed Services", "ke-text-link") : ""}
        </div>
      </div>
    </div>
    <div class="ke-shell ke-hero-search">
      <form class="ke-market-search" data-ke-market-search>
        <div class="ke-search-tabs" role="tablist" aria-label="Choose what to search">
          <button class="active" type="button" role="tab" aria-selected="true" data-ke-search-mode="talent">I want to hire</button>
          <button type="button" role="tab" aria-selected="false" data-ke-search-mode="jobs">I want to work</button>
        </div>
        <label for="ke-hero-query">What do you need help with?</label>
        <div class="ke-search-control">
          <span aria-hidden="true">⌕</span>
          <input id="ke-hero-query" name="q" type="search" autocomplete="off" placeholder="Search by skill, role or keyword">
          <a class="ke-search-submit" href="/find-talent" data-route="/find-talent" data-ke-search-submit aria-label="Search talent">Search</a>
        </div>
      </form>
      <div class="ke-popular-searches" aria-label="Popular searches">
        <span>Popular</span>
        ${routeLink("/find-talent?q=customer%20support", "Customer support")}
        ${routeLink("/find-talent?q=web%20development", "Web development")}
        ${routeLink("/find-talent?q=virtual%20assistant", "Virtual assistance")}
      </div>
    </div>
  </section>`;
}

const USP_STEPS = [
  {
    key: "plan", label: "01 · Plan", title: "Your brief becomes a plan",
    copy: "The moment you hire, AI reads your task post and drafts the milestones: what gets delivered, for how much and by when. You read the draft and decide whether to use it.",
    mock: `<div class="ke-usp-mock-card"><small>Milestone 1 · due 11 Dec</small><strong>Wireframes for the main screens</strong><b>$600</b></div><ul class="ke-usp-checks"><li>Figma link opens with one frame per screen</li><li>Each frame is named after its screen</li><li>Flow diagram links the screens in order</li></ul>`,
  },
  {
    key: "track", label: "02 · Track", title: "Spot problems before the deadline",
    copy: "The plan becomes a live work board. As the freelancer moves to-dos, you see what's left. A milestone that falls behind is flagged At risk days before it's due, not on the day.",
    mock: `<div class="ke-usp-progress"><span>Overall progress</span><strong>62%</strong><i><b style="width:62%"></b></i></div><ul class="ke-usp-tasks"><li data-state="done">Gather timetables</li><li data-state="done">Draft three layouts</li><li data-state="doing">Accessibility check</li></ul><div class="ke-usp-alert"><b>At risk · Milestone 2</b><span>40% done, due in 2 days. Message the freelancer now.</span></div>`,
  },
  {
    key: "verify", label: "03 · Verify", title: "Check it against what you agreed",
    copy: "Every milestone in the plan comes with a “done means” checklist, agreed before work starts. When work arrives, you tick it off against that list instead of a hunch.",
    mock: `<ul class="ke-usp-checks ke-usp-verified"><li data-ok>Every screen has a full-colour version</li><li data-ok>Prototype opens in the browser</li><li data-ok>Three dispatcher tasks work end to end</li></ul><div class="ke-usp-mock-row"><span>Delivery v2</span><b>All points met · your call</b></div>`,
  },
  {
    key: "pay", label: "04 · Pay", title: "Pay only for approved work",
    copy: "Each milestone is paid into escrow before work starts and released when you approve it. If checked work goes unreviewed for 7 days, it is paid automatically. The money follows the plan, one milestone at a time.",
    mock: `<div class="ke-usp-escrow"><div><small>In escrow</small><strong>$1,200</strong></div><i aria-hidden="true">→</i><div><small>Released on approval</small><strong>$1,080 <span>to freelancer</span></strong></div></div><p class="ke-usp-health">Milestone 1 of 4 · approved</p>`,
  },
];

function whatSection() {
  return `<section class="ke-section ke-what-section" aria-labelledby="ke-what-title"><div class="ke-shell">
    <div class="ke-what-head" data-ke-reveal><p class="ke-kicker">What is GoWorkora?</p><h2 id="ke-what-title" tabindex="-1">A marketplace where businesses hire freelancers, and pay only for work they approve.</h2><p>Need a designer, developer, writer or assistant? Describe the job and choose a freelancer. AI turns the job into a plan with prices and dates. Your payment is held safely and released as you approve each part.</p></div>
    <ol class="ke-what-steps">
      <li class="ke-what-step" data-ke-reveal><span>1</span><h3>Post what you need</h3><p>Write a short description of the job, the skills you need and your budget.</p></li>
      <li class="ke-what-step" data-ke-reveal style="--ke-delay:80ms"><span>2</span><h3>Hire a freelancer</h3><p>Compare proposals and profiles, then hire. AI drafts a plan with milestones, prices and due dates.</p></li>
      <li class="ke-what-step" data-ke-reveal style="--ke-delay:160ms"><span>3</span><h3>Approve and pay</h3><p>Follow progress on a live board. Your money is released only when you approve each milestone.</p></li>
    </ol>
    <div class="ke-what-audience">
      <article class="ke-what-card" data-ke-reveal><small>For businesses</small><h3>I want to hire</h3><p>Get work done without chasing updates or paying upfront for nothing.</p>${routeLink("/signup/client", "Post a task free", "ke-button ke-button-coral")}</article>
      <article class="ke-what-card" data-ke-reveal style="--ke-delay:80ms"><small>For freelancers</small><h3>I want to work</h3><p>Find clients, send proposals, and get paid securely for approved work.</p>${routeLink("/signup/freelancer", "Start freelancing", "ke-button ke-button-violet")}</article>
    </div>
  </div></section>`;
}

function uspSection() {
  return `<section class="ke-section ke-usp-section" aria-labelledby="ke-usp-title"><div class="ke-shell">
    <div class="ke-usp-heading" data-ke-reveal><p class="ke-kicker">Plan · Track · Verify · Pay</p><h2 id="ke-usp-title" tabindex="-1">One AI plan runs the whole project.</h2><p>Most freelance work stays a black box until the deadline. On GoWorkora the plan the AI drafts becomes the work board, the approval checklist and the payment schedule.</p></div>
    <ol class="ke-usp-steps">${USP_STEPS.map((step, index) => `<li class="ke-usp-step" data-usp="${step.key}" data-ke-reveal style="--ke-delay:${index * 90}ms"><span class="ke-usp-label">${step.label}</span><h3>${escapeHtml(step.title)}</h3><p>${escapeHtml(step.copy)}</p><div class="ke-usp-mock" aria-hidden="true">${step.mock}</div></li>`).join("")}</ol>
    <div class="ke-usp-actions" data-ke-reveal>${routeLink("/signup/client", "Post a task free", "ke-button ke-button-coral")}${routeLink("/how-it-works?for=clients", "See the client journey", "ke-text-link")}<small>Works on every fixed-price contract.</small></div>
  </div></section>`;
}

function reelSection() {
  const heroVideo = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ? ""
    : `<video class="ke-hero-video" autoplay muted loop playsinline preload="none" poster="${escapeHtml(videoAsset("team-collaboration", "-poster.webp"))}" aria-hidden="true" tabindex="-1" data-footage-source="${escapeHtml(FOOTAGE["team-collaboration"].credit)}">
        <source src="${escapeHtml(videoAsset("team-collaboration", ".webm"))}" type="video/webm">
        <source src="${escapeHtml(videoAsset("team-collaboration", ".mp4"))}" type="video/mp4">
      </video>`;
  const heroStill = `<img class="ke-hero-still" src="${escapeHtml(videoAsset("team-collaboration", "-poster.webp"))}" alt="" aria-hidden="true" loading="lazy" decoding="async">`;
  return `<section class="ke-section ke-reel-section" aria-label="Marketplace workflow">
    <div class="ke-shell">
      <figure class="ke-reel" data-ke-reveal>
        <div class="ke-hero-media" aria-label="Illustrative GoWorkora marketplace workflow from a business requirement to approved work" data-preview-content="fictional">
          ${heroStill}${heroVideo}
          <div class="ke-hero-media-scrim" aria-hidden="true"></div>
          <div class="ke-media-controls">
            <p class="ke-media-label"><span aria-hidden="true"></span>Remote collaboration in progress</p>
            <button class="ke-scene-toggle" type="button" data-ke-scene-toggle aria-pressed="false"><span aria-hidden="true">Ⅱ</span> Pause scene</button>
          </div>
          <div class="ke-marketplace-story">
            <button class="ke-story-card ke-story-brief is-active" type="button" data-ke-story-card data-step="0" data-title="A clear brief starts the relationship" data-copy="Share the outcome, working style and context that will help a professional understand the real need." aria-pressed="true">
              <small>Business need</small>
              <strong>Healthcare operations support</strong>
              <span>Remote · Contract</span>
            </button>
            <button class="ke-story-card ke-story-match" type="button" data-ke-story-card data-step="1" data-title="Relevant people come into focus" data-copy="Compare public skills, availability and experience without losing the person behind the profile." aria-pressed="false">
              <small>Talent discovery</small>
              <strong>3 professional profiles matched</strong>
              <span>Skills and availability aligned</span>
            </button>
            <button class="ke-story-card ke-story-profile" type="button" data-ke-story-card data-step="2" data-title="A profile becomes a conversation" data-copy="Open the profile, understand the professional’s approach and decide whether the working relationship feels right." aria-pressed="false">
              <small>Professional profile</small>
              <strong>Healthcare Operations Specialist</strong>
              <span>Scheduling · Insurance · Available</span>
            </button>
            <button class="ke-story-card ke-story-success" type="button" data-ke-story-card data-step="3" data-title="Hire, and the plan writes itself" data-copy="Accept a proposal and AI drafts the milestones from your brief, so the work starts with a plan instead of a blank page." aria-pressed="false">
              <small>Hired with a plan</small>
              <strong>AI plan ready</strong>
              <span>4 milestones · checklist for each</span>
            </button>
          </div>
          <div class="ke-story-live" aria-live="polite">
            <div><span>Marketplace workflow · <b data-ke-story-counter>01 / 04</b></span><strong data-ke-story-title>A clear brief starts the relationship</strong></div>
            <p data-ke-story-copy>Share the outcome, working style and context that will help a professional understand the real need.</p>
            <span class="ke-story-progress" aria-hidden="true"><i data-ke-story-progress></i></span>
          </div>
        </div>
        <figcaption class="ke-caption"><span><strong>From brief to an AI plan</strong><small>Illustrative marketplace workflow</small></span><i class="ke-dots" aria-hidden="true"><b></b><b></b><b></b></i></figcaption>
      </figure>
    </div>
  </section>`;
}

const VALUE_ITEMS = [
  ["01", "AI drafts, you decide", "Nothing the AI writes is saved until you choose “Use this plan”. Don't like it? Draft again or plan by hand."],
  ["02", "One plan, both sides", "The milestones you approve become the freelancer's to-do list, so you are never working from different versions."],
  ["03", "Plan the rest any time", "Scope changed or a milestone was cancelled? Ask the AI to plan whatever money is still unplanned."],
  ["04", "Proposals that mean something", "Applying costs freelancers a few Sparks (GoWorkora’s application credits), so you compare a considered shortlist instead of a flood."],
];

function valueSection() {
  return `<section class="ke-section ke-value-section" aria-labelledby="ke-value-title">
    <div class="ke-shell">
      <p class="ke-kicker ke-center">Why GoWorkora</p>
      <h2 id="ke-value-title" class="ke-statement" data-ke-reveal><span>The AI does the planning.</span><span>You make the calls.</span><span>The freelancer does the work.</span><span>Everyone sees the progress.</span></h2>
      <div class="ke-value-grid">${VALUE_ITEMS.map(([number, title, copy], index) => `<article class="ke-value-card" data-ke-reveal style="--ke-delay:${index * 80}ms"><span>${number}</span><h3>${escapeHtml(title)}</h3><p>${escapeHtml(copy)}</p></article>`).join("")}</div>
    </div>
  </section>`;
}

const WORKFLOW_STEPS = ["Questions to settle first", "Milestones", "Prices that add up", "Due dates inside your deadline", "“Done means” checklists", "To-dos with hour estimates"];

function trustStrip() {
  return `<section class="ke-section ke-trust-section" aria-labelledby="ke-trust-title">
    <div class="ke-shell">
      <div class="ke-trust" data-ke-reveal>
        <h2 id="ke-trust-title" class="ke-kicker"><span aria-hidden="true"></span>What's inside every AI plan</h2>
        <ul>${WORKFLOW_STEPS.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ul>
      </div>
    </div>
  </section>`;
}

function humanSection() {
  return `<section class="ke-section ke-human-section" aria-labelledby="ke-human-title">
    <div class="ke-shell">
      <div class="ke-human-frame" data-ke-reveal>
        <figure class="ke-human-photo">
          <div class="ke-human-image">${ambientVideoMarkup("remote-video-call", { className: "ke-human-video", label: "A professional on a video call with a remote team" })}</div>
          <figcaption class="ke-caption"><span><strong>Real people, doing real work.</strong><small>AI plans, people deliver</small></span><a href="${escapeHtml(FOOTAGE["remote-video-call"].source)}" target="_blank" rel="noopener noreferrer">Video · ${escapeHtml(FOOTAGE["remote-video-call"].credit)}</a></figcaption>
        </figure>
        <div class="ke-human-copy">
          <p class="ke-kicker">Where the AI stops</p>
          <h2 id="ke-human-title">AI writes the plan. People do everything else.</h2>
          <p class="ke-human-lede">The AI drafts and suggests. It acts only when you ask, and never moves money without your confirmation. Choosing who to hire, talking it through and deciding when it's done stay between two people.</p>
          <div class="ke-human-perspectives" role="group" aria-label="Choose your GoWorkora perspective">
            <button class="is-active" type="button" aria-pressed="true" data-ke-human-perspective="business" data-prompt="What outcome would make this project meaningful?"><span>For businesses</span><strong>Bring the ambition.</strong><p>Share the outcome, the context and what a great working relationship looks like.</p></button>
            <button type="button" aria-pressed="false" data-ke-human-perspective="professional" data-prompt="What kind of work brings out your best thinking?"><span>For professionals</span><strong>Bring the craft.</strong><p>Show how you think, what you do well and the kind of work where you can thrive.</p></button>
          </div>
          <div class="ke-human-prompt" aria-live="polite"><span><i aria-hidden="true"></i> Conversation starter</span><strong data-ke-human-prompt>What outcome would make this project meaningful?</strong></div>
          <div class="ke-human-actions">
            ${routeLink("/find-talent", "Meet professionals", "ke-human-primary")}
            ${routeLink("/find-work", "Find meaningful work", "ke-human-secondary")}
          </div>
        </div>
      </div>
    </div>
  </section>`;
}

function sectionState(title, copy, actions = "") {
  return `<div class="ke-state"><span aria-hidden="true">↗</span><h3>${escapeHtml(title)}</h3><p>${escapeHtml(copy)}</p>${actions}</div>`;
}

const CATEGORY_OUTCOMES = {
  "software-development": ["Build Digital Products", "Developers, engineers and technical specialists."],
  "design-and-creative": ["Design Standout Experiences", "Designers and creative professionals shaping clear customer experiences."],
  "customer-support": ["Scale Customer Experience", "Support specialists who help customers succeed."],
  "quality-assurance": ["Ship with Confidence", "Quality specialists improving reliability across every release."],
  "virtual-assistance": ["Grow Operations", "Professionals managing daily workflows and priorities."],
  "admin-support": ["Run Smarter Operations", "Administrative specialists keeping work organised and moving."],
  "data-science": ["Turn Data into Decisions", "Analysts and data specialists who find the signal in your numbers."],
  "development-it": ["Build Digital Products", "Developers and IT specialists for web, mobile and infrastructure work."],
  "design-creative": ["Design Standout Experiences", "Designers who shape brands, interfaces and campaigns people remember."],
  "finance-accounting": ["Keep the Books Clear", "Bookkeepers and finance specialists for accurate, on-time records."],
  "healthcare": ["Support Healthcare Teams", "Non-clinical specialists for scheduling, billing and administration."],
  "sales-marketing": ["Grow Your Pipeline", "Marketers and sales specialists who bring in qualified demand."],
  "writing-translation": ["Say It Clearly", "Writers, editors and translators for every audience."],
};

function categoryPresentation(category) {
  return CATEGORY_OUTCOMES[category.slug] || [
    `Hire for ${category.name}`,
    `Browse ${category.name} professionals and open tasks in one place.`,
  ];
}

function categoryCard(category, index) {
  const count = Number(category.jobs || 0);
  const [outcome, description] = categoryPresentation(category);
  const skills = [...new Set(category.skills || [])].slice(0, 4);
  return `<a class="ke-category-card" href="/categories/${escapeHtml(category.slug)}" data-route="/categories/${escapeHtml(category.slug)}" data-ke-reveal style="--ke-delay:${Math.min(index * 70, 350)}ms;--ke-tile:${index % 6}">
    <div class="ke-category-visual" aria-hidden="true"><span class="ke-category-icon">${String(index + 1).padStart(2, "0")}</span><span class="ke-category-ring"></span></div>
    <div class="ke-category-skills" aria-label="Example skills">${skills.length ? skills.map((skill) => `<span>${escapeHtml(skill)}</span>`).join("") : "<span>Explore relevant skills</span>"}</div>
    <div class="ke-category-copy"><h3>${escapeHtml(outcome)}</h3><span class="ke-category-label">${escapeHtml(category.name)}</span><p>${escapeHtml(description)}</p></div>
    <footer><span>${count ? `${count} public ${count === 1 ? "task" : "tasks"}` : "Marketplace category"}</span><b>Explore marketplace <i aria-hidden="true">↗</i></b></footer>
  </a>`;
}

function categoriesSection(data) {
  let content;
  if (data.loading) content = `<div class="ke-category-grid ke-skeleton-grid" aria-label="Loading categories">${Array.from({ length: 6 }, () => "<span></span>").join("")}</div>`;
  else if (data.error) content = sectionState("Categories are temporarily unavailable", "GoWorkora could not load public category data. No private information was requested.", routeLink("/categories", "Open categories", "ke-button ke-button-violet"));
  else if (!data.items.length) content = sectionState("No active categories yet", "Active marketplace categories will appear here as soon as they are available.", routeLink("/categories", "Explore categories", "ke-button ke-button-violet"));
  else content = `<div class="ke-category-grid">${data.items.slice(0, 6).map(categoryCard).join("")}</div>`;
  return `<section class="ke-section ke-categories-section" aria-labelledby="ke-categories-title"><div class="ke-shell">
    <div class="ke-category-stage">
      <div class="ke-category-intro" data-ke-reveal>
        <p class="ke-kicker">Explore the marketplace</p>
        <h2 id="ke-categories-title">Find talent for every kind of work.</h2>
        <p>Design, code, support or bookkeeping: whatever the work, the AI plans it the same way. Start with the field you need.</p>
        ${routeLink("/categories", "Open the talent directory", "ke-category-directory-action ke-button ke-button-violet")}
      </div>
      <figure class="ke-category-media" data-ke-reveal style="--ke-delay:120ms">
        <div class="ke-category-media-frame"><img src="${escapeHtml(marketplaceImageUrl)}" alt="Illustration of professional profile cards in a talent marketplace" loading="lazy" decoding="async"></div>
        <figcaption class="ke-caption"><span><strong>From specialist skills to business results.</strong><small>Explore by outcome · Illustrative view</small></span><i class="ke-dots" aria-hidden="true"><b></b><b></b><b></b></i></figcaption>
      </figure>
    </div>
    ${content}
  </div></section>`;
}

function talentCard(person, index) {
  const name = safePublicDisplayName(person.display_name);
  const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const skills = Array.isArray(person.skill_names) ? person.skill_names.slice(0, 3) : [];
  const publicDetails = skills;
  const experience = person.experience_level ? titleCase(person.experience_level) : "Professional";
  const location = person.public_location || "Location private";
  const timezone = person.timezone || "Timezone available in profile";
  return `<a class="ke-talent-card" href="/find-talent/${escapeHtml(person.profile_slug)}" data-route="/find-talent/${escapeHtml(person.profile_slug)}" data-ke-reveal style="--ke-delay:${Math.min(index * 90, 270)}ms">
    <header><span class="ke-talent-number">${person.is_demo ? "Demo profile" : `Profile ${String(index + 1).padStart(2, "0")}`}</span>${person.availability_status ? `<span class="ke-availability"><i></i>${escapeHtml(titleCase(person.availability_status))}</span>` : ""}</header>
    <div class="ke-talent-identity"><span class="ke-talent-avatar">${person.avatar_url ? `<img src="${escapeHtml(person.avatar_url)}" alt="" loading="lazy" decoding="async">` : escapeHtml(initials)}</span><div><h3>${escapeHtml(name)}</h3><p>${escapeHtml(safePublicProfessionalTitle(person.professional_title, "Professional freelancer"))}</p></div></div>
    ${publicDetails.length ? `<div class="ke-talent-skills">${publicDetails.map((detail) => `<span>${escapeHtml(detail)}</span>`).join("")}</div>` : ""}
    <div class="ke-talent-meta"><span><small>Experience</small><strong>${escapeHtml(experience)}</strong></span><span><small>Location</small><strong>${escapeHtml(location)}</strong></span><span><small>Timezone</small><strong>${escapeHtml(timezone)}</strong></span></div>
    <div class="ke-talent-proof">${Number(person.average_rating) > 0 ? `<span>★ ${Number(person.average_rating).toFixed(1)} average from completed contracts</span>` : "<span>New to GoWorkora</span>"}${Number(person.completed_contracts_count) > 0 ? `<span>${Number(person.completed_contracts_count)} completed ${Number(person.completed_contracts_count) === 1 ? "contract" : "contracts"}</span>` : ""}</div>
    ${person.is_demo ? '<p class="ke-demo-profile-copy">Fictional demonstration profile.</p>' : ""}
    <footer><div><small>Hourly rate</small><strong>${escapeHtml(formatTalentRate(person.hourly_rate_minor, person.currency))}</strong></div><span class="ke-talent-action">View Profile <b aria-hidden="true">↗</b></span></footer>
  </a>`;
}

// Shown instead of empty "featured" grids while the marketplace is filling up.
// GoWorkora is in its founding beta: no counts, profiles or testimonials are
// shown until real members exist.
function launchSection(role) {
  const freelancerCard = role === "client" || role === "admin" ? "" : `<article class="ke-launch-card">
      <span class="ke-launch-label">For freelancers</span>
      <h3>${role === "freelancer" ? "Keep your profile ready" : "Apply as a founding freelancer"}</h3>
      <p>${role === "freelancer" ? "Keep your profile complete and your availability current so clients can find and invite you." : "Create a free profile, claim your 20 free Sparks and apply to tasks as they are posted. Every profile is reviewed before it goes live."}</p>
      ${role === "freelancer" ? routeLink("/app/freelancer", "Open your dashboard", "ke-button ke-button-coral") : routeLink("/signup/freelancer", "Apply as a founding freelancer", "ke-button ke-button-coral")}
    </article>`;
  const clientCard = role === "freelancer" ? "" : `<article class="ke-launch-card ke-launch-card-light">
      <span class="ke-launch-label">For clients</span>
      <h3>Tell us what you need</h3>
      <p>Describe the work and the GoWorkora team will reply by email, or post a task now and get your AI plan the moment you hire.</p>
      ${routeLink(talentRequestPath({ source: "homepage" }), "Tell us what you need", "ke-button ke-button-violet")}
      ${routeLink(role === "client" ? "/app/jobs/new" : "/signup/client?returnTo=/app/jobs/new", "Post a task", "ke-launch-secondary")}
    </article>`;
  return `<section class="ke-section ke-talent-section ke-launch-section" aria-labelledby="ke-talent-title"><div class="ke-shell">
    <div class="ke-launch" data-ke-reveal>
      <div class="ke-launch-copy"><p class="ke-kicker"><span class="ke-live-dot" aria-hidden="true"></span>Founding beta</p><h2 id="ke-talent-title">GoWorkora is in its founding beta.</h2><p>We’re hand-picking the first professionals and clients. Profiles and tasks appear here only once real members join, so this space never shows made-up people or work.</p></div>
      <div class="ke-launch-grid${freelancerCard && clientCard ? "" : " ke-launch-grid-single"}">${freelancerCard}${clientCard}</div>
    </div>
  </div></section>`;
}

function talentSection(data) {
  let content;
  if (data.loading) content = `<div class="ke-talent-grid ke-skeleton-grid" aria-label="Loading public talent">${Array.from({ length: 3 }, () => "<span></span>").join("")}</div>`;
  else if (data.error) content = sectionState("Public talent could not be loaded", "GoWorkora could not retrieve permitted public profiles. Try the full discovery page.", routeLink("/find-talent", "Find Talent", "ke-button ke-button-coral"));
  else if (!data.items.length) return launchSection(data.role);
  else content = `<div class="ke-talent-grid">${data.items.slice(0, 3).map(talentCard).join("")}</div>`;
  return `<section class="ke-section ke-talent-section" aria-labelledby="ke-talent-title"><div class="ke-shell">
    <div class="ke-talent-heading" data-ke-reveal><div><p class="ke-kicker">Featured talent</p><h2 id="ke-talent-title">Hire professionals with the skills you need.</h2></div><p>Review the public details that matter, compare relevant experience and open the full profile when you are ready to go deeper.</p></div>
    <div class="ke-talent-showcase">
      <aside class="ke-talent-promise" data-ke-reveal>
        <span class="ke-talent-promise-label">Build your shortlist</span>
        <div class="ke-talent-orbit" aria-hidden="true">
          <span class="ke-talent-orbit-node ke-talent-orbit-skills" data-label="Skills"></span>
          <span class="ke-talent-orbit-node ke-talent-orbit-experience" data-label="Experience"></span>
          <span class="ke-talent-orbit-node ke-talent-orbit-availability" data-label="Availability"></span>
          <div class="ke-talent-orbit-core">${brandMarkMarkup()}<small>Talent fit</small></div>
        </div>
        <p class="ke-talent-match-legend" aria-label="Compare skills, experience and availability"><span>Skills</span><i>+</i><span>Experience</span><i>+</i><span>Availability</span></p>
        <h3>Professional profiles, clear next steps.</h3>
        <p>Compare the signals that shape a focused shortlist, then continue into talent search.</p>
        ${routeLink("/find-talent", "Browse all talent", "ke-talent-browse-action ke-button ke-button-violet")}
      </aside>
      ${content}
    </div>
  </div></section>`;
}

const CLIENT_STEPS = ["Post a task for free", "Compare proposals", "Hire and use the AI plan", "Approve to release"];
const FREELANCER_STEPS = ["Build your profile", "Apply with Sparks", "Work through the plan", "Get paid on approval"];

function processPath(title, intro, steps, path, accent) {
  return `<article class="ke-process-path ke-process-${accent}" data-ke-reveal><header><span>${escapeHtml(title)}</span><p>${escapeHtml(intro)}</p></header><ol>${steps.map((step, index) => `<li><span>${String(index + 1).padStart(2, "0")}</span><strong>${escapeHtml(step)}</strong><i aria-hidden="true">→</i></li>`).join("")}</ol>${routeLink(path, `Explore the ${title.toLowerCase()} path`, `ke-process-action ke-process-action-${accent}`)}</article>`;
}

function processSection() {
  return `<section class="ke-section ke-process-section" aria-labelledby="ke-process-title"><div class="ke-shell">
    <div class="ke-process-heading" data-ke-reveal><p class="ke-kicker">Two sides, one plan</p><h2 id="ke-process-title">Whichever side you're on, you work from the same plan.</h2><p>Clients get a plan they can check work against. Freelancers get a scope that's written down before they start.</p></div>
    <div class="ke-process-journey" aria-label="A connected marketplace journey" data-ke-reveal style="--ke-delay:100ms"><span>Need</span><i aria-hidden="true"></i><span>Match</span><i aria-hidden="true"></i><span>Work</span><i aria-hidden="true"></i><span>Outcome</span></div>
    <div class="ke-process-grid">${processPath("Clients", "From a task post to work you've checked.", CLIENT_STEPS, "/how-it-works?for=clients", "coral")}${processPath("Freelancers", "From a profile to a clear, paid scope.", FREELANCER_STEPS, "/how-it-works?for=freelancers", "violet")}</div>
  </div></section>`;
}

const PROTECTION_FACTS = [
  { value: 0, prefix: "$", suffix: "", label: "To post a task", copy: "Posting, inviting and messaging are free for clients." },
  { value: 14, prefix: "", suffix: "", label: "Days of AI free", copy: "Every AI feature, free for 14 days. Then Pro is $29 a month, or keep doing it all by hand for free." },
  { value: 10, prefix: "", suffix: "%", label: "Fee on released milestones", copy: "Deducted from the release, never added on top. US$1 minimum." },
  { value: 20, prefix: "", suffix: "", label: "Free Sparks", copy: "Every new freelancer starts with enough for five proposals." },
];

function showcaseSection() {
  return `<section class="ke-section ke-showcase-section" aria-labelledby="ke-showcase-title"><div class="ke-shell">
    <div class="ke-process-heading" data-ke-reveal><p class="ke-kicker">See it in action</p><h2 id="ke-showcase-title">The real product, not a mock-up.</h2><p>Short screen recordings of GoWorkora itself. Pick a step to watch it.</p></div>
    <div data-ke-reveal style="--ke-delay:100ms">${productShowcaseMarkup(["post-a-job", "find-talent", "compare-proposals", "milestones", "messages", "send-proposal"], { label: "Choose a GoWorkora workflow" })}</div>
  </div></section>`;
}

function protectionSection() {
  return `<section class="ke-section ke-protect-section" aria-labelledby="ke-protect-title"><div class="ke-shell">
    <div class="ke-protect" data-ke-reveal>
      <div class="ke-protect-copy"><p class="ke-kicker">The numbers</p><h2 id="ke-protect-title">Four numbers. No small print.</h2><p>No posting fees, and the Free plan covers hiring end to end. GoWorkora earns when a milestone you approved is paid out, and from Pro if you want the AI.</p>
        <div class="ke-protect-actions">${routeLink("/trust-and-safety", "How payments are protected", "ke-button ke-button-violet")}</div></div>
      <dl class="ke-protect-facts">${PROTECTION_FACTS.map((fact) => `<div><dt>${escapeHtml(fact.label)}</dt><dd><span data-ke-count="${fact.value}" data-ke-prefix="${escapeHtml(fact.prefix)}" data-ke-suffix="${escapeHtml(fact.suffix)}">${escapeHtml(`${fact.prefix}${fact.value}${fact.suffix}`)}</span></dd><p>${escapeHtml(fact.copy)}</p></div>`).join("")}</dl>
    </div>
  </div></section>`;
}

// Counts the protection figures up once they scroll into view.
function bindCountUps(root) {
  const counters = [...root.querySelectorAll("[data-ke-count]")];
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (!counters.length || reduceMotion || !("IntersectionObserver" in window)) return () => {};
  const frames = new Set();
  const render = (counter, value) => {
    counter.textContent = `${counter.dataset.kePrefix || ""}${Math.round(value)}${counter.dataset.keSuffix || ""}`;
  };
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      const counter = entry.target;
      const target = Number(counter.dataset.keCount || 0);
      if (!target) continue;
      const start = performance.now();
      const step = (now) => {
        const progress = Math.min(1, (now - start) / 900);
        render(counter, target * (1 - (1 - progress) ** 3));
        if (progress < 1) frames.add(requestAnimationFrame(step));
      };
      render(counter, 0);
      frames.add(requestAnimationFrame(step));
    }
  }, { threshold: 0.6 });
  counters.forEach((counter) => observer.observe(counter));
  return () => {
    observer.disconnect();
    frames.forEach((frame) => cancelAnimationFrame(frame));
    counters.forEach((counter) => render(counter, Number(counter.dataset.keCount || 0)));
  };
}

function jobCompensation(job) {
  if (job.show_budget === false) return "Budget discussed with the client";
  if (job.engagement_type === "hourly") {
    const minimum = formatMoney(job.hourly_min_minor, job.currency);
    const maximum = formatMoney(job.hourly_max_minor ?? job.hourly_min_minor, job.currency);
    return `${minimum} – ${maximum}/hr`;
  }
  const minimum = formatMoney(job.budget_min_minor, job.currency);
  const maximum = formatMoney(job.budget_max_minor ?? job.budget_min_minor, job.currency);
  return `${minimum} – ${maximum}`;
}

function jobCard(job, skillMap, index) {
  const skills = (skillMap[job.id] || []).slice(0, 4);
  const company = job.company_name || "GoWorkora client";
  const location = titleCase(job.location_type || "remote");
  return `<a class="ke-job-card" href="/jobs/${escapeHtml(job.slug)}" data-route="/jobs/${escapeHtml(job.slug)}" data-ke-reveal style="--ke-delay:${Math.min(index * 90, 180)}ms">
    <div class="ke-job-index"><span>${String(index + 1).padStart(2, "0")}</span></div>
    <div class="ke-job-main">
      <header><span>${escapeHtml(job.show_engagement === false ? "Open role" : titleCase(job.engagement_type))}</span><div><strong class="ke-job-status"><i aria-hidden="true"></i>Open opportunity</strong>${job.is_demo ? '<b class="ke-demo-badge">Demo</b>' : ""}</div></header>
      <h3>${escapeHtml(job.title)}</h3>
      <p class="ke-job-company">${escapeHtml(company)} · ${escapeHtml(location)}</p>
      ${job.is_demo ? '<p class="ke-demo-copy">Demonstration opportunity — not a genuine paid task.</p>' : ""}
      <div class="ke-job-skills">${skills.length ? skills.map((skill) => `<span>${escapeHtml(skill)}</span>`).join("") : "<span>Professional skills listed in opportunity</span>"}</div>
    </div>
    <footer><div><small>Budget or rate</small><strong>${escapeHtml(jobCompensation(job))}</strong></div><div><small>Posted</small><span>${escapeHtml(displayDate(job.published_at))}</span></div><div><small>Deadline</small><span>${escapeHtml(displayDate(job.application_deadline))}</span></div><b><span>View Opportunity</span><i aria-hidden="true">↗</i></b></footer>
  </a>`;
}

function jobsSection(data) {
  let content;
  if (data.loading) content = `<div class="ke-job-grid ke-skeleton-grid" aria-label="Loading public tasks">${Array.from({ length: 3 }, () => "<span></span>").join("")}</div>`;
  else if (data.error) content = sectionState("Published tasks could not be loaded", "GoWorkora could not retrieve publicly permitted opportunities.", routeLink("/find-work", "Browse all tasks", "ke-button ke-button-violet"));
  // An empty board is covered by the launch section above, so the jobs block
  // stays out of the page instead of rendering a blank grid.
  else if (!data.items.length) return `<section class="ke-section ke-jobs-section" hidden></section>`;
  else content = `<div class="ke-job-grid">${data.items.slice(0, 3).map((job, index) => jobCard(job, data.skillMap, index)).join("")}</div>`;
  return `<section class="ke-section ke-jobs-section" aria-labelledby="ke-jobs-title"><div class="ke-shell">
    <div class="ke-jobs-heading" data-ke-reveal><div><p class="ke-kicker">Featured tasks</p><h2 id="ke-jobs-title">Find work that fits the way you work.</h2></div><div><p>Browse public opportunities with the engagement details, timing and scope visible before you take the next step.</p>${routeLink("/find-work", "Open the opportunity board", "ke-jobs-board-action ke-button ke-button-violet")}</div></div>
    ${content}
  </div></section>`;
}

function managedSection() {
  const managedVideo = ambientVideoMarkup("team-overhead", { className: "ke-managed-videobox" });
  return `<section class="ke-section ke-managed" aria-labelledby="ke-managed-title"><div class="ke-shell ke-managed-grid" data-ke-reveal>
    <div class="ke-managed-citron"><p class="ke-kicker">GoWorkora Managed Services</p><h2 id="ke-managed-title">Need more than a marketplace?</h2><p>Build a more supported remote workforce around clearly defined roles, responsibilities and outcomes.</p>${routeLink("/managed-services", "Design a managed team", "ke-managed-action ke-button ke-button-violet")}</div>
    <figure class="ke-managed-plum"><div class="ke-managed-media">${managedVideo}<div class="ke-managed-scrim" aria-hidden="true"></div><ul class="ke-managed-content"><li><span><strong>Talent sourcing</strong><small>Find professionals aligned to the role.</small></span></li><li><span><strong>Managed remote professionals</strong><small>Shape a dependable long-term workforce.</small></span></li><li><span><strong>Workforce support</strong><small>Keep expectations and communication clear.</small></span></li><li><span><strong>Operational assistance</strong><small>Support coordination around day-to-day delivery.</small></span></li></ul></div><figcaption class="ke-caption"><span><strong>Remote collaboration in motion</strong><small>A more supported path from hiring need to ongoing work</small></span><i class="ke-dots" aria-hidden="true"><b></b><b></b><b></b></i></figcaption></figure>
  </div></section>`;
}

function finalCta() {
  return `<section class="ke-final-cta" aria-labelledby="ke-final-title"><div class="ke-shell ke-final-inner">
    <span class="ke-arc ke-final-arc" aria-hidden="true"><i></i><i></i></span>
    <div class="ke-final-brand"><p class="ke-kicker">${brandMarkMarkup()}<span>Your next working relationship</span></p><h2 id="ke-final-title"><span>Hire freelancers with a plan.</span><span>Pay when it’s done.</span></h2><p>Describe your task today. Once you hire, your AI plan is a single click away.</p></div>
    <div class="ke-final-actions"><button class="ke-button ke-button-coral" type="button" data-ke-start-hiring>Start Hiring</button>${routeLink("/signup/freelancer", "Start Freelancing", "ke-button ke-button-violet")}</div>
    <div class="ke-final-rule" aria-hidden="true"><span>Talent</span><span>Tasks</span><span>Work</span></div>
  </div></section>`;
}

function previewFooter(role, authReady) {
  const group = (title, links) => `<div><h2>${escapeHtml(title)}</h2>${links.map(([label, path]) => routeLink(path, label)).join("")}</div>`;
  return `<footer class="ke-footer"><div class="ke-shell"><div class="ke-footer-main"><div class="ke-footer-brand">${brandLink("ke-brand-light")}<p>Hire freelancers with a plan.<br>Pay when it’s done.</p></div><nav class="ke-footer-links" aria-label="Footer">
    ${footerGroupsFor(role, authReady).map(([title, links]) => group(title, links)).join("")}
  </nav></div><div class="ke-footer-bottom"><span>© 2026 GoWorkora.</span><span>Hire freelancers with a plan. Pay when it’s done.</span></div></div></footer>`;
}

function initialMarkup(context) {
  return `<div class="ke-preview">
    <div class="ke-ambient" aria-hidden="true"><i></i><i></i><i></i></div>
    ${previewHeader(context)}
    <main>${previewHero(context.role, context.authReady)}${whatSection()}${uspSection()}${reelSection()}${valueSection()}${trustStrip()}${categoriesSection({ loading: true })}${humanSection()}${talentSection({ loading: true })}${processSection()}${showcaseSection()}${protectionSection()}${jobsSection({ loading: true })}${context.authReady && context.role !== "freelancer" ? managedSection() : ""}${finalCta()}</main>
    ${previewFooter(context.role, context.authReady)}
    ${processDialogMarkup()}
  </div>`;
}

async function loadPreviewTalent(supabase, role) {
  const filters = talentFiltersFromQuery("");
  if (role === "client" || role === "admin") {
    return supabase.rpc("search_freelancers", talentRpcArgs(filters, { savedOnly: false }));
  }
  return supabase
    .from("freelancer_public_profiles")
    .select("user_id,profile_slug,display_name,public_location,timezone,professional_title,hourly_rate_minor,currency,experience_level,availability_status,average_rating,completed_contracts_count,is_verified,avatar_path")
    .order("average_rating", { ascending: false })
    .limit(12);
}

async function loadPreviewData(supabase, role) {
  const [talentResult, jobsResult, categoryJobsResult, skillsResult] = await Promise.all([
    loadPreviewTalent(supabase, role),
    supabase.from("jobs").select("*").eq("status", "published").eq("visibility", "public").eq("moderation_status", "visible").order("published_at", { ascending: false }).limit(12),
    supabase.from("jobs").select("category").eq("status", "published").eq("visibility", "public").eq("moderation_status", "visible"),
    supabase.from("skills").select("id,name,slug,category").eq("is_active", true).order("category").order("name"),
  ]);
  const jobs = jobsResult.error ? [] : jobsResult.data || [];
  const talent = talentResult.error ? [] : talentResult.data || [];
  const talentWithAvatars = await Promise.all(talent.map(async (person, index) => {
    if (index > 3 || !person.avatar_path) return person;
    const signed = await supabase.storage.from("profile-avatars").createSignedUrl(person.avatar_path, 3600);
    return { ...person, avatar_url: signed.data?.signedUrl || null };
  }));
  const jobLinksResult = jobs.length
    ? await supabase.from("job_skills").select("job_id,skill_id").in("job_id", jobs.map((job) => job.id))
    : { data: [], error: null };
  const skillNames = new Map((skillsResult.data || []).map((skill) => [skill.id, skill.name]));
  const skillMap = {};
  for (const link of jobLinksResult.data || []) {
    skillMap[link.job_id] ||= [];
    skillMap[link.job_id].push(skillNames.get(link.skill_id) || "Professional skill");
  }
  const categoryMap = new Map();
  if (!skillsResult.error) {
    for (const skill of skillsResult.data || []) {
      const name = skill.category || "Other";
      const item = categoryMap.get(name) || { name, slug: slugify(name), skills: [], jobs: 0 };
      item.skills.push(skill.name);
      categoryMap.set(name, item);
    }
  }
  if (!categoryJobsResult.error) {
    for (const job of categoryJobsResult.data || []) {
      const name = job.category || "Other";
      const item = categoryMap.get(name) || { name, slug: slugify(name), skills: [], jobs: 0 };
      item.jobs += 1;
      categoryMap.set(name, item);
    }
  }
  return {
    categories: {
      items: [...categoryMap.values()].sort((a, b) => (b.jobs - a.jobs) || a.name.localeCompare(b.name)),
      error: Boolean(skillsResult.error && categoryJobsResult.error),
    },
    talent: {
      items: talentWithAvatars,
      error: Boolean(talentResult.error),
    },
    jobs: {
      items: jobs,
      skillMap,
      error: Boolean(jobsResult.error || jobLinksResult.error),
    },
  };
}

function bindMenu(root) {
  const trigger = root.querySelector(".ke-menu-trigger");
  const menu = root.querySelector("#ke-mobile-menu");
  const backdrop = root.querySelector("[data-ke-menu-backdrop]");
  const closeButton = root.querySelector("[data-ke-menu-close]");
  let previousFocus = null;
  const close = (restore = true) => {
    menu.hidden = true;
    backdrop.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-label", "Open menu");
    document.body.classList.remove("ke-menu-open");
    if (restore) previousFocus?.focus();
  };
  const open = () => {
    previousFocus = document.activeElement;
    menu.hidden = false;
    backdrop.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    trigger.setAttribute("aria-label", "Close menu");
    document.body.classList.add("ke-menu-open");
    closeButton.focus();
  };
  const onKeydown = (event) => {
    if (event.key === "Escape" && !menu.hidden) close();
    if (event.key !== "Tab" || menu.hidden) return;
    const focusable = [...menu.querySelectorAll("a,button")].filter((item) => !item.disabled);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  trigger.addEventListener("click", () => menu.hidden ? open() : close());
  closeButton.addEventListener("click", () => close());
  backdrop.addEventListener("click", () => close());
  menu.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => close(false)));
  document.addEventListener("keydown", onKeydown);
  return () => {
    document.removeEventListener("keydown", onKeydown);
    close(false);
  };
}

// Past the hero the floating header condenses to the round logo and the round
// menu control (plus the account actions), so it never sits on top of copy.
function bindHeaderCondense(root) {
  const header = root.querySelector(".ke-header");
  if (!header) return () => {};
  let frame = 0;
  const update = () => {
    frame = 0;
    header.classList.toggle("is-condensed", window.scrollY > 120);
  };
  const onScroll = () => {
    if (!frame) frame = window.requestAnimationFrame(update);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  update();
  return () => {
    window.removeEventListener("scroll", onScroll);
    if (frame) window.cancelAnimationFrame(frame);
  };
}

function bindHeroSearch(root) {
  const form = root.querySelector("[data-ke-market-search]");
  const query = root.querySelector("#ke-hero-query");
  const submit = root.querySelector("[data-ke-search-submit]");
  const modeButtons = [...root.querySelectorAll("[data-ke-search-mode]")];
  if (!form || !query || !submit || !modeButtons.length) return () => {};
  let mode = "talent";
  const updateDestination = () => {
    const base = mode === "jobs" ? "/find-work" : "/find-talent";
    const term = query.value.trim();
    const destination = term ? `${base}?q=${encodeURIComponent(term)}` : base;
    submit.href = destination;
    submit.dataset.route = destination;
    submit.setAttribute("aria-label", mode === "jobs" ? "Search tasks" : "Search talent");
  };
  const chooseMode = (nextMode) => {
    mode = nextMode;
    for (const button of modeButtons) {
      const selected = button.dataset.keSearchMode === mode;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-selected", String(selected));
    }
    query.placeholder = mode === "jobs"
      ? "Search tasks by skill, title or keyword"
      : "Search talent by skill, role or keyword";
    updateDestination();
  };
  const onModeClick = (event) => chooseMode(event.currentTarget.dataset.keSearchMode);
  const onInput = () => updateDestination();
  const onSubmit = (event) => {
    event.preventDefault();
    updateDestination();
    submit.click();
  };
  for (const button of modeButtons) button.addEventListener("click", onModeClick);
  query.addEventListener("input", onInput);
  form.addEventListener("submit", onSubmit);
  updateDestination();
  return () => {
    for (const button of modeButtons) button.removeEventListener("click", onModeClick);
    query.removeEventListener("input", onInput);
    form.removeEventListener("submit", onSubmit);
  };
}

function bindScrollReveals(root) {
  const items = [...root.querySelectorAll("[data-ke-reveal]")];
  if (!items.length) return () => {};
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (reduceMotion || !("IntersectionObserver" in window)) {
    items.forEach((item) => item.classList.add("is-visible"));
    return () => {};
  }
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("is-visible");
      observer.unobserve(entry.target);
    }
  }, { rootMargin: "0px 0px -10% 0px", threshold: 0.08 });
  items.forEach((item) => observer.observe(item));
  return () => observer.disconnect();
}

function bindInteractiveStory(root) {
  const cards = [...root.querySelectorAll("[data-ke-story-card]")];
  const toggle = root.querySelector("[data-ke-scene-toggle]");
  const video = root.querySelector(".ke-hero-video");
  const counter = root.querySelector("[data-ke-story-counter]");
  const title = root.querySelector("[data-ke-story-title]");
  const copy = root.querySelector("[data-ke-story-copy]");
  const progress = root.querySelector("[data-ke-story-progress]");
  const media = root.querySelector(".ke-hero-media");
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (!cards.length) return () => {};

  let activeIndex = 0;
  let timer = null;
  let userPaused = Boolean(reduceMotion);
  const activate = (nextIndex) => {
    activeIndex = (nextIndex + cards.length) % cards.length;
    cards.forEach((card, index) => {
      const selected = index === activeIndex;
      card.classList.toggle("is-active", selected);
      card.setAttribute("aria-pressed", String(selected));
    });
    const activeCard = cards[activeIndex];
    const strip = activeCard.parentElement;
    if (strip && strip.scrollWidth > strip.clientWidth + 4) {
      strip.scrollTo({ left: activeCard.offsetLeft - strip.offsetLeft - 18, behavior: reduceMotion ? "auto" : "smooth" });
    }
    if (counter) counter.textContent = `${String(activeIndex + 1).padStart(2, "0")} / ${String(cards.length).padStart(2, "0")}`;
    if (title) title.textContent = activeCard.dataset.title || "";
    if (copy) copy.textContent = activeCard.dataset.copy || "";
    if (progress) progress.style.setProperty("--ke-story-progress", `${((activeIndex + 1) / cards.length) * 100}%`);
  };
  const stop = () => {
    if (timer) window.clearInterval(timer);
    timer = null;
  };
  const start = () => {
    stop();
    if (userPaused || reduceMotion || media?.contains(document.activeElement) || media?.matches(":hover")) return;
    timer = window.setInterval(() => activate(activeIndex + 1), 4200);
  };
  const updateToggle = () => {
    if (!toggle) return;
    toggle.setAttribute("aria-pressed", String(userPaused));
    toggle.innerHTML = userPaused
      ? '<span aria-hidden="true">▶</span> Play scene'
      : '<span aria-hidden="true">Ⅱ</span> Pause scene';
  };
  const cardHandlers = cards.map((card, index) => {
    const onClick = () => {
      activate(index);
      start();
    };
    const onKeydown = (event) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const direction = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      const nextIndex = (index + direction + cards.length) % cards.length;
      activate(nextIndex);
      cards[nextIndex].focus();
      start();
    };
    card.addEventListener("click", onClick);
    card.addEventListener("keydown", onKeydown);
    return { card, onClick, onKeydown };
  });
  const onToggle = () => {
    userPaused = !userPaused;
    if (userPaused) {
      stop();
      video?.pause();
    } else {
      void video?.play().catch(() => {});
      start();
    }
    updateToggle();
  };
  const onEnter = () => stop();
  const onLeave = () => start();
  toggle?.addEventListener("click", onToggle);
  media?.addEventListener("mouseenter", onEnter);
  media?.addEventListener("mouseleave", onLeave);
  media?.addEventListener("focusin", onEnter);
  media?.addEventListener("focusout", onLeave);
  activate(0);
  updateToggle();
  start();
  return () => {
    stop();
    cardHandlers.forEach(({ card, onClick, onKeydown }) => {
      card.removeEventListener("click", onClick);
      card.removeEventListener("keydown", onKeydown);
    });
    toggle?.removeEventListener("click", onToggle);
    media?.removeEventListener("mouseenter", onEnter);
    media?.removeEventListener("mouseleave", onLeave);
    media?.removeEventListener("focusin", onEnter);
    media?.removeEventListener("focusout", onLeave);
  };
}

function bindHumanPerspectives(root) {
  const buttons = [...root.querySelectorAll("[data-ke-human-perspective]")];
  const prompt = root.querySelector("[data-ke-human-prompt]");
  const primary = root.querySelector(".ke-human-primary");
  const secondary = root.querySelector(".ke-human-secondary");
  if (!buttons.length || !prompt) return () => {};
  const handlers = buttons.map((button) => {
    const onClick = () => {
      buttons.forEach((item) => {
        const selected = item === button;
        item.classList.toggle("is-active", selected);
        item.setAttribute("aria-pressed", String(selected));
      });
      prompt.textContent = button.dataset.prompt || "";
      const businessSelected = button.dataset.keHumanPerspective === "business";
      primary?.classList.toggle("is-emphasized", businessSelected);
      secondary?.classList.toggle("is-emphasized", !businessSelected);
    };
    button.addEventListener("click", onClick);
    return { button, onClick };
  });
  return () => handlers.forEach(({ button, onClick }) => button.removeEventListener("click", onClick));
}

function bindPointerResponse(root) {
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia?.("(pointer: fine)").matches;
  if (reduceMotion || !finePointer) return () => {};
  const interactiveCards = [...root.querySelectorAll(".ke-value-card, .ke-category-card, .ke-talent-card, .ke-job-card")];
  const responsiveMedia = [...root.querySelectorAll(".ke-hero-media, .ke-human-photo")];
  const cardHandlers = interactiveCards.map((card) => {
    const onMove = (event) => {
      const bounds = card.getBoundingClientRect();
      card.style.setProperty("--ke-pointer-x", `${event.clientX - bounds.left}px`);
      card.style.setProperty("--ke-pointer-y", `${event.clientY - bounds.top}px`);
    };
    card.addEventListener("pointermove", onMove);
    return { card, onMove };
  });
  const mediaHandlers = responsiveMedia.map((item) => {
    const onMove = (event) => {
      const bounds = item.getBoundingClientRect();
      const x = ((event.clientX - bounds.left) / bounds.width - 0.5) * 2;
      const y = ((event.clientY - bounds.top) / bounds.height - 0.5) * 2;
      item.style.setProperty("--ke-parallax-x", `${x * 7}px`);
      item.style.setProperty("--ke-parallax-y", `${y * 7}px`);
    };
    const onLeave = () => {
      item.style.setProperty("--ke-parallax-x", "0px");
      item.style.setProperty("--ke-parallax-y", "0px");
    };
    item.addEventListener("pointermove", onMove);
    item.addEventListener("pointerleave", onLeave);
    return { item, onMove, onLeave };
  });
  return () => {
    cardHandlers.forEach(({ card, onMove }) => card.removeEventListener("pointermove", onMove));
    mediaHandlers.forEach(({ item, onMove, onLeave }) => {
      item.removeEventListener("pointermove", onMove);
      item.removeEventListener("pointerleave", onLeave);
    });
  };
}

function refreshScrollReveals(root) {
  revealCleanup?.();
  revealCleanup = bindScrollReveals(root);
}

function refreshInteractiveElements(root) {
  interactionCleanup?.();
  const cleanupStory = bindInteractiveStory(root);
  const cleanupPerspectives = bindHumanPerspectives(root);
  const cleanupPointer = bindPointerResponse(root);
  const cleanupCounts = bindCountUps(root);
  const cleanupVideos = bindAmbientVideos(root);
  const cleanupShowcase = bindProductShowcase(root);
  interactionCleanup = () => {
    cleanupShowcase();
    cleanupVideos();
    cleanupCounts();
    cleanupStory();
    cleanupPerspectives();
    cleanupPointer();
  };
}

function bindPreviewActions(root, { onSignOut, onStartHiring }) {
  root.querySelectorAll("[data-ke-signout]").forEach((button) => button.addEventListener("click", () => void onSignOut()));
  root.querySelector("[data-ke-start-hiring]")?.addEventListener("click", onStartHiring);
  root.querySelector("[data-ke-usp-jump]")?.addEventListener("click", () => {
    const heading = root.querySelector("#ke-usp-title");
    heading?.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    heading?.focus({ preventScroll: true });
  });
  const cleanupMenu = bindMenu(root);
  const cleanupSearch = bindHeroSearch(root);
  const cleanupCondense = bindHeaderCondense(root);
  const cleanupProcessReel = bindProcessReel(root);
  const cleanupHeroScene = bindHeroScene(root);
  refreshScrollReveals(root);
  refreshInteractiveElements(root);
  menuCleanup = () => {
    cleanupHeroScene();
    cleanupProcessReel();
    cleanupCondense();
    cleanupSearch();
    cleanupMenu();
  };
}

export async function renderHomepagePreview({
  root,
  supabase,
  user,
  role,
  authReady,
  onSignOut,
  onStartHiring,
  onBindRoutes,
}) {
  const version = ++renderVersion;
  activeRoot = root;
  await ensurePreviewStyles();
  if (activeRoot !== root || version !== renderVersion) return;
  root.innerHTML = initialMarkup({ user, role, authReady });
  bindPreviewActions(root, { onSignOut, onStartHiring });
  onBindRoutes(root);
  void Promise.resolve(supabase ? loadClientFeatureFlags(supabase) : {}).then((flags) => {
    inviteOnlySignups = flags?.invite_only_signups === true && !user;
    if (activeRoot === root && version === renderVersion) applyInviteOnlyLabels(root);
  }).catch(() => {});
  void loadPreviewData(supabase, role).then((data) => {
    if (activeRoot !== root || version !== renderVersion) return;
    root.querySelector(".ke-categories-section").outerHTML = categoriesSection(data.categories);
    root.querySelector(".ke-talent-section").outerHTML = talentSection({ ...data.talent, role: authReady ? role : null });
    root.querySelector(".ke-jobs-section").outerHTML = jobsSection(data.jobs);
    onBindRoutes(root);
    applyInviteOnlyLabels(root);
    refreshScrollReveals(root);
    refreshInteractiveElements(root);
  }).catch(() => {
    if (activeRoot !== root || version !== renderVersion) return;
    root.querySelector(".ke-categories-section").outerHTML = categoriesSection({ items: [], error: true });
    root.querySelector(".ke-talent-section").outerHTML = talentSection({ items: [], error: true });
    root.querySelector(".ke-jobs-section").outerHTML = jobsSection({ items: [], skillMap: {}, error: true });
    onBindRoutes(root);
    applyInviteOnlyLabels(root);
    refreshScrollReveals(root);
    refreshInteractiveElements(root);
  });
}

export function unmountHomepagePreview() {
  renderVersion += 1;
  menuCleanup?.();
  menuCleanup = null;
  interactionCleanup?.();
  interactionCleanup = null;
  revealCleanup?.();
  revealCleanup = null;
  if (activeRoot) activeRoot.innerHTML = "";
  activeRoot = null;
  document.body.classList.remove("ke-menu-open");
}
