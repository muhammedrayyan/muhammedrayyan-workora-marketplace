// Public marketing and support content for GoWorkora's signed-out pages.
// Every figure on these pages is enforced by the product itself:
//   - Platform fee: 10% of each released milestone (US$1 minimum per milestone),
//     deducted from the release. Clients fund exactly the agreed amount.
//   - GoSparks: 20 free on joining, 4 per proposal to a public job, free when
//     invited, packs of 20 / 50 / 100 for US$4 / US$8 / US$13.
// Never add customer names, ratings, testimonials or adoption numbers here.

import { prefersReducedMotion, tweenNumber } from "./public-motion.js";
import { FOOTAGE, ambientVideoMarkup, productClip } from "../shared/ambient-video.js?v=site-video-20261125";

export const PLATFORM_FEE_BASIS_POINTS = 1000;
export const MINIMUM_PLATFORM_FEE_MINOR = 100;
export const GOSPARK_WELCOME_GRANT = 20;
export const GOSPARK_PROPOSAL_COST = 4;
export const GOSPARK_PACKS = Object.freeze([
  Object.freeze({ code: "spark-20", name: "Starter", credits: 20, amountMinor: 400, note: "Five proposals to public jobs." }),
  Object.freeze({ code: "spark-50", name: "Momentum", credits: 50, amountMinor: 800, note: "Twelve proposals, with sparks to spare." }),
  Object.freeze({ code: "spark-100", name: "Opportunity", credits: 100, amountMinor: 1300, note: "Twenty-five proposals for an active search." }),
]);

/** Platform fee in minor units for a released milestone of `amountMinor`. */
export function platformFeeMinor(amountMinor) {
  const amount = Math.max(0, Math.round(Number(amountMinor) || 0));
  if (!amount) return 0;
  return Math.min(amount, Math.max(MINIMUM_PLATFORM_FEE_MINOR, Math.floor((amount * PLATFORM_FEE_BASIS_POINTS) / 10000)));
}

export function formatUsd(minor, { cents = true } = {}) {
  const value = Number(minor || 0) / 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  }).format(value);
}

