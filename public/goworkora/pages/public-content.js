// Public marketing and support content for GoWorkora's signed-out pages.
// Every figure on these pages is enforced by the product itself:
//   - Platform fee: 10% of each released milestone (US$1 minimum per milestone),
//     deducted from the release. Clients fund exactly the agreed amount.
//   - Sparks: 20 free on joining, 4 per proposal to a public job, free when
//     invited, packs of 20 / 50 / 100 for US$4 / US$8 / US$13.
// Never add customer names, ratings, testimonials or adoption numbers here.

import { prefersReducedMotion, tweenNumber } from "./public-motion.js";
import { FOOTAGE, ambientVideoMarkup, productClip } from "../shared/ambient-video.js?v=fl-pages-20261129";
import { AI_FEATURES, PLAN_CATALOGUE, planPrice } from "../shared/plans.js?v=fl-pages-20261129";

export const PLATFORM_FEE_BASIS_POINTS = 1000;
export const MINIMUM_PLATFORM_FEE_MINOR = 100;
export const GOSPARK_WELCOME_GRANT = 20;
export const GOSPARK_PROPOSAL_COST = 4;
export const GOSPARK_PACKS = Object.freeze([
  Object.freeze({ code: "spark-20", name: "Starter", credits: 20, amountMinor: 400, note: "Five proposals to public tasks." }),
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
  ["Agree", "Client and freelancer accept the milestones, usually straight from the AI plan."],
  ["Fund", "The client pays the next milestone through Stripe before work on it starts."],
  ["Deliver", "The freelancer works through the milestone's to-dos and submits the result."],
  ["Approve", "The client checks it against the “done means” list, then approves or asks for changes."],
  ["Release", "The client releases the approved payment, less the 10% fee. Checked work the client doesn't review within 7 days is released automatically."],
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
      <strong>${pack.credits}<small>Sparks</small></strong>
      <b>${formatUsd(pack.amountMinor, { cents: false })}</b>
      <p>${escape(pack.note)}</p>
      <small class="pp-pack-unit">${formatUsd(Math.round(pack.amountMinor / pack.credits))} per Spark</small>
    </article>`).join("")}</div>`;
}

// ---------------------------------------------------------------------------
// How it works — the single canonical explainer for clients and freelancers.
// /how-it-works/clients and /how-it-works/freelancers redirect here.
// ---------------------------------------------------------------------------

const CLIENT_STEPS = [
  { title: "Post a task for free", copy: "Describe the outcome, the skills and a budget. The clearer the post, the better the AI plan, because the task post is what the AI reads.", detail: "Or browse profiles and invite someone directly." },
  { title: "Compare proposals", copy: "Freelancers reply with their approach, price and timing. Message the ones on your shortlist and agree a fixed price with the one you hire.", detail: "Only you and the freelancer can see a proposal." },
  { title: "Draft the plan with AI", copy: "On the new contract, choose “Draft a plan with AI”. In about a minute you get milestones with prices, due dates, to-dos and a “done means” checklist, plus questions worth settling first.", detail: "Use it, draft again or discard it. Nothing is saved until you choose." },
  { title: "Fund a milestone and watch it move", copy: "Pay the first milestone into escrow so work can start. The work board then shows each to-do as the freelancer moves it, and flags a milestone that is slipping.", detail: "No status meetings needed." },
  { title: "Check the work against the list", copy: "When a milestone is submitted, go through its “done means” checklist. Approve and release the payment, or ask for changes with specific notes. If you don't respond within 7 days, the payment is released automatically, as agreed in the contract, but only when the delivery check found every agreed point met.", detail: "Finish with an honest review." },
];

const FREELANCER_STEPS = [
  { title: "Build a credible profile", copy: "Add a focused title, skills, rate, availability and work you're allowed to share. Profiles are reviewed before they appear in search.", detail: "Creating a profile is free." },
  { title: "Apply to tasks that fit", copy: `Proposals to public tasks cost ${GOSPARK_PROPOSAL_COST} Sparks. You get ${GOSPARK_WELCOME_GRANT} free when you join, and replying to an invitation is free.`, detail: "Fewer, better proposals win more work." },
  { title: "Start with a written scope", copy: "When you're hired, the client's AI plan spells out every milestone, to-do and “done means” checklist. You know what “finished” looks like before you begin.", detail: "Raise anything that looks off before the first milestone is funded." },
  { title: "Work the board", copy: "Move each to-do along to done as you go. The client sees progress live, so you spend less time writing status updates.", detail: "Only start a milestone once it shows as funded." },
  { title: "Get paid on approval", copy: "Submit against the checklist. When the client releases it, or automatically 7 days after submission if the client doesn't review it and the delivery check found every agreed point met, the payment goes to your Stripe account, less GoWorkora's 10% fee.", detail: "Completed contracts and reviews build your public record." },
];

const PLANNER_FACTS = [
  { title: "What it reads", copy: "Your task post (title, description, category, skills, experience level and expected duration), the contract's value and deadline, and any milestones you already have." },
  { title: "What it writes", copy: "A short summary, questions to settle with the freelancer, and milestones. Each milestone has a price, a due date, a “done means” checklist and to-dos with hour estimates." },
  { title: "What it always does", copy: "Milestone prices always add up exactly to the money left on the contract, and due dates never fall after the contract deadline." },
];

const BOARD_STATES = [
  { title: "On track", copy: "Work is moving and the due date is more than three days away, or the milestone is at least 70% done." },
  { title: "At risk", copy: "Due within three days and less than 70% done. This is the moment to message the freelancer." },
  { title: "Overdue", copy: "The due date has passed and the milestone hasn't been submitted." },
  { title: "Awaiting your review", copy: "The freelancer has submitted. Check it against the “done means” list." },
  { title: "Not started", copy: "No to-dos moved yet. Normal before a milestone is funded." },
  { title: "Complete", copy: "Approved and paid." },
];

const PROTECTIONS = [
  { title: "Milestone escrow", copy: "Clients fund each milestone before work starts. Money moves to the freelancer when the client releases it, or automatically if checked work goes unreviewed for 7 days." },
  { title: "Private by default", copy: "Proposals, contract messages and files are visible only to the people on that task or contract." },
  { title: "Secure sign-in", copy: "Sign in with a one-time email code, or add a password in Security settings. Passwords found in known data breaches are refused, and administrators also use two-step verification." },
  { title: "Disputes with a human review", copy: "If a milestone cannot be resolved between you, open a dispute and the GoWorkora team reviews the contract record." },
  { title: "Moderated marketplace", copy: "Unsafe messages, tasks and profiles can be reported, and GoWorkora moderators can hide content and restrict accounts that break the rules." },
  { title: "Reviews from real contracts", copy: "Ratings come only from completed contracts, so a profile's reputation reflects work actually done on GoWorkora." },
];

const AI_SAFEGUARDS = [
  { title: "It sees only what it needs", copy: "Contract plans are drafted from the task post and contract terms only. Ask Ora reads your own tasks, contracts, payments and messages to answer you, and never another client's." },
  { title: "It can't act on its own", copy: "The AI drafts and suggests. It does only what the client asks, every payment waits for the client to confirm it, and a plan is saved only if the client chooses to use it." },
  { title: "Not used to train AI", copy: "GoWorkora's AI features run on Claude, made by Anthropic. Anthropic doesn't use what GoWorkora sends it to train its models." },
  { title: "Limits against misuse", copy: "Only the client on a contract can draft its plan, each client can draft up to 20 plans a day, and GoWorkora can switch AI off for an account that misuses it. Every request is logged without its content." },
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
  const clientPanel = audiencePanel("clients", "For clients", "Know where your project is without asking.", "Hire a freelancer, let AI draft the plan, then watch that plan get done and pay for it milestone by milestone.", CLIENT_STEPS, [["Post a task", "/signup/client?returnTo=/app/jobs/new"], ["Browse talent", "/find-talent"]]);
  const freelancerPanel = audiencePanel("freelancers", "For freelancers", "Know what “done” means before you start.", "Every contract starts with a written plan and funded milestones, so scope creep and unpaid work have nowhere to hide.", FREELANCER_STEPS, [["Create your profile", "/signup/freelancer"], ["Browse tasks", "/find-work"]]);
  return page(
    "How GoWorkora works",
    "Post a task. Get an AI plan. Watch it get done.",
    "Every contract on GoWorkora runs on one plan. The AI drafts it from your task post, the work board tracks it, and payments follow it milestone by milestone.",
    `<div class="pp-page pp-how">
      <div class="pp-tabs nx-reveal" role="tablist" aria-label="Choose your side of the marketplace">${tab("clients", "I want to hire")}${tab("freelancers", "I want to work")}<span class="pp-tab-indicator" aria-hidden="true"></span></div>
      <div class="pp-audiences" data-pp-active="${active}">
        ${clientPanel.replace('data-pp-panel="clients"', `data-pp-panel="clients"${active === "clients" ? "" : " hidden"}`)}
        ${freelancerPanel.replace('data-pp-panel="freelancers"', `data-pp-panel="freelancers"${active === "freelancers" ? "" : " hidden"}`)}
      </div>

      <section class="pp-section" aria-labelledby="pp-planner-title">
        ${sectionHead("The AI planner", "A complete delivery plan in about a minute.", "The planner works on fixed-price contracts. It plans whatever money on the contract isn't in a milestone yet, so you can use it on day one or again when the scope changes.", "pp-planner-title")}
        ${cardGrid(PLANNER_FACTS, { columns: 3 })}
      </section>

      <section class="pp-section" aria-labelledby="pp-board-title">
        ${sectionHead("The work board", "Six labels tell you how every milestone is doing.", "Progress is worked out from the to-dos in the plan: weighted by their hour estimates when every to-do has one, otherwise by how many to-dos are done.", "pp-board-title")}
        ${cardGrid(BOARD_STATES, { columns: 3, className: "pp-board-states" })}
      </section>

      <section class="pp-section" aria-labelledby="pp-escrow-title">
        ${sectionHead("Milestone payments", "Every milestone follows the same five steps.", "The client commits the money before work begins, and the freelancer is paid the moment the client accepts the result.", "pp-escrow-title")}
        ${escrowTrack()}
        <div class="pp-clip">${productClip("milestones")}</div>
        <div class="pp-split pp-note-row">
          <article class="pp-note nx-reveal"><h3>If the work needs changes</h3><p>Ask for a revision with notes tied to the checklist. The milestone stays funded while the freelancer updates and resubmits.</p></article>
          <article class="pp-note nx-reveal"><h3>If you cannot agree</h3><p>Either side can open a dispute. Funds stay where they are while the GoWorkora team reviews the plan, messages and submissions.</p></article>
        </div>
      </section>

      <section class="pp-section" aria-labelledby="pp-faq-title">
        ${sectionHead("Questions", "Common questions, straight answers.", "", "pp-faq-title")}
        ${faq([
          ["Do I have to use the AI plan?", "No. You can draft again, discard it, or add milestones by hand. Nothing the AI writes is saved until you choose “Use this plan”."],
          ["What if the plan gets something wrong?", "Draft again, or use it and then edit or remove any milestone before you fund it. To-dos can be changed at any time. The plan is a starting point you agree with the freelancer, not a contract the AI imposes."],
          ["Does it work on hourly contracts?", "Not yet. AI planning needs a fixed contract value to split into milestones, so it works on fixed-price contracts."],
          ["Can the freelancer see the plan?", "Yes, once it's saved. The milestones, to-dos and checklists you approve are the same ones on the freelancer's work board."],
          ["How does the board know a milestone is at risk?", "It compares how much of the milestone is done with how close it is to its due date. Under 70% done with three days or less to go is flagged At risk."],
          ["What happens to my money before I approve the work?", "It stays in escrow. Funding a milestone does not pay the freelancer. It is released when you release it, by the outcome of a dispute review, or automatically 7 days after a submission if you haven't approved it, asked for changes or opened a dispute and the delivery check found every agreed point met. You get a reminder 2 days before, and a refund returns it to you."],
        ], { openFirst: true })}
      </section>

      ${ctaBand({ label: "Get started", title: "Your first AI plan is one hire away.", copy: "Create a free account with just your email and post a task. Posting is free, and GoWorkora takes 10% only when a milestone is released.", actions: [["Start hiring", "/signup/client"], ["Start freelancing", "/signup/freelancer"]] })}
    </div>`,
    "How GoWorkora works: AI drafts a priced, dated plan from your task post, a live work board tracks it, and each milestone is paid from escrow when you approve it.",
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

// Client plans come from shared/plans.js (the same catalogue the plan &
// billing page falls back to), so the page never queries data.
function clientPlanCard(plan, { summary, points, action, accent = false }) {
  const monthly = planPrice(plan, "month");
  const yearly = planPrice(plan, "year");
  const id = `pp-plan-${plan.plan_code}`;
  const price = plan.monthly_price_minor
    ? `<p class="pp-plan-price"><strong>${escape(monthly.amount)}</strong><span>${escape(`${monthly.per}, or ${yearly.amount} ${yearly.per}${yearly.note ? ` (${yearly.note})` : ""}`)}</span></p>`
    : '<p class="pp-plan-price"><strong>$0</strong><span>forever, with no card needed</span></p>';
  return `<article class="pp-plan${accent ? " is-accent" : ""} nx-reveal" aria-labelledby="${id}">
          <header><span class="pp-label">For clients</span><h2 id="${id}">${escape(plan.name)}</h2></header>
          ${price}
          <p class="pp-plan-summary">${escape(summary)}</p>
          <ul>${points.map((point) => `<li>${escape(point)}</li>`).join("")}</ul>
          ${action}
        </article>`;
}

export function pricingPage() {
  const [free, pro, team] = ["free", "pro", "team"].map((code) => PLAN_CATALOGUE.find((plan) => plan.plan_code === code));
  const oraMessages = Number(pro.ora_monthly_messages).toLocaleString("en-US");
  return page(
    "Pricing",
    "Hire for free. Add AI when it saves you time.",
    "Clients can post, hire and pay safely by hand on the Free plan. Pro and Team add every AI feature. Freelancers never pay a subscription: a 10% fee comes out of each released milestone.",
    `<div class="pp-page pp-pricing">
      <section class="pp-section" aria-labelledby="pp-client-plans">
        ${sectionHead("Client plans", "Three plans. Every new client starts with 14 days of Pro.", "Try every AI feature free for 14 days, with no card needed. Then stay on Free or choose a plan. Prices are in US dollars.", "pp-client-plans")}
        <div class="pp-plans pp-plans-3" data-nx-stagger>
        ${clientPlanCard(free, {
          summary: "Everything done by hand, end to end. No AI, no subscription, no posting fees.",
          points: ["Unlimited task posts and invitations", "Hire, message and send written agreements", "Milestones funded into escrow through Stripe", "Live work board, approvals and reviews", "Receipts and transaction history"],
          action: link("/signup/client?returnTo=/app/jobs/new", 'Post a task <b aria-hidden="true">↗</b>', "btn btn-outline"),
        })}
        ${clientPlanCard(pro, {
          summary: "Every AI feature for one person, on top of everything in Free.",
          points: ["Everything in Free", ...AI_FEATURES.map((feature) => feature.name), `About ${oraMessages} Ask Ora messages a month`],
          action: link("/signup/client", 'Start your free trial <b aria-hidden="true">↗</b>', "btn btn-lime"),
          accent: true,
        })}
        ${clientPlanCard(team, {
          summary: `Pro for up to ${team.seats} people in your company, on one bill.`,
          points: [`Everything in Pro, for up to ${team.seats} people`, `About ${oraMessages} Ask Ora messages a month for each person`, "Paid by your company’s owner, an admin or a billing member", "Seats go to active company members"],
          action: link("/signup/client", 'Start free, then add your team <b aria-hidden="true">↗</b>', "btn btn-outline"),
        })}
        </div>
      </section>

      <section class="pp-section" aria-labelledby="pp-ai-features">
        ${sectionHead("What Pro adds", "Every AI feature, in plain words.", "Free keeps a manual or rule-based way to do each of these, so nothing stops when a trial ends.", "pp-ai-features")}
        <div class="pp-grid pp-grid-3 pp-ai-grid" data-nx-stagger>${AI_FEATURES.map((feature, index) => `<article class="pp-card nx-reveal">
            <span class="pp-card-index">${String(index + 1).padStart(2, "0")}</span>
            <h3>${escape(feature.name)}</h3>
            <p><strong>With Pro:</strong> ${escape(feature.pro)}</p>
            <p><strong>On Free:</strong> ${escape(feature.free)}</p>
          </article>`).join("")}</div>
      </section>

      <section class="pp-section" aria-labelledby="pp-freelancer-pricing">
        ${sectionHead("For freelancers", "Free to join. One fee when work is paid.", "Freelancers don’t need a plan. GoWorkora earns only when a milestone is released.", "pp-freelancer-pricing")}
        <div class="pp-plans pp-plans-1">
        <article class="pp-plan is-accent nx-reveal" aria-labelledby="pp-plan-freelancers">
          <header><span class="pp-label">For freelancers</span><h2 id="pp-plan-freelancers">Freelancing</h2></header>
          <p class="pp-plan-price"><strong>10%</strong><span>of each released milestone, US$1 minimum</span></p>
          <p class="pp-plan-summary">Your profile is free. You start with ${GOSPARK_WELCOME_GRANT} Sparks, and each proposal to a public task uses ${GOSPARK_PROPOSAL_COST}. Proposals you are invited to send are free.</p>
          <ul>
            <li>Free public profile in talent search</li>
            <li>${GOSPARK_WELCOME_GRANT} Sparks when you join</li>
            <li>A written plan and checklist on every fixed-price contract</li>
            <li>Payouts through Stripe on client approval</li>
            <li>Reviews that build your public record</li>
          </ul>
          ${link("/signup/freelancer", 'Create your profile <b aria-hidden="true">↗</b>', "btn btn-outline")}
        </article>
        </div>
        <p class="pp-fineprint nx-reveal">Clients pay only the milestone amounts in their contract. GoWorkora’s fee comes out of the released payment, never on top of it.</p>
      </section>

      <section class="pp-section" aria-labelledby="pp-calc-section">
        ${sectionHead("Worked example", "What a milestone really costs.", "Type any amount to see how a milestone splits between the client, the freelancer and GoWorkora.", "pp-calc-section")}
        ${feeCalculator()}
      </section>

      <section class="pp-section" aria-labelledby="pp-packs-title">
        ${sectionHead("Spark packs", "Top up proposal credits when you need them.", `Buy a pack only if you run out of the ${GOSPARK_WELCOME_GRANT} free Sparks. One-off purchases through Stripe; no subscription.`, "pp-packs-title")}
        ${gosparkPacks()}
        <p class="pp-fineprint nx-reveal">Sparks have no cash value and cannot be withdrawn or transferred. They are spent only when a proposal is submitted.</p>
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
          ["What happens when my Pro trial ends?", "AI features switch off and your account moves to Free. Your tasks, contracts, messages and payments carry on as before, and you can upgrade at any time."],
          ["Can I cancel or change my plan?", "Yes. Open Settings, then Plan & billing, and choose Manage billing to update your card or cancel. A cancelled plan stays on until the end of the period you’ve paid for."],
          ["Do clients pay a fee on top of the milestone?", "No. The client funds exactly the agreed milestone amount. GoWorkora’s 10% is deducted from that amount when the milestone is released."],
          ["Do freelancers need a plan?", "No. Freelancers don’t pay a subscription. The only fee is 10% of each released milestone, and proposals to public tasks use Sparks."],
          ["Why is there a US$1 minimum fee?", "It only affects milestones under US$10, where 10% would come to less than US$1. Above that, the fee is exactly 10%."],
          ["Are taxes included?", "Prices are shown in US dollars before any taxes. Taxes and currency conversion can vary by country and payment method."],
          ["Do unused Sparks expire or get refunded?", "Sparks stay in your account until you use them. They have no cash value, so they cannot be withdrawn or refunded as money."],
          ["What does it cost if a contract ends early?", "Fees apply only to milestones that are released. A milestone that is never funded or released carries no fee."],
        ], { openFirst: true })}
      </section>

      ${ctaBand({ label: "Start free", title: "Try GoWorkora at no cost.", copy: "Create an account and post a task or build your profile. New clients get 14 days of Pro free, and you see every charge before you commit to it.", actions: [["Start hiring", "/signup/client"], ["Start freelancing", "/signup/freelancer"], ["How it works", "/how-it-works"]] })}
    </div>`,
    "GoWorkora pricing: a Free plan for clients that does everything by hand, Pro ($29 a month) and Team ($79 a month) with every AI feature and a 14-day free trial, a 10% fee on released milestones, and 20 free Sparks for new freelancers.",
  );
}

// ---------------------------------------------------------------------------
// About (absorbs the former Careers page).
// ---------------------------------------------------------------------------

export function aboutPage() {
  return page(
    "About GoWorkora",
    "We built a marketplace where AI writes the plan.",
    "Freelance work rarely fails because someone lacks talent. It fails because nobody wrote down what “done” means. GoWorkora uses AI so every contract starts with that written down.",
    `<div class="pp-page pp-about">
      <figure class="gw-footage pp-about-footage nx-reveal">${ambientVideoMarkup("freelancer-at-work", { label: "An independent professional working on a laptop" })}<figcaption>Video · <a href="${escape(FOOTAGE["freelancer-at-work"].source)}" target="_blank" rel="noopener noreferrer">${escape(FOOTAGE["freelancer-at-work"].credit)}</a></figcaption></figure>
      <section class="pp-section pp-split-section" aria-labelledby="pp-why-title">
        <div class="pp-split">
          <div class="nx-reveal">
            <span class="pp-label">Why we exist</span>
            <h2 id="pp-why-title">A good plan used to take an afternoon. Most projects never got one.</h2>
          </div>
          <div class="pp-prose nx-reveal">
            <p>Splitting a project into priced milestones, with dates and a clear test for each, is one of the surest ways to make freelance work go well. It is also tedious, so most clients skip it, and both sides find out at the deadline that they imagined different things.</p>
            <p>AI is good at exactly this kind of careful first draft. So on GoWorkora the plan is drafted for you in about a minute, and then it does real work: it becomes the freelancer's to-do list, the client's progress view, the approval checklist and the payment schedule.</p>
          </div>
        </div>
      </section>

      <section class="pp-section" aria-labelledby="pp-principles-title">
        ${sectionHead("What we believe", "Four principles behind every product decision.", "", "pp-principles-title")}
        ${cardGrid([
          { title: "AI assists, people decide", copy: "We use AI where it saves real effort and keep every decision that matters with a person: who to hire, what to accept, when to pay." },
          { title: "Write it down first", copy: "Agreeing what “done” means before work starts prevents more disputes than any process after it." },
          { title: "Show the work as it happens", copy: "Progress should be visible every day, not reported at the deadline." },
          { title: "Honest signals only", copy: "We do not publish invented reviews, logos or usage numbers. Ratings come from completed contracts." },
        ], { columns: 4 })}
      </section>

      <section class="pp-section" aria-labelledby="pp-who-title">
        ${sectionHead("Who it’s for", "Built clients first. Freelancers follow.", "", "pp-who-title")}
        <div class="pp-split pp-note-row">
          <article class="pp-note nx-reveal"><span class="pp-label">Clients</span><h3>Small teams without a project manager</h3><p>Founders and busy teams who need specialist help but don't have time to write a project plan or chase updates.</p>${link("/how-it-works?for=clients", 'How hiring works <b aria-hidden="true">→</b>', "pp-card-link")}</article>
          <article class="pp-note nx-reveal"><span class="pp-label">Freelancers</span><h3>Professionals tired of moving goalposts</h3><p>Independents who want the scope written down and the money committed before they start.</p>${link("/how-it-works?for=freelancers", 'How freelancing works <b aria-hidden="true">→</b>', "pp-card-link")}</article>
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
            <li><strong>Looking for freelance work?</strong><span>Browse open client tasks in ${link("/find-work", "Find Work")}.</span></li>
            <li><strong>Recruitment safety</strong><span>GoWorkora never asks candidates for an application fee, banking details or verification codes. Report anyone who does.</span></li>
          </ul>
        </div>
      </section>

      ${ctaBand({ label: "Talk to us", title: "Questions, partnerships or press?", copy: "Send us a message and it will reach the right person.", actions: [["Contact GoWorkora", "/contact"], ["Trust and safety", "/trust-and-safety"]] })}
    </div>`,
    "About GoWorkora: a freelance marketplace where AI drafts every contract's plan, so both sides agree what “done” means before work starts.",
  );
}

// ---------------------------------------------------------------------------
// Trust and safety
// ---------------------------------------------------------------------------

export function trustPage() {
  return page(
    "Trust and safety",
    "Safeguards built into every contract, including the AI.",
    "GoWorkora protects payments, conversations, accounts and the AI planner by design. Here is what the platform enforces, what we ask of you and how to report a problem.",
    `<div class="pp-page pp-trust">
      <section class="pp-section" aria-labelledby="pp-safeguards">
        ${sectionHead("What the platform enforces", "Protection that doesn’t depend on good intentions.", "", "pp-safeguards")}
        ${cardGrid(PROTECTIONS, { columns: 3 })}
      </section>

      <section class="pp-section" aria-labelledby="pp-ai-title">
        ${sectionHead("How the AI is used", "An assistant on a short leash.", "", "pp-ai-title")}
        ${cardGrid(AI_SAFEGUARDS, { columns: 4 })}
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
            <li><strong>Pay to apply or to “unlock” a task</strong><span>The only proposal cost is Sparks, shown inside GoWorkora.</span></li>
            <li><strong>Start work before a milestone is funded</strong><span>Check the contract shows the milestone as funded first.</span></li>
          </ul>
        </div>
      </section>

      <section class="pp-section" aria-labelledby="pp-report-title">
        ${sectionHead("When something goes wrong", "Three ways to get help.", "", "pp-report-title")}
        ${cardGrid([
          { title: "Report a concern", copy: "Report an unsafe message from the conversation itself, or report a task or profile through the contact form. Moderators can hide content and restrict accounts.", path: "/contact?subject=safety-report", action: "Report a concern" },
          { title: "Open a dispute", copy: "For a disagreement about a funded milestone, open a dispute from the contract. Funds stay put while the team reviews the record.", path: "/help/contracts-and-milestones", action: "How disputes work" },
          { title: "Contact support", copy: "For account access or payment questions, send us the details and a reference number if you have one. Never include codes or passwords.", path: "/contact?subject=support", action: "Contact support" },
        ], { columns: 3 })}
      </section>

      ${ctaBand({ label: "Report a concern", title: "Seen something that doesn’t look right?", copy: "Tell us what happened and include any links or reference numbers so the team can act quickly.", actions: [["Report a concern", "/contact?subject=safety-report"], ["Safety help", "/help/trust-and-safety"]] })}
    </div>`,
    "How GoWorkora keeps clients and freelancers safe: milestone escrow, private messaging, secure sign-in, moderation, dispute review and limits on what the AI planner can see and do.",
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
    description: "Create a client account, post your first task and hire with milestone escrow.",
    steps: [
      ["Create your account", "Sign up as a client with your work email. We send a one-time code to sign you in; you can add a password later in Security settings."],
      ["Complete your company profile", "Add your company name, what you do and where you are. Freelancers use this to judge whether the work is a good fit."],
      ["Post a task or invite talent", "Describe the outcome, skills, budget and timing, then publish. You can also invite freelancers from Find Talent."],
      ["Hire, plan and fund", "Accept a proposal, draft the milestones with AI on the new contract, then fund the first one. Work starts once it is funded."],
    ],
    tips: ["The task post is what the AI plans from, so describe the outcome and what you'll check.", "Keep all messages and payments on GoWorkora so escrow and disputes stay available."],
    related: ["plan-a-contract-with-ai", "contracts-and-milestones"],
  },
  {
    slug: "plan-a-contract-with-ai", category: "Contracts and milestones", title: "Plan a contract with AI",
    description: "Draft milestones, prices, due dates, checklists and to-dos from your task post.",
    steps: [
      ["Open the contract", "AI planning is on fixed-price contracts, for the client. Open the contract and find “Turn the task post into a delivery plan”."],
      ["Draft the plan", "Choose “Draft a plan with AI”. In about a minute you'll see a summary, questions worth settling, and one to eight milestones covering the money not yet planned."],
      ["Read it with the freelancer in mind", "Check the “done means” list on each milestone. That is what you'll approve the work against, so it should match what you both expect."],
      ["Use it, or draft again", "Choose “Use this plan” to save it, “Draft again” for a new version, or “Discard” to plan by hand. Nothing is saved until you choose."],
      ["Adjust before funding", "Saved milestones stay editable, and can be cancelled, until you fund them. To-dos can be changed at any time."],
    ],
    tips: ["Each client can draft up to 20 plans a day.", "If the contract value goes up, draft again to plan only the new, unplanned amount.", "The AI sees the task post and contract terms only, never your messages or files."],
    related: ["track-progress-on-the-work-board", "contracts-and-milestones"],
  },
  {
    slug: "track-progress-on-the-work-board", category: "Contracts and milestones", title: "Track progress on the work board",
    description: "What the work board shows, what each label means and what to do when a milestone is at risk.",
    steps: [
      ["Find the board", "Open a contract and go to Work board. Clients and freelancers see the same board."],
      ["Move to-dos (freelancers)", "Move each to-do from “To do” to “In progress” to “Done” as you work. The client sees the change straight away."],
      ["Read the labels (clients)", "Each milestone shows On track, At risk, Overdue, Awaiting your review, Not started or Complete."],
      ["Act on At risk", "At risk means under 70% done with three days or less to go. Message the freelancer to agree a fix while there's still time."],
    ],
    tips: ["Progress is weighted by hour estimates when every to-do has one.", "To-dos can be added, edited or removed at any time without changing the milestone price."],
    related: ["plan-a-contract-with-ai", "contracts-and-milestones"],
  },
  {
    slug: "freelancer-getting-started", category: "Getting started", title: "Set up a profile that gets hired",
    description: "Build a complete public profile and send your first proposals.",
    steps: [
      ["Verify your email", "Sign up as a freelancer. We email a one-time code to confirm the address and sign you in."],
      ["Write a focused profile", "Choose a specific professional title, a short summary of the problems you solve, your skills, hourly rate and availability."],
      ["Show relevant work", "Add portfolio items you have permission to share. Real examples matter more than long lists of skills."],
      ["Send considered proposals", `You start with ${GOSPARK_WELCOME_GRANT} Sparks. Each proposal to a public task uses ${GOSPARK_PROPOSAL_COST}, so pick tasks that match your strengths.`],
    ],
    tips: ["Answer the client’s brief directly in the first two sentences.", "Set your availability honestly so clients know when you can start.", "Connect your Stripe account early so payouts are not delayed."],
    related: ["gosparks-and-fees", "jobs-and-proposals"],
  },
  {
    slug: "gosparks-and-fees", category: "Payments", title: "Sparks and fees explained",
    description: `What Sparks cost, when they are used, and how the 10% platform fee works.`,
    steps: [
      ["Your welcome Sparks", `Every freelancer account receives ${GOSPARK_WELCOME_GRANT} Sparks when it is created.`],
      ["Applying to tasks", `Submitting a proposal to a public task uses ${GOSPARK_PROPOSAL_COST} Sparks. Responding to a client’s invitation is free.`],
      ["Topping up", "Buy 20 Sparks for US$4, 50 for US$8 or 100 for US$13 from Sparks in your account. Purchases are processed by Stripe."],
      ["The platform fee", "When a milestone is released, by the client or automatically after the 7-day review period, GoWorkora keeps 10% of the milestone amount (minimum US$1) and the rest is paid to you."],
    ],
    tips: ["Sparks have no cash value and cannot be withdrawn or transferred.", "Sparks are spent only when a proposal is actually submitted.", "Clients do not pay a fee on top of the milestone amount."],
    related: ["earnings-and-payments", "jobs-and-proposals"],
  },
  {
    slug: "jobs-and-proposals", category: "Tasks and proposals", title: "How tasks and proposals work",
    description: "Publishing tasks, sending proposals and what each side can see.",
    steps: [
      ["Drafts are private", "A client’s draft task is visible only to authorised people at that company until it is published."],
      ["Published tasks are public", "Anyone can read a published task. Freelancers need an account to submit a proposal."],
      ["One proposal per task", "A freelancer can have one active proposal per task, and can withdraw it before it is accepted."],
      ["Closed tasks stop accepting proposals", "When a client closes a task or the deadline passes, new proposals are no longer possible."],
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
      ["Review", "The client checks the submission against the milestone's “done means” list, then approves it or requests changes."],
      ["Release or dispute", "The client releases the approved payment to the freelancer, less the 10% fee. If the client doesn't review the work within 7 days and the delivery check found every agreed point met, it is approved and released automatically, as both sides agreed. If you cannot agree, either side can open a dispute for the GoWorkora team to review."],
    ],
    tips: ["Opening a dispute does not move money by itself; funds stay put during the review.", "Keep decisions in contract messages so the record is complete if a review is needed."],
    related: ["earnings-and-payments", "trust-and-safety"],
  },
  {
    slug: "earnings-and-payments", category: "Payments", title: "Getting paid and paying safely",
    description: "Funding milestones, payout setup and what each payment status means.",
    steps: [
      ["Set up payouts", "Freelancers connect a Stripe account from Earnings. Stripe verifies your identity and bank details; GoWorkora never stores full bank or card numbers."],
      ["Funded is not paid", "A funded milestone is held in escrow. It becomes earnings only once it is released."],
      ["Released", "When the client releases it, or automatically 7 days after submission if the client doesn't review it and the delivery check found every agreed point met, the milestone amount minus the 10% fee is transferred to your Stripe account. Stripe then pays out on its schedule."],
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
    description: "How to report suspicious profiles, tasks, messages or payment requests.",
    feedbackSlug: "report-a-safety-concern",
    steps: [
      ["Report the message", "In a conversation, use “Report this message”. It goes straight to our moderators with the context attached."],
      ["Report a task or profile", "Choose “Safety report” on the contact form and include the link, any reference numbers and what happened."],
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
    "Short, practical answers about accounts, hiring, AI plans, the work board, payments and safety.",
    `<div class="pp-page pp-help">
      <label class="pp-search nx-reveal"><span class="pp-label">Search help</span><input type="search" data-filter-cards placeholder="Try “AI plan”, “at risk” or “escrow”" autocomplete="off"></label>
      <p class="pp-search-empty" data-filter-empty hidden>No articles match that search. Try another word or ${link("/contact?subject=support", "contact support")}.</p>
      ${categories.map((category) => `<section class="pp-help-group" data-filter-group>
        <h2 class="pp-label nx-reveal">${escape(category)}</h2>
        <div class="pp-link-grid" data-nx-stagger>${HELP_ARTICLES.filter((article) => article.category === category).map((article) => `<a class="pp-link-card nx-reveal" data-filter-item href="/help/${escape(article.slug)}" data-route="/help/${escape(article.slug)}"><strong>${escape(article.title)}</strong><span>${escape(article.description)}</span><b aria-hidden="true">→</b></a>`).join("")}</div>
      </section>`).join("")}
      ${ctaBand({ label: "Still stuck?", title: "Talk to a person.", copy: "Send the support team your question. Include any reference numbers, but never codes or passwords.", actions: [["Contact support", "/contact?subject=support"], ["Trust and safety", "/trust-and-safety"]] })}
    </div>`,
    "GoWorkora Help Centre: answers about accounts, hiring, AI contract plans, the work board, Sparks, payments and safety.",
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
    slug: "write-a-clear-project-brief", category: "Hiring", minutes: 5, published: "27 November 2026",
    title: "Write a task post the AI can turn into a great plan",
    description: "Your task post is what the AI plans from. Five things that make the difference between a vague plan and a sharp one.",
    sections: [
      ["Start with the outcome", "Describe the result and who it's for, not just the steps. “Customers can book appointments online” gives the AI something to plan towards; “build a booking page” doesn't."],
      ["Say how you'll judge it", "Write the checks you'll make before you pay: “works on mobile”, “matches our brand colours”, “handles 50 bookings a day”. The AI turns these into each milestone's “done means” list."],
      ["Name the stages you already know", "If you know it should be wireframes first, then design, then build, say so. The AI will follow your stages instead of guessing."],
      ["Share the constraints", "Tools, systems, deadlines and must-haves belong in the post. Hidden constraints are the most common reason a plan needs redrafting."],
      ["Leave the splitting to the AI", "You don't need to price each stage or set dates. Give a total budget and a deadline, and the AI does the arithmetic so the milestones add up exactly."],
    ],
  },
  {
    slug: "review-an-ai-plan", category: "Hiring", minutes: 4, published: "27 November 2026",
    title: "Review an AI plan before you use it",
    description: "A two-minute check that catches most problems before any money moves.",
    sections: [
      ["Answer the questions first", "The plan opens with questions the AI couldn't answer from your post. Settle them with the freelancer; they are usually where misunderstandings hide."],
      ["Read every “done means” list", "Each item should be something you can check in a minute: a link that opens, a page that loads, a file in the right format. Vague items like “high quality” are worth redrafting."],
      ["Check the first milestone is small", "A short first milestone lets you test the working relationship before most of the budget is committed."],
      ["Sense-check the dates", "Due dates sit inside your deadline, but only you know about holidays and launches. Edit any milestone before you fund it."],
      ["Show it to the freelancer", "The plan becomes their work board. A quick “does this look right?” message now saves a revision later."],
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
      ["Clarify before you hire", "Use proposal messages to settle scope and timing. The AI plan works from your task post, so anything important you agree should also be in it."],
    ],
  },
  {
    slug: "catch-problems-early-with-the-work-board", category: "Delivery", minutes: 4, published: "27 November 2026",
    title: "Catch problems early with the work board",
    description: "How to use live progress without micromanaging.",
    sections: [
      ["Look twice a week, not twice a day", "The board updates as to-dos move. A quick look on Monday and Thursday catches almost everything without hovering."],
      ["Treat At risk as a conversation", "At risk means a milestone is under 70% done with three days or less to go. Ask what's blocking it; it is often something only you can unblock."],
      ["Agree what changes", "Less scope, more time or a split milestone are all fine if you agree them in writing. Keep the decision in the contract messages."],
      ["Review fast when it lands", "“Awaiting your review” means the freelancer is waiting on you. Checking against the list promptly keeps good freelancers keen."],
    ],
  },
  {
    slug: "write-proposals-that-win", category: "Freelancing", minutes: 5, published: "18 November 2026",
    title: "Write proposals that win work (and save Sparks)",
    description: "Every proposal costs Sparks, so make each one count.",
    sections: [
      ["Choose tasks you can win", `Each proposal to a public task uses ${GOSPARK_PROPOSAL_COST} Sparks. Apply where your skills and evidence clearly match the brief.`],
      ["Answer the brief in the first lines", "Clients skim. Open with their outcome and how you would deliver it, not with your biography."],
      ["Show one relevant example", "One piece of work that resembles the client’s problem beats ten unrelated links."],
      ["Say how you'd stage the work", "Once you're hired, the client's AI plan splits the work into milestones. Explaining the stages you'd use shows you've thought it through, and the client can add them to the task post."],
      ["Ask one good question", "A thoughtful question shows you have read the brief and starts a conversation."],
    ],
  },
];

export function guidesIndexPage() {
  return page(
    "Guides",
    "Get more out of AI-planned work.",
    "Short, practical advice on writing posts the AI can plan from, reviewing a plan, tracking progress and winning work. Written by the GoWorkora team.",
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
    "GoWorkora guides on writing task posts for AI planning, reviewing an AI plan, comparing proposals, using the work board and winning work.",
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
        <div class="pp-aside-cta"><strong>Put it into practice</strong><span>Post a task free and get an AI plan when you hire.</span>${link("/how-it-works", "How GoWorkora works", "btn btn-outline")}</div>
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