export function escape(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

// ---------------------------------------------------------------------------
// Small building blocks shared by the public pages.
// ---------------------------------------------------------------------------

export function link(path, label, className = "") {
  return `<a${className ? ` class="${escape(className)}"` : ""} href="${escape(path)}" data-route="${escape(path)}">${label}</a>`;
}

export function sectionHead(label, title, intro = "", id = "") {
  return `<header class="pp-head nx-reveal">
    <span class="pp-label">${escape(label)}</span>
    <h2${id ? ` id="${escape(id)}"` : ""}>${escape(title)}</h2>
    ${intro ? `<p>${escape(intro)}</p>` : ""}
  </header>`;
}

export function faq(items, { openFirst = false } = {}) {
  return `<div class="pp-faq" data-nx-stagger>${items.map(([question, answer], index) => `<details class="nx-reveal"${openFirst && index === 0 ? " open" : ""}>
      <summary><span>${escape(question)}</span><i aria-hidden="true"></i></summary>
      <div class="pp-faq-body"><p>${escape(answer)}</p></div>
    </details>`).join("")}</div>`;
}

function numbered(index) {
  return String(index + 1).padStart(2, "0");
}

export function cardGrid(items, { columns = 3, className = "" } = {}) {
  return `<div class="pp-grid pp-grid-${columns} ${escape(className)}" data-nx-stagger>${items.map((item, index) => `<article class="pp-card nx-reveal">
      <span class="pp-card-index">${escape(item.index || numbered(index))}</span>
      <h3>${escape(item.title)}</h3>
      <p>${escape(item.copy)}</p>
      ${item.path ? link(item.path, `${escape(item.action || "Learn more")} <b aria-hidden="true">→</b>`, "pp-card-link") : ""}
    </article>`).join("")}</div>`;
}

function steps(items) {
  return `<ol class="pp-steps" data-nx-stagger>${items.map((item, index) => `<li class="nx-reveal">
      <span class="pp-step-index">${numbered(index)}</span>
      <div><h3>${escape(item.title)}</h3><p>${escape(item.copy)}</p>${item.detail ? `<small>${escape(item.detail)}</small>` : ""}</div>
    </li>`).join("")}</ol>`;
}

export function ctaBand({ label, title, copy, actions }) {
  return `<section class="pp-cta nx-reveal" aria-label="${escape(label)}">
    <div><span class="pp-label">${escape(label)}</span><h2>${escape(title)}</h2><p>${escape(copy)}</p></div>
    <div class="pp-cta-actions">${actions.map(([labelText, path], index) => link(path, `${escape(labelText)}${index === 0 ? ' <b aria-hidden="true">↗</b>' : ""}`, `btn ${index === 0 ? "btn-lime" : "btn-outline"}`)).join("")}</div>
  </section>`;
}

function page(eyebrow, title, intro, body, description = intro) {
  return { eyebrow, title, intro, body, actions: [], description };
}

// ---------------------------------------------------------------------------
// Escrow lifecycle and fee calculator (used on How it works and Pricing).
// ---------------------------------------------------------------------------

const ESCROW_STAGES = [
  ["Agree", "Client and freelancer agree the scope, price and milestones in a contract."],
  ["Fund", "The client funds the next milestone through Stripe before work starts."],
  ["Deliver", "The freelancer submits the work against that milestone."],
  ["Approve", "The client reviews it, then approves or asks for specific changes."],
  ["Release", "Approval releases the payment to the freelancer, less the 10% fee."],
];

export function escrowTrack() {
  return `<div class="pp-escrow nx-reveal" role="group" aria-label="How a milestone payment moves">
    <span class="pp-escrow-rail" aria-hidden="true"><i></i></span>
    <ol data-nx-stagger>${ESCROW_STAGES.map(([title, copy], index) => `<li class="nx-reveal">
        <span class="pp-escrow-dot" aria-hidden="true">${numbered(index)}</span>
        <h3>${escape(title)}</h3>
        <p>${escape(copy)}</p>
      </li>`).join("")}</ol>
  </div>`;
}

export function feeCalculator() {
  const defaultMinor = 100000;
  const fee = platformFeeMinor(defaultMinor);
  return `<section class="pp-calc nx-reveal" aria-labelledby="pp-calc-title" data-pp-fee-calculator>
    <div class="pp-calc-input">
      <span class="pp-label">Fee calculator</span>
      <h3 id="pp-calc-title">See exactly what each side pays and receives.</h3>
      <label for="pp-calc-amount">Milestone amount (USD)</label>
      <div class="pp-calc-field"><span aria-hidden="true">$</span><input id="pp-calc-amount" type="number" inputmode="decimal" min="1" max="1000000" step="1" value="${defaultMinor / 100}" data-pp-calc-amount></div>
      <div class="pp-calc-presets" role="group" aria-label="Example milestone amounts">${[250, 1000, 5000].map((amount) => `<button type="button" data-pp-calc-preset="${amount}"${amount === 1000 ? ' aria-pressed="true"' : ' aria-pressed="false"'}>${formatUsd(amount * 100, { cents: false })}</button>`).join("")}</div>
    </div>
    <dl class="pp-calc-output" aria-live="polite">
      <div><dt>Client funds</dt><dd data-pp-calc-client>${formatUsd(defaultMinor)}</dd><small>The agreed milestone amount. Nothing is added on top.</small></div>
      <div><dt>GoWorkora fee (10%)</dt><dd data-pp-calc-fee>${formatUsd(fee)}</dd><small>Deducted only when the milestone is released.</small></div>
      <div class="is-total"><dt>Freelancer receives</dt><dd data-pp-calc-net>${formatUsd(defaultMinor - fee)}</dd><small>Paid out through Stripe to the freelancer's connected account.</small></div>
    </dl>
  </section>`;
}

function bindFeeCalculator(root) {
  const calculator = root.querySelector("[data-pp-fee-calculator]");
  if (!calculator) return;
  const input = calculator.querySelector("[data-pp-calc-amount]");
  const client = calculator.querySelector("[data-pp-calc-client]");
  const feeOutput = calculator.querySelector("[data-pp-calc-fee]");
  const net = calculator.querySelector("[data-pp-calc-net]");
  const presets = [...calculator.querySelectorAll("[data-pp-calc-preset]")];
  const money = (minor) => formatUsd(Math.round(minor));
  const update = () => {
    const raw = Number.parseFloat(input.value);
    const amountMinor = Number.isFinite(raw) && raw > 0 ? Math.min(Math.round(raw * 100), 100000000) : 0;
    const fee = platformFeeMinor(amountMinor);
    tweenNumber(client, amountMinor, money);
    tweenNumber(feeOutput, fee, money);
    tweenNumber(net, amountMinor - fee, money);
    presets.forEach((button) => button.setAttribute("aria-pressed", String(Number(button.dataset.ppCalcPreset) * 100 === amountMinor)));
  };
  [client, feeOutput, net].forEach((element) => { element.dataset.nxValue = String(Math.round(Number(element.textContent.replace(/[^0-9.]/g, "")) * 100)); });
  input.addEventListener("input", update);
  presets.forEach((button) => button.addEventListener("click", () => {
    input.value = button.dataset.ppCalcPreset;
    update();
  }));
}

function gosparkPacks() {
  return `<div class="pp-packs" data-nx-stagger>${GOSPARK_PACKS.map((pack) => `<article class="pp-pack nx-reveal">
      <span class="pp-label">${escape(pack.name)}</span>
      <strong>${pack.credits}<small>GoSparks</small></strong>
      <b>${formatUsd(pack.amountMinor, { cents: false })}</b>
      <p>${escape(pack.note)}</p>
      <small class="pp-pack-unit">${formatUsd(Math.round(pack.amountMinor / pack.credits))} per GoSpark</small>
    </article>`).join("")}</div>`;
}

// ---------------------------------------------------------------------------
// How it works — the single canonical explainer for clients and freelancers.
// /how-it-works/clients and /how-it-works/freelancers redirect here.
// ---------------------------------------------------------------------------

const CLIENT_STEPS = [
  { title: "Post a job for free", copy: "Describe the outcome, the skills you need, a budget or hourly range and when you need it. Drafts stay private until you publish.", detail: "Or browse public profiles and invite someone directly." },
  { title: "Compare proposals", copy: "Freelancers send private proposals with their approach, price and timing. Compare them side by side and message the people on your shortlist.", detail: "Only you and the freelancer can see a proposal." },
  { title: "Get a plan drafted for you", copy: "When you hire, GoWorkora's AI turns your job post into milestones, each with an amount, a due date, the tasks behind it and a “done means” checklist you can check the work against. Review it, adjust it, then save it.", detail: "Nothing is saved until you choose to use the plan." },
  { title: "Fund, then watch it move", copy: "Pay the milestone into escrow through Stripe so the freelancer can start. A live work board shows every task as it moves, how much is left and whether the milestone is on track.", detail: "You see progress as it happens, not at the deadline." },
  { title: "Check it, then release", copy: "Review each delivery against the milestone's “done means” checklist. Approve it to release payment, or request changes with specific feedback. Then leave an honest review.", detail: "Nothing is released without your approval." },
];

const FREELANCER_STEPS = [
  { title: "Build a credible profile", copy: "Add a focused title, your skills, rate, availability and work you are allowed to share. A complete profile appears in talent search.", detail: "Creating a profile is free." },
  { title: "Find the right jobs", copy: "Search public jobs by skill, budget and engagement type, and save the ones worth a closer look.", detail: "Clients can also invite you to apply." },
  { title: "Send a proposal with GoSparks", copy: `Each proposal to a public job uses ${GOSPARK_PROPOSAL_COST} GoSparks. You start with ${GOSPARK_WELCOME_GRANT} free, and replying to a client's invitation costs nothing.`, detail: "Fewer, better proposals win more work." },
  { title: "Work against funded milestones", copy: "Once hired, the client funds each milestone into escrow before you begin, so you never start unpaid work on trust alone.", detail: "Submit deliverables against the milestone they belong to." },
  { title: "Get paid on approval", copy: "When the client approves a milestone, payment is released to your Stripe account, less GoWorkora's 10% fee.", detail: "Completed contracts and reviews build your public record." },
];

const PROTECTIONS = [
  { title: "Milestone escrow", copy: "Clients fund each milestone before work starts. Money moves to the freelancer only after the client approves the work." },
  { title: "Private by default", copy: "Proposals, contract messages and files are visible only to the people on that job or contract." },
  { title: "Secure sign-in", copy: "Sign in with a one-time email code, or add a password in Security settings. Passwords found in known data breaches are refused, and administrators also use two-step verification." },
  { title: "Disputes with a human review", copy: "If a milestone cannot be resolved between you, open a dispute and the GoWorkora team reviews the contract record." },
  { title: "Moderated marketplace", copy: "Unsafe messages, jobs and profiles can be reported, and GoWorkora moderators can hide content and restrict accounts that break the rules." },
  { title: "Reviews from real contracts", copy: "Ratings come only from completed contracts, so a profile's reputation reflects work actually done on GoWorkora." },
];

const AUDIENCE_CLIPS = { clients: ["post-a-job", "compare-proposals"], freelancers: ["send-proposal", "messages"] };

function audiencePanel(key, label, title, intro, list, actions) {
  return `<section class="pp-audience-panel" id="pp-panel-${key}" role="tabpanel" aria-labelledby="pp-tab-${key}" data-pp-panel="${key}">
    <div class="pp-audience">
    <div class="pp-audience-intro">
      <span class="pp-label">${escape(label)}</span>
      <h2>${escape(title)}</h2>
      <p>${escape(intro)}</p>
      <div class="pp-inline-actions">${actions.map(([text, path], index) => link(path, `${escape(text)}${index === 0 ? ' <b aria-hidden="true">↗</b>' : ""}`, `btn ${index === 0 ? "btn-lime" : "btn-outline"}`)).join("")}</div>
    </div>
    ${steps(list)}
    </div>
    <div class="pp-clip-pair">${AUDIENCE_CLIPS[key].map((name) => productClip(name)).join("")}</div>
  </section>`;
}

export function howItWorksPage(search = "") {
  const requested = new URLSearchParams(search).get("for");
  const active = requested === "freelancers" ? "freelancers" : "clients";
  const tab = (key, text) => `<button class="pp-tab" id="pp-tab-${key}" type="button" role="tab" aria-controls="pp-panel-${key}" aria-selected="${key === active}" tabindex="${key === active ? "0" : "-1"}" data-pp-tab="${key}">${escape(text)}</button>`;
  const clientPanel = audiencePanel("clients", "For clients", "Hire with the payment protected from day one.", "Post a job, compare proposals and pay milestone by milestone. You decide when work is accepted, and only then is money released.", CLIENT_STEPS, [["Post a job", "/signup/client?returnTo=/app/jobs/new"], ["Browse talent", "/find-talent"]]);
  const freelancerPanel = audiencePanel("freelancers", "For freelancers", "Win work, then start knowing the money is there.", "Build a profile, apply with GoSparks and work against milestones the client has already funded. Approval releases your payment.", FREELANCER_STEPS, [["Create your profile", "/signup/freelancer"], ["Browse jobs", "/find-work"]]);
  return page(
    "How GoWorkora works",
    "Agree the work. Fund it safely. Release it when it’s right.",
    "GoWorkora is a freelance marketplace built around milestones. Clients fund each milestone into escrow before work starts, and freelancers are paid as soon as the work is approved.",
    `<div class="pp-page pp-how">
      <div class="pp-tabs nx-reveal" role="tablist" aria-label="Choose your side of the marketplace">${tab("clients", "I want to hire")}${tab("freelancers", "I want to work")}<span class="pp-tab-indicator" aria-hidden="true"></span></div>
      <div class="pp-audiences" data-pp-active="${active}">
        ${clientPanel.replace('data-pp-panel="clients"', `data-pp-panel="clients"${active === "clients" ? "" : " hidden"}`)}
        ${freelancerPanel.replace('data-pp-panel="freelancers"', `data-pp-panel="freelancers"${active === "freelancers" ? "" : " hidden"}`)}
      </div>

      <section class="pp-section" aria-labelledby="pp-escrow-title">
        ${sectionHead("Milestone escrow", "Every milestone follows the same five steps.", "Escrow keeps both sides honest: the client commits the money before work begins, and the freelancer is paid the moment the client accepts the result.", "pp-escrow-title")}
        ${escrowTrack()}
        <div class="pp-clip">${productClip("milestones")}</div>
        <div class="pp-split pp-note-row">
          <article class="pp-note nx-reveal"><h3>If the work needs changes</h3><p>The client requests a revision with specific feedback. The milestone stays funded while the freelancer updates and resubmits.</p></article>
          <article class="pp-note nx-reveal"><h3>If you cannot agree</h3><p>Either side can open a dispute. Funds stay where they are while the GoWorkora team reviews the contract, messages and submissions.</p></article>
        </div>
      </section>

      <section class="pp-section" aria-labelledby="pp-sparks-title">
        ${sectionHead("GoSparks", "Proposal credits that keep applications thoughtful.", "GoSparks are the credits freelancers use to apply to public jobs. Limiting proposals means clients get fewer, better applications, and serious freelancers stand out.", "pp-sparks-title")}
        ${cardGrid([
          { index: `${GOSPARK_WELCOME_GRANT}`, title: "Free when you join", copy: `Every new freelancer account starts with ${GOSPARK_WELCOME_GRANT} GoSparks, enough for ${GOSPARK_WELCOME_GRANT / GOSPARK_PROPOSAL_COST} proposals.` },
          { index: `${GOSPARK_PROPOSAL_COST}`, title: "Per proposal", copy: `Applying to a public job uses ${GOSPARK_PROPOSAL_COST} GoSparks, and they are only spent when the proposal is submitted.` },
          { index: "0", title: "When you’re invited", copy: "Responding to a client’s invitation is always free, so being found pays off." },
          { index: "$4", title: "Top up any time", copy: "Packs of 20, 50 or 100 GoSparks cost US$4, US$8 or US$13. GoSparks have no cash value and cannot be transferred." },
        ], { columns: 4, className: "pp-stat-cards" })}
      </section>

      <section class="pp-section" aria-labelledby="pp-fees-title">
        ${sectionHead("Fees", "One simple fee, taken only when work is paid.", "Posting jobs, building a profile and messaging are free. GoWorkora earns 10% of each milestone when it is released, with a US$1 minimum per milestone.", "pp-fees-title")}
        ${feeCalculator()}
      </section>

      <section class="pp-section" aria-labelledby="pp-protect-title">
        ${sectionHead("Built-in protection", "Safeguards the product enforces, not promises on a page.", "", "pp-protect-title")}
        ${cardGrid(PROTECTIONS, { columns: 3 })}
      </section>

      <section class="pp-section" aria-labelledby="pp-faq-title">
        ${sectionHead("Questions", "Common questions, straight answers.", "", "pp-faq-title")}
        ${faq([
          ["Does it cost anything to post a job?", "No. Posting jobs, inviting freelancers and messaging candidates are free. Clients pay only the milestone amounts they agree to."],
          ["When does the freelancer get paid?", "As soon as the client approves a submitted milestone, the payment is released to the freelancer’s Stripe account, less the 10% platform fee."],
          ["What happens to my money before I approve the work?", "It stays in escrow. Funding a milestone does not pay the freelancer; only your approval, or the outcome of a dispute review, releases it."],
          ["Why do proposals use GoSparks?", "A small cost per proposal discourages copy-and-paste applications. Clients see considered proposals, and freelancers compete on quality rather than volume."],
          ["Can I hire someone without posting a job?", "Yes. Browse public profiles in Find Talent and invite a freelancer to apply. Invited proposals cost the freelancer no GoSparks."],
          ["What if we disagree about a milestone?", "Request changes first. If that does not resolve it, open a dispute from the contract and the GoWorkora team will review the record before deciding."],
        ], { openFirst: true })}
      </section>

      ${ctaBand({ label: "Get started", title: "Ready when you are.", copy: "Create a free account in a minute with just your email. When you hire, GoWorkora drafts the plan and shows you every step.", actions: [["Start hiring", "/signup/client"], ["Start freelancing", "/signup/freelancer"], ["See pricing", "/pricing"]] })}
    </div>`,
    "How GoWorkora works for clients and freelancers: post a job, compare proposals, fund milestones into escrow and release payment when the work is approved.",
  );
}

function bindAudienceTabs(root) {
  const tabs = [...root.querySelectorAll("[data-pp-tab]")];
  if (!tabs.length) return;
  const wrapper = root.querySelector(".pp-audiences");
  const activate = (target, moveFocus = false) => {
    tabs.forEach((tab) => {
      const selected = tab === target;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      const panel = root.querySelector(`[data-pp-panel="${tab.dataset.ppTab}"]`);
      if (panel) {
        panel.hidden = !selected;
        if (selected && !prefersReducedMotion()) {
          panel.classList.remove("pp-panel-enter");
          void panel.offsetWidth;
          panel.classList.add("pp-panel-enter");
        }
      }
    });
    if (wrapper) wrapper.dataset.ppActive = target.dataset.ppTab;
    root.querySelector(".pp-tabs")?.setAttribute("data-pp-active", target.dataset.ppTab);
    // Keep the address shareable without adding history entries.
    const url = new URL(location.href);
    url.searchParams.set("for", target.dataset.ppTab);
    history.replaceState(history.state, "", url);
    if (moveFocus) target.focus();
  };
  root.querySelector(".pp-tabs")?.setAttribute("data-pp-active", wrapper?.dataset.ppActive || "clients");
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => activate(tab));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      activate(tabs[next], true);
    });
  });
}

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

export function pricingPage() {
  return page(
    "Pricing",
    "Free to join. One fee when work is paid.",
    "No subscriptions and no posting fees. Clients pay the milestones they agree to, and freelancers pay a 10% fee only when a milestone is released.",
    `<div class="pp-page pp-pricing">
      <div class="pp-plans" data-nx-stagger>
        <article class="pp-plan nx-reveal" aria-labelledby="pp-plan-clients">
          <header><span class="pp-label">For clients</span><h2 id="pp-plan-clients">Hiring</h2></header>
          <p class="pp-plan-price"><strong>$0</strong><span>to join, post jobs and message freelancers</span></p>
          <p class="pp-plan-summary">You pay only the milestone amounts in your contract. GoWorkora’s fee comes out of the released payment, never on top of it.</p>
          <ul>
            <li>Unlimited job posts and invitations</li>
            <li>Private proposals you can compare side by side</li>
            <li>Milestones funded into escrow through Stripe</li>
            <li>Approve, request changes or open a dispute</li>
            <li>Receipts and transaction history in your account</li>
          </ul>
          ${link("/signup/client?returnTo=/app/jobs/new", 'Post a job <b aria-hidden="true">↗</b>', "btn btn-lime")}
        </article>
        <article class="pp-plan is-accent nx-reveal" aria-labelledby="pp-plan-freelancers">
          <header><span class="pp-label">For freelancers</span><h2 id="pp-plan-freelancers">Freelancing</h2></header>
          <p class="pp-plan-price"><strong>10%</strong><span>of each released milestone, US$1 minimum</span></p>
          <p class="pp-plan-summary">Your profile is free. You start with ${GOSPARK_WELCOME_GRANT} GoSparks, and each proposal to a public job uses ${GOSPARK_PROPOSAL_COST}. Proposals you are invited to send are free.</p>
          <ul>
            <li>Free public profile in talent search</li>
            <li>${GOSPARK_WELCOME_GRANT} GoSparks when you join</li>
            <li>Milestones funded before you start work</li>
            <li>Payouts through Stripe on client approval</li>
            <li>Reviews that build your public record</li>
          </ul>
          ${link("/signup/freelancer", 'Create your profile <b aria-hidden="true">↗</b>', "btn btn-outline")}
        </article>
      </div>

      <section class="pp-section" aria-labelledby="pp-calc-section">
        ${sectionHead("Worked example", "What a milestone really costs.", "Type any amount to see how a milestone splits between the client, the freelancer and GoWorkora.", "pp-calc-section")}
        ${feeCalculator()}
        <div class="pp-clip">${productClip("milestones")}</div>
      </section>

      <section class="pp-section" aria-labelledby="pp-packs-title">
        ${sectionHead("GoSpark packs", "Top up proposal credits when you need them.", `Buy a pack only if you run out of the ${GOSPARK_WELCOME_GRANT} free GoSparks. One-off purchases through Stripe; no subscription.`, "pp-packs-title")}
        ${gosparkPacks()}
        <p class="pp-fineprint nx-reveal">GoSparks have no cash value and cannot be withdrawn or transferred. They are spent only when a proposal is submitted.</p>
        <div class="pp-clip">${productClip("send-proposal")}</div>
      </section>

      <section class="pp-section pp-split-section" aria-labelledby="pp-managed-title">
        <div class="pp-split">
          <div class="nx-reveal">
            <span class="pp-label">Managed services</span>
            <h2 id="pp-managed-title">Need a whole team, not one freelancer?</h2>
            <p>For ongoing functions such as customer support, finance administration or a delivery pod, GoWorkora can scope, staff and run the work with you. Managed engagements are quoted in writing after we understand the scope.</p>
            <div class="pp-inline-actions">${link("/managed-services", 'Explore managed services <b aria-hidden="true">↗</b>', "btn btn-outline")}</div>
          </div>
          <ul class="pp-checklist nx-reveal">
            <li><strong>Written scope first</strong><span>Roles, hours, systems and controls are agreed before anyone starts.</span></li>
            <li><strong>Custom quote</strong><span>Pricing depends on team shape, coverage and requirements.</span></li>
            <li><strong>Same protections</strong><span>Access, records and approvals stay inside GoWorkora.</span></li>
          </ul>
        </div>
      </section>

      <section class="pp-section" aria-labelledby="pp-pricing-faq">
        ${sectionHead("Questions", "Pricing questions.", "", "pp-pricing-faq")}
        ${faq([
          ["Do clients pay a fee on top of the milestone?", "No. The client funds exactly the agreed milestone amount. GoWorkora’s 10% is deducted from that amount when the milestone is released."],
          ["Why is there a US$1 minimum fee?", "It only affects milestones under US$10, where 10% would come to less than US$1. Above that, the fee is exactly 10%."],
          ["Are taxes included?", "Prices are shown in US dollars before any taxes. Taxes and currency conversion can vary by country and payment method."],
          ["Do unused GoSparks expire or get refunded?", "GoSparks stay in your account until you use them. They have no cash value, so they cannot be withdrawn or refunded as money."],
          ["What does it cost if a contract ends early?", "Fees apply only to milestones that are released. A milestone that is never funded or released carries no fee."],
        ], { openFirst: true })}
      </section>

      ${ctaBand({ label: "Start free", title: "Try GoWorkora at no cost.", copy: "Create an account, post a job or build your profile. You will see every charge before you commit to it.", actions: [["Start hiring", "/signup/client"], ["Start freelancing", "/signup/freelancer"], ["How it works", "/how-it-works"]] })}
    </div>`,
    "GoWorkora pricing: free to join and post jobs, a 10% fee on released milestones, 20 free GoSparks for new freelancers and GoSpark packs from US$4.",
  );
}

// ---------------------------------------------------------------------------
// About (absorbs the former Careers page).
// ---------------------------------------------------------------------------

export function aboutPage() {
  return page(
    "About GoWorkora",
    "A marketplace built around clear agreements.",
    "GoWorkora connects businesses with independent professionals and makes the deal between them explicit: what will be delivered, for how much, and when the money moves.",
    `<div class="pp-page pp-about">
      <figure class="gw-footage pp-about-footage nx-reveal">${ambientVideoMarkup("freelancer-at-work", { label: "An independent professional working on a laptop" })}<figcaption>Video · <a href="${escape(FOOTAGE["freelancer-at-work"].source)}" target="_blank" rel="noopener noreferrer">${escape(FOOTAGE["freelancer-at-work"].credit)}</a></figcaption></figure>
      <section class="pp-section pp-split-section" aria-labelledby="pp-why-title">
        <div class="pp-split">
          <div class="nx-reveal">
            <span class="pp-label">Why we exist</span>
            <h2 id="pp-why-title">Remote work fails on trust, not talent.</h2>
          </div>
          <div class="pp-prose nx-reveal">
            <p>Clients worry about paying for work that never arrives. Freelancers worry about delivering work that never gets paid. Most of that risk comes from vague agreements and payments that sit outside the work.</p>
            <p>GoWorkora puts the agreement, the conversation, the deliverables and the payment in one place. Each milestone is funded before it starts and released when it is approved, so both sides can focus on the work.</p>
          </div>
        </div>
      </section>

      <section class="pp-section" aria-labelledby="pp-principles-title">
        ${sectionHead("What we believe", "Four principles behind every product decision.", "", "pp-principles-title")}
        ${cardGrid([
          { title: "Clarity over volume", copy: "Structured briefs and GoSpark-limited proposals favour fewer, better matches over a flood of applications." },
          { title: "Money follows the work", copy: "Payments are tied to milestones and released on approval, never on promises." },
          { title: "Honest signals only", copy: "Ratings come from completed contracts. We do not publish invented reviews, logos or usage numbers." },
          { title: "Private by default", copy: "Proposals, messages and files are visible only to the people involved in that job or contract." },
        ], { columns: 4 })}
      </section>

      <section class="pp-section" aria-labelledby="pp-who-title">
        ${sectionHead("Who it’s for", "Two sides, one shared record.", "", "pp-who-title")}
        <div class="pp-split pp-note-row">
          <article class="pp-note nx-reveal"><span class="pp-label">Clients</span><h3>Businesses that need specialist help</h3><p>From a one-off fix to an ongoing role, post the work, compare proposals and pay as each milestone is delivered.</p>${link("/how-it-works?for=clients", 'How hiring works <b aria-hidden="true">→</b>', "pp-card-link")}</article>
          <article class="pp-note nx-reveal"><span class="pp-label">Freelancers</span><h3>Professionals who want to be paid fairly</h3><p>Build a profile, apply to work that fits and start each milestone knowing the money is already committed.</p>${link("/how-it-works?for=freelancers", 'How freelancing works <b aria-hidden="true">→</b>', "pp-card-link")}</article>
        </div>
      </section>

      <section class="pp-section pp-careers" id="careers" aria-labelledby="pp-careers-title" data-pp-section="careers">
        <div class="pp-split">
          <div class="nx-reveal">
            <span class="pp-label">Careers</span>
            <h2 id="pp-careers-title">We’re not hiring right now.</h2>
            <p>GoWorkora is a small team and has no open roles at the moment. When that changes, roles will be listed here first.</p>
          </div>
          <ul class="pp-checklist nx-reveal">
            <li><strong>Looking for freelance work?</strong><span>Browse open client jobs in ${link("/find-work", "Find Work")}.</span></li>
            <li><strong>Recruitment safety</strong><span>GoWorkora never asks candidates for an application fee, banking details or verification codes. Report anyone who does.</span></li>
          </ul>
        </div>
      </section>

      ${ctaBand({ label: "Talk to us", title: "Questions, partnerships or press?", copy: "Send us a message and it will reach the right person.", actions: [["Contact GoWorkora", "/contact"], ["Trust and safety", "/trust-and-safety"]] })}
    </div>`,
    "About GoWorkora: a freelance marketplace that ties every payment to an agreed milestone, released only when the work is approved.",
  );
}

// ---------------------------------------------------------------------------
// Trust and safety
// ---------------------------------------------------------------------------

export function trustPage() {
  return page(
    "Trust and safety",
    "Safeguards built into every contract.",
    "GoWorkora protects payments, private conversations and accounts by design. Here is what the platform enforces, what we ask of you, and how to report a problem.",
    `<div class="pp-page pp-trust">
      <section class="pp-section" aria-labelledby="pp-safeguards">
        ${sectionHead("What the platform enforces", "Protection that doesn’t depend on good intentions.", "", "pp-safeguards")}
        ${cardGrid(PROTECTIONS, { columns: 3 })}
      </section>

      <section class="pp-section pp-split-section" aria-labelledby="pp-warning-title">
        <div class="pp-split">
          <div class="nx-reveal">
            <span class="pp-label">Warning signs</span>
            <h2 id="pp-warning-title">Stop and report if anyone asks you to…</h2>
            <p>Scams almost always try to move you outside the protected workflow. Keeping work and payments on GoWorkora is what keeps escrow and dispute review available to you.</p>
          </div>
          <ul class="pp-checklist pp-checklist-warn nx-reveal" data-nx-stagger>
            <li><strong>Pay or be paid outside GoWorkora</strong><span>Off-platform payments have no escrow and no dispute review.</span></li>
            <li><strong>Share a sign-in code</strong><span>GoWorkora staff will never ask for your one-time code.</span></li>
            <li><strong>Send banking or identity documents in chat</strong><span>Payouts are set up only through Stripe’s secure onboarding.</span></li>
            <li><strong>Pay to apply or to “unlock” a job</strong><span>The only proposal cost is GoSparks, shown inside GoWorkora.</span></li>
            <li><strong>Start work before a milestone is funded</strong><span>Check the contract shows the milestone as funded first.</span></li>
          </ul>
        </div>
      </section>

      <section class="pp-section" aria-labelledby="pp-report-title">
        ${sectionHead("When something goes wrong", "Three ways to get help.", "", "pp-report-title")}
        ${cardGrid([
          { title: "Report a concern", copy: "Report an unsafe message from the conversation itself, or report a job or profile through the contact form. Moderators can hide content and restrict accounts.", path: "/contact?subject=safety-report", action: "Report a concern" },
          { title: "Open a dispute", copy: "For a disagreement about a funded milestone, open a dispute from the contract. Funds stay put while the team reviews the record.", path: "/help/contracts-and-milestones", action: "How disputes work" },
          { title: "Contact support", copy: "For account access or payment questions, send us the details and a reference number if you have one. Never include codes or passwords.", path: "/contact?subject=support", action: "Contact support" },
        ], { columns: 3 })}
      </section>

      ${ctaBand({ label: "Report a concern", title: "Seen something that doesn’t look right?", copy: "Tell us what happened and include any links or reference numbers so the team can act quickly.", actions: [["Report a concern", "/contact?subject=safety-report"], ["Safety help", "/help/trust-and-safety"]] })}
    </div>`,
    "How GoWorkora keeps clients and freelancers safe: milestone escrow, private messaging, secure sign-in, moderation and dispute review.",
  );
}

// ---------------------------------------------------------------------------
// Accessibility
// ---------------------------------------------------------------------------

export function accessibilityPage() {
  return page(
    "Accessibility",
    "GoWorkora should work however you navigate.",
    "We design and test for keyboard use, screen readers, zoom and reduced motion. This statement was last reviewed on 20 November 2026.",
    `<div class="pp-page pp-access">
      <section class="pp-section" aria-labelledby="pp-access-support">
        ${sectionHead("What we support", "Built in, not bolted on.", "", "pp-access-support")}
        ${cardGrid([
          { title: "Keyboard first", copy: "Every page, menu and dialog works with a keyboard, with a visible focus outline and focus kept inside open dialogs." },
          { title: "Screen readers", copy: "Pages use semantic headings, landmarks, labelled form fields and live announcements for status messages and errors." },
          { title: "Zoom and reflow", copy: "Layouts reflow on small screens and when you zoom in, so reading a page should never need sideways scrolling." },
          { title: "Reduced motion", copy: "If your device asks for reduced motion, animations and autoplaying video are switched off and content appears immediately." },
          { title: "Light and dark themes", copy: "Choose the theme that is easiest to read. Text and controls are designed for WCAG AA contrast in both." },
          { title: "Plain language", copy: "We write short sentences, explain fees with real numbers and avoid jargon wherever we can." },
        ], { columns: 3 })}
      </section>
      <section class="pp-section pp-split-section" aria-labelledby="pp-access-limits">
        <div class="pp-split">
          <div class="nx-reveal"><span class="pp-label">Known limitations</span><h2 id="pp-access-limits">Where we rely on partners.</h2><p>Payment and payout screens hosted by Stripe follow Stripe’s own accessibility standards, which are outside our direct control. If you hit a barrier there, tell us and we will help you complete the task another way.</p></div>
          <div class="pp-note nx-reveal"><h3>Tell us about a barrier</h3><p>Include the page, what you were trying to do, your browser and any assistive technology you use. Please do not include passwords or sign-in codes.</p>${link("/contact?subject=support", 'Report an accessibility issue <b aria-hidden="true">→</b>', "pp-card-link")}</div>
        </div>
      </section>
    </div>`,
    "GoWorkora's accessibility statement: keyboard support, screen readers, zoom, reduced motion and how to report a barrier.",
  );
}

// ---------------------------------------------------------------------------
// Help centre
// ---------------------------------------------------------------------------

export const HELP_ARTICLES = [
  {
    slug: "client-getting-started", category: "Getting started", title: "Start hiring on GoWorkora",
    description: "Create a client account, post your first job and hire with milestone escrow.",
    steps: [
      ["Create your account", "Sign up as a client with your work email. We send a one-time code to sign you in; you can add a password later in Security settings."],
      ["Complete your company profile", "Add your company name, what you do and where you are. Freelancers use this to judge whether the work is a good fit."],
      ["Post a job or invite talent", "Describe the outcome, skills, budget and timing, then publish. You can also invite freelancers from Find Talent."],
      ["Hire and fund the first milestone", "Accept a proposal, agree the milestones and fund the first one. Work starts once it is funded."],
    ],
    tips: ["Clear outcomes attract better proposals than long task lists.", "Break bigger projects into milestones you can review in a week or two.", "Keep all messages and payments on GoWorkora so escrow and disputes stay available."],
    related: ["contracts-and-milestones", "earnings-and-payments"],
  },
  {
    slug: "freelancer-getting-started", category: "Getting started", title: "Set up a profile that gets hired",
    description: "Build a complete public profile and send your first proposals.",
    steps: [
      ["Verify your email", "Sign up as a freelancer. We email a one-time code to confirm the address and sign you in."],
      ["Write a focused profile", "Choose a specific professional title, a short summary of the problems you solve, your skills, hourly rate and availability."],
      ["Show relevant work", "Add portfolio items you have permission to share. Real examples matter more than long lists of skills."],
      ["Send considered proposals", `You start with ${GOSPARK_WELCOME_GRANT} GoSparks. Each proposal to a public job uses ${GOSPARK_PROPOSAL_COST}, so pick jobs that match your strengths.`],
    ],
    tips: ["Answer the client’s brief directly in the first two sentences.", "Set your availability honestly so clients know when you can start.", "Connect your Stripe account early so payouts are not delayed."],
    related: ["gosparks-and-fees", "jobs-and-proposals"],
  },
  {
    slug: "gosparks-and-fees", category: "Payments", title: "GoSparks and fees explained",
    description: `What GoSparks cost, when they are used, and how the 10% platform fee works.`,
    steps: [
      ["Your welcome GoSparks", `Every freelancer account receives ${GOSPARK_WELCOME_GRANT} GoSparks when it is created.`],
      ["Applying to jobs", `Submitting a proposal to a public job uses ${GOSPARK_PROPOSAL_COST} GoSparks. Responding to a client’s invitation is free.`],
      ["Topping up", "Buy 20 GoSparks for US$4, 50 for US$8 or 100 for US$13 from GoSparks in your account. Purchases are processed by Stripe."],
      ["The platform fee", "When a client releases a milestone, GoWorkora keeps 10% of the milestone amount (minimum US$1) and the rest is paid to you."],
    ],
    tips: ["GoSparks have no cash value and cannot be withdrawn or transferred.", "GoSparks are spent only when a proposal is actually submitted.", "Clients do not pay a fee on top of the milestone amount."],
    related: ["earnings-and-payments", "jobs-and-proposals"],
  },
  {
    slug: "jobs-and-proposals", category: "Jobs and proposals", title: "How jobs and proposals work",
    description: "Publishing jobs, sending proposals and what each side can see.",
    steps: [
      ["Drafts are private", "A client’s draft job is visible only to authorised people at that company until it is published."],
      ["Published jobs are public", "Anyone can read a published job. Freelancers need an account to submit a proposal."],
      ["One proposal per job", "A freelancer can have one active proposal per job, and can withdraw it before it is accepted."],
      ["Closed jobs stop accepting proposals", "When a client closes a job or the deadline passes, new proposals are no longer possible."],
    ],
    tips: ["Proposal details are visible only to the client team and the freelancer who sent it.", "Clients can message candidates about their proposal before hiring."],
    related: ["client-getting-started", "gosparks-and-fees"],
  },
  {
    slug: "contracts-and-milestones", category: "Contracts and milestones", title: "Contracts, milestones and disputes",
    description: "How funding, submissions, approvals and disputes work on a contract.",
    steps: [
      ["Fund", "The client funds a milestone through Stripe. The money is held in escrow until the milestone is resolved."],
      ["Submit", "The freelancer submits the deliverable against that milestone, with notes and files."],
      ["Review", "The client approves the submission or requests changes with specific feedback."],
      ["Release or dispute", "Approval releases payment to the freelancer, less the 10% fee. If you cannot agree, either side can open a dispute for the GoWorkora team to review."],
    ],
    tips: ["Opening a dispute does not move money by itself; funds stay put during the review.", "Keep decisions in contract messages so the record is complete if a review is needed."],
    related: ["earnings-and-payments", "trust-and-safety"],
  },
  {
    slug: "earnings-and-payments", category: "Payments", title: "Getting paid and paying safely",
    description: "Funding milestones, payout setup and what each payment status means.",
    steps: [
      ["Set up payouts", "Freelancers connect a Stripe account from Earnings. Stripe verifies your identity and bank details; GoWorkora never stores full bank or card numbers."],
      ["Funded is not paid", "A funded milestone is held in escrow. It becomes earnings only once the client approves it."],
      ["Released", "On approval, the milestone amount minus the 10% fee is transferred to your Stripe account. Stripe then pays out on its schedule."],
      ["Receipts and statements", "Both sides can see transactions, receipts and statements under Reports in their account."],
    ],
    tips: ["Never accept or send payment outside GoWorkora.", "Keep your Stripe details up to date so releases are not held up."],
    related: ["gosparks-and-fees", "contracts-and-milestones"],
  },
  {
    slug: "account-access", category: "Account and security", title: "Sign in with a code or a password",
    description: "Sign in with a one-time email code, or with a password once you have set one.",
    steps: [
      ["Enter your email", "Choose Log In and enter the email address on your account."],
      ["Use the newest code", "We email a one-time code. Enter it soon after it arrives, and if you request another, use only the newest one."],
      ["Didn’t get it?", "Check spam and promotions folders, wait a minute and request a fresh code."],
      ["Prefer a password?", "After signing in, add one in Settings → Security. You can then sign in with either your password or an emailed code."],
      ["Lost access to your email?", "Contact support from another address with your account name. We will verify ownership before changing anything."],
    ],
    tips: ["GoWorkora staff will never ask for your code or password.", "Sign out on shared devices when you are done."],
    related: ["account-security", "trust-and-safety"],
  },
  {
    slug: "account-security", category: "Account and security", title: "Keep your account secure",
    description: "Practical steps to protect your account, payments and conversations.",
    steps: [
      ["Protect your email", "Your email inbox is the key to your GoWorkora account. Use a strong password and two-step verification with your email provider."],
      ["Sign out on shared devices", "Always sign out when you finish on a shared or public computer."],
      ["Keep work on GoWorkora", "Contracts, messages and payments on the platform keep escrow and dispute review available."],
      ["Report anything suspicious", "Use the report option or contact support if someone asks for codes, payments or personal documents."],
    ],
    tips: ["We never send links asking you to “confirm” payouts outside your account.", "Check the address bar shows goworkora.com before signing in."],
    related: ["account-access", "trust-and-safety"],
  },
  {
    slug: "managed-services", category: "Managed services", title: "Request a managed team",
    description: "When to choose managed services and how a request is scoped.",
    steps: [
      ["Describe the function", "Tell us the work, outcomes, volumes, hours and systems involved."],
      ["Review a written scope", "We propose roles, an operating rhythm and controls. Nothing is agreed until it is in writing."],
      ["Meet the team", "You interview proposed professionals before anyone starts."],
      ["Run and review", "Work runs on the agreed cadence, with quality and capacity reviewed together."],
    ],
    tips: ["Managed services are quoted per scope; there is no standard price list.", "Industry or compliance requirements are confirmed during scoping."],
    related: ["client-getting-started", "contracts-and-milestones"],
  },
  {
    slug: "trust-and-safety", category: "Account and security", title: "Report a safety concern",
    description: "How to report suspicious profiles, jobs, messages or payment requests.",
    feedbackSlug: "report-a-safety-concern",
    steps: [
      ["Report the message", "In a conversation, use “Report this message”. It goes straight to our moderators with the context attached."],
      ["Report a job or profile", "Choose “Safety report” on the contact form and include the link, any reference numbers and what happened."],
      ["Stop the conversation", "You do not have to keep replying while we review. Do not send money or documents."],
      ["We follow up", "Moderators can hide content, restrict accounts and review related contracts."],
    ],
    tips: ["Never share one-time codes, API keys or banking credentials in messages.", "Keep screenshots and reference numbers; they help us act quickly."],
    related: ["account-security", "contracts-and-milestones"],
  },
].map((article) => ({ ...article, updated: "20 November 2026" }));

// Articles the help-feedback endpoint accepts (see public-page-actions).
const FEEDBACK_SLUGS = new Set(["account-access", "client-getting-started", "freelancer-getting-started", "jobs-and-proposals", "contracts-and-milestones", "earnings-and-payments", "managed-services", "report-a-safety-concern", "gosparks-and-fees", "account-security"]);

export function helpIndexPage() {
  const categories = [...new Set(HELP_ARTICLES.map((article) => article.category))];
  return page(
    "Help Centre",
    "How can we help?",
    "Short, practical answers about accounts, hiring, proposals, milestones, payments and safety.",
    `<div class="pp-page pp-help">
      <label class="pp-search nx-reveal"><span class="pp-label">Search help</span><input type="search" data-filter-cards placeholder="Try “GoSparks”, “escrow” or “sign in”" autocomplete="off"></label>
      <p class="pp-search-empty" data-filter-empty hidden>No articles match that search. Try another word or ${link("/contact?subject=support", "contact support")}.</p>
      ${categories.map((category) => `<section class="pp-help-group" data-filter-group>
        <h2 class="pp-label nx-reveal">${escape(category)}</h2>
        <div class="pp-link-grid" data-nx-stagger>${HELP_ARTICLES.filter((article) => article.category === category).map((article) => `<a class="pp-link-card nx-reveal" data-filter-item href="/help/${escape(article.slug)}" data-route="/help/${escape(article.slug)}"><strong>${escape(article.title)}</strong><span>${escape(article.description)}</span><b aria-hidden="true">→</b></a>`).join("")}</div>
      </section>`).join("")}
      ${ctaBand({ label: "Still stuck?", title: "Talk to a person.", copy: "Send the support team your question. Include any reference numbers, but never codes or passwords.", actions: [["Contact support", "/contact?subject=support"], ["Trust and safety", "/trust-and-safety"]] })}
    </div>`,
    "GoWorkora Help Centre: answers about accounts, hiring, proposals, GoSparks, milestones, payments and safety.",
  );
}

export function helpArticlePage(article) {
  const related = (article.related || []).map((slug) => HELP_ARTICLES.find((item) => item.slug === slug)).filter(Boolean);
  const feedbackSlug = article.feedbackSlug || article.slug;
  return page(
    article.category,
    article.title,
    article.description,
    `<div class="pp-page pp-article-layout">
      <article class="pp-article">
        <p class="pp-meta">Updated ${escape(article.updated)} · ${link("/help", "Help Centre")}</p>
        ${steps(article.steps.map(([title, copy]) => ({ title, copy })))}
        ${article.tips?.length ? `<aside class="pp-tips nx-reveal"><span class="pp-label">Good to know</span><ul>${article.tips.map((tip) => `<li>${escape(tip)}</li>`).join("")}</ul></aside>` : ""}
        ${FEEDBACK_SLUGS.has(feedbackSlug) ? `<section class="public-helpful pp-helpful" data-help-article="${escape(feedbackSlug)}"><h2>Was this helpful?</h2><div><button class="btn btn-outline" type="button" data-helpful="true">Yes</button><button class="btn btn-outline" type="button" data-helpful="false">No</button></div><p aria-live="polite"></p></section>` : ""}
      </article>
      <aside class="pp-article-aside">
        ${related.length ? `<span class="pp-label">Related</span>${related.map((item) => link(`/help/${item.slug}`, `<strong>${escape(item.title)}</strong><span>${escape(item.description)}</span>`, "pp-aside-link")).join("")}` : ""}
        <div class="pp-aside-cta"><strong>Need more help?</strong><span>Send the support team the details.</span>${link("/contact?subject=support", "Contact support", "btn btn-outline")}</div>
      </aside>
    </div>`,
  );
}

// ---------------------------------------------------------------------------
// Guides (the /blog route).
// ---------------------------------------------------------------------------

export const GUIDES = [
  {
    slug: "write-a-clear-project-brief", category: "Hiring", minutes: 5, published: "20 July 2026",
    title: "How to write a project brief that attracts the right people",
    description: "A simple structure for describing outcomes, constraints and success, so proposals answer what you actually need.",
    sections: [
      ["Start with the outcome", "Describe the result you need and who it is for, not just the tasks. “Customers can book appointments online” is a better brief than “build a booking page”."],
      ["Separate must-haves from nice-to-haves", "List the requirements you will not compromise on, then the preferences you are flexible about. Freelancers can price and plan far more accurately."],
      ["Share the constraints", "Mention the tools, systems, deadlines and budget range you are working with. Hidden constraints are the most common cause of scope disputes."],
      ["Define how you will judge it", "Explain what you will check before approving a milestone. Clear acceptance criteria make approval quick and fair for both sides."],
      ["Say who decides", "Name the person who will answer questions and approve work, and how quickly they can respond."],
    ],
  },
  {
    slug: "compare-freelancer-proposals-fairly", category: "Hiring", minutes: 4, published: "21 July 2026",
    title: "How to compare freelancer proposals fairly",
    description: "Judge proposals on evidence and approach, not price alone.",
    sections: [
      ["Use the same yardstick", "Compare every proposal against the same few criteria: understanding of the problem, relevant evidence, approach, availability and price."],
      ["Look for relevant proof", "Work samples that resemble your problem tell you more than a long list of skills or tools."],
      ["Read the approach, not just the quote", "The cheapest proposal is rarely the cheapest outcome. Look for someone who asks good questions and spots risks early."],
      ["Clarify before you hire", "Use proposal messages to settle scope, timing and milestones. Anything agreed there becomes part of the record."],
    ],
  },
  {
    slug: "deliver-remote-work-with-milestones", category: "Delivery", minutes: 6, published: "22 July 2026",
    title: "Design milestones that keep projects moving",
    description: "Break work into stages that are easy to review, fund and approve.",
    sections: [
      ["Make every milestone reviewable", "A milestone should end in something the client can look at and accept: a draft, a working feature, a report. Avoid milestones like “50% done”."],
      ["Keep them small", "One to two weeks of work per milestone keeps feedback frequent and the amount held in escrow proportionate."],
      ["Fund before you start", "Freelancers should begin a milestone only when the contract shows it as funded. That is what makes escrow work."],
      ["Approve promptly", "Review submissions quickly and approve or request specific changes. Fast decisions keep good freelancers engaged."],
    ],
  },
  {
    slug: "write-proposals-that-win", category: "Freelancing", minutes: 5, published: "18 November 2026",
    title: "Write proposals that win work (and save GoSparks)",
    description: "Every proposal costs GoSparks, so make each one count.",
    sections: [
      ["Choose jobs you can win", `Each proposal to a public job uses ${GOSPARK_PROPOSAL_COST} GoSparks. Apply where your skills and evidence clearly match the brief.`],
      ["Answer the brief in the first lines", "Clients skim. Open with their outcome and how you would deliver it, not with your biography."],
      ["Show one relevant example", "One piece of work that resembles the client’s problem beats ten unrelated links."],
      ["Propose sensible milestones", "Suggest a first milestone that delivers something useful quickly. It lowers the client’s risk and gets you started sooner."],
      ["Ask one good question", "A thoughtful question shows you have read the brief and starts a conversation."],
    ],
  },
  {
    slug: "how-milestone-escrow-protects-you", category: "Payments", minutes: 4, published: "19 November 2026",
    title: "How milestone escrow protects clients and freelancers",
    description: "What happens to the money at each step, and what to do if something goes wrong.",
    sections: [
      ["Funding commits the money", "When a client funds a milestone through Stripe, the payment is held rather than sent to the freelancer. The freelancer can see it is funded before starting."],
      ["Approval releases it", "Once the client approves the submitted work, the milestone is released to the freelancer, less GoWorkora’s 10% fee."],
      ["Changes keep it held", "If the client requests changes, the milestone stays funded while the freelancer updates the work."],
      ["Disputes get a human review", "If you cannot agree, either side can open a dispute. Nothing moves while the GoWorkora team reviews the contract record."],
    ],
  },
];

export function guidesIndexPage() {
  return page(
    "Guides",
    "Practical guides for better freelance work.",
    "Short, field-tested advice on briefs, proposals, milestones and getting paid. Written by the GoWorkora team.",
    `<div class="pp-page pp-guides">
      <label class="pp-search nx-reveal"><span class="pp-label">Search guides</span><input type="search" data-filter-cards placeholder="Search by topic" autocomplete="off"></label>
      <p class="pp-search-empty" data-filter-empty hidden>No guides match that search.</p>
      <div class="pp-guide-grid" data-nx-stagger>${GUIDES.map((guide, index) => `<a class="pp-guide nx-reveal${index === 0 ? " is-lead" : ""}" data-filter-item href="/blog/${escape(guide.slug)}" data-route="/blog/${escape(guide.slug)}">
          <span class="pp-label">${escape(guide.category)} · ${guide.minutes} min read</span>
          <strong>${escape(guide.title)}</strong>
          <span>${escape(guide.description)}</span>
          <b aria-hidden="true">Read guide →</b>
        </a>`).join("")}</div>
    </div>`,
    "GoWorkora guides on writing briefs, comparing proposals, designing milestones, winning work and milestone escrow.",
  );
}

export function guidePage(guide) {
  const next = GUIDES[(GUIDES.indexOf(guide) + 1) % GUIDES.length];
  return page(
    `${guide.category} guide`,
    guide.title,
    guide.description,
    `<div class="pp-page pp-article-layout">
      <article class="pp-article pp-guide-body">
        <p class="pp-meta">GoWorkora team · ${escape(guide.published)} · ${guide.minutes} min read</p>
        ${guide.sections.map(([heading, copy], index) => `<section class="nx-reveal"><span class="pp-step-index">${numbered(index)}</span><div><h2>${escape(heading)}</h2><p>${escape(copy)}</p></div></section>`).join("")}
        <div class="pp-inline-actions"><button type="button" class="btn btn-outline" data-copy-url>Copy link</button>${link("/blog", "All guides", "btn btn-outline")}</div>
      </article>
      <aside class="pp-article-aside">
        <span class="pp-label">Read next</span>
        ${link(`/blog/${next.slug}`, `<strong>${escape(next.title)}</strong><span>${escape(next.description)}</span>`, "pp-aside-link")}
        <div class="pp-aside-cta"><strong>Put it into practice</strong><span>Posting a job and building a profile are free.</span>${link("/how-it-works", "How GoWorkora works", "btn btn-outline")}</div>
      </aside>
    </div>`,
  );
}

// ---------------------------------------------------------------------------
// Behaviour for the pages above.
// ---------------------------------------------------------------------------

function bindCardFilter(root) {
  const filter = root.querySelector("[data-filter-cards]");
  if (!filter) return;
  const empty = root.querySelector("[data-filter-empty]");
  filter.addEventListener("input", () => {
    const query = filter.value.trim().toLowerCase();
    let shown = 0;
    root.querySelectorAll("[data-filter-item]").forEach((card) => {
      const match = !query || card.textContent.toLowerCase().includes(query);
      card.hidden = !match;
      if (match) shown += 1;
    });
    root.querySelectorAll("[data-filter-group]").forEach((group) => {
      group.hidden = ![...group.querySelectorAll("[data-filter-item]")].some((card) => !card.hidden);
    });
    if (empty) empty.hidden = shown > 0;
  });
}

function scrollToRequestedSection(root) {
  const requested = new URLSearchParams(location.search).get("section");
  if (!requested) return;
  const target = root.querySelector(`[data-pp-section="${CSS.escape(requested)}"]`);
  if (!target) return;
  requestAnimationFrame(() => target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" }));
}

export function bindPublicContent(root) {
  bindAudienceTabs(root);
  bindFeeCalculator(root);
  bindCardFilter(root);
  scrollToRequestedSection(root);
}
