import {
  GUIDES,
  HELP_ARTICLES,
  aboutPage,
  accessibilityPage,
  bindPublicContent,
  guidePage,
  guidesIndexPage,
  helpArticlePage,
  helpIndexPage,
  howItWorksPage,
  pricingPage,
  trustPage,
} from "./public-content.js";
import { bindReveals, playPageEnter } from "./public-motion.js";
import {
  TALENT_REQUEST_BUDGETS,
  TALENT_REQUEST_PATH,
  TALENT_REQUEST_SOURCES,
  TALENT_REQUEST_TIMEFRAMES,
  foundingCategory,
  talentRequestErrorMessage,
  talentRequestPath,
  talentRequestRpcArgs,
  validateTalentRequest,
} from "../shared/founding-beta.js?v=founding-beta-20261125";
import { MARKETPLACE_CATEGORIES } from "../shared/categories.js";

const ENQUIRIES = [
  ["hiring-freelancers", "Hiring freelancers"],
  ["becoming-a-freelancer", "Becoming a freelancer"],
  ["managed-services", "Managed services"],
  ["sales", "Sales"],
  ["support", "Account support"],
  ["payment-support", "Payment support"],
  ["safety-report", "Safety report"],
  ["partnership", "Partnership"],
  ["media", "Media"],
  ["other", "Other"],
];

const MANAGED_SERVICES = [
  {
    slug: "customer-experience",
    code: "CX",
    name: "Managed Customer Experience",
    summary: "Build a dependable customer-care operation across the channels and hours your business actually needs.",
    challenge: "Support demand grows faster than internal capacity, creating uneven response quality, overloaded teams and limited visibility into recurring customer issues.",
    approach: "GoWorkora helps define the service model, assemble suitable support professionals and establish client-approved playbooks, escalation paths, quality reviews and reporting rhythms.",
    outcomes: ["More predictable queue coverage", "Consistent response and escalation standards", "Clearer insight into demand and service quality"],
    deliverables: ["Channel and coverage plan", "Knowledge-base and response workflows", "Quality review scorecard", "Weekly service reporting"],
    bestFor: "Customer support, member services and customer-success operations",
    launch: "Planning range: 3–5 weeks",
    coverage: "Dedicated or blended coverage",
  },
  {
    slug: "healthcare-operations",
    code: "HC",
    name: "Healthcare Operations Support",
    summary: "Extend non-clinical healthcare administration with carefully scoped remote operational support.",
    challenge: "Scheduling, referral coordination and administrative follow-up can consume skilled internal capacity and make patient-facing workflows harder to manage.",
    approach: "We help map permitted non-clinical tasks, access requirements and escalation rules before sourcing professionals for scheduling, verification support, records coordination and service administration.",
    outcomes: ["More consistent administrative follow-up", "Documented handoffs and escalation routes", "Capacity aligned to approved non-clinical work"],
    deliverables: ["Workflow and access map", "Scheduling or verification playbooks", "Exception and escalation register", "Quality and workload review"],
    bestFor: "Clinics, care networks and healthcare service organisations",
    launch: "Planning range: 4–6 weeks",
    coverage: "Subject to scope and compliance review",
  },
  {
    slug: "finance-back-office",
    code: "FO",
    name: "Finance & Back-Office Operations",
    summary: "Create an organised processing layer for repeatable finance administration and business support.",
    challenge: "Routine reconciliation preparation, document control and transaction follow-up often sit across inboxes and spreadsheets without clear ownership.",
    approach: "GoWorkora can structure repeatable workflows for invoice administration, accounts coordination, record preparation and operational follow-up under your approval controls.",
    outcomes: ["Cleaner processing queues", "Traceable review and approval handoffs", "Fewer unowned administrative exceptions"],
    deliverables: ["Process and control checklist", "Queue ownership model", "Exception tracking workflow", "Period-end support pack"],
    bestFor: "Finance administration, shared services and growing back offices",
    launch: "Planning range: 3–5 weeks",
    coverage: "Operational support, not financial advice",
  },
  {
    slug: "revenue-operations",
    code: "RO",
    name: "Revenue Operations & CRM",
    summary: "Keep leads, customer records and commercial handoffs organised from first contact to reporting.",
    challenge: "Inconsistent CRM data and unclear handoffs make pipeline reporting unreliable and leave valuable follow-up dependent on individual habits.",
    approach: "We can help establish lead-routing rules, CRM hygiene routines, sales-administration workflows and reporting support around your approved commercial process.",
    outcomes: ["More reliable pipeline records", "Faster ownership of follow-up tasks", "Consistent commercial reporting inputs"],
    deliverables: ["CRM workflow map", "Data-quality standards", "Lead and opportunity routing rules", "Pipeline reporting cadence"],
    bestFor: "Sales operations, account teams and service businesses",
    launch: "Planning range: 3–5 weeks",
    coverage: "Project, fractional or dedicated support",
  },
  {
    slug: "it-helpdesk",
    code: "IT",
    name: "IT Helpdesk & Systems Support",
    summary: "Add structured first-line technical support and systems administration around approved tools and policies.",
    challenge: "Internal technology teams lose focus when access requests, common incidents and routine administration arrive through fragmented channels.",
    approach: "GoWorkora can support a documented service desk model with approved request categories, triage guidance, access workflows, escalation thresholds and service reporting.",
    outcomes: ["A clearer path for routine requests", "Consistent triage and escalation", "Better visibility into recurring issues"],
    deliverables: ["Service catalogue and request intake", "Triage and escalation matrix", "Access and asset procedures", "Incident trend reporting"],
    bestFor: "Distributed teams, SaaS companies and internal IT functions",
    launch: "Planning range: 4–6 weeks",
    coverage: "First-line support with agreed escalation",
  },
  {
    slug: "data-quality",
    code: "DQ",
    name: "Data, Reporting & Quality Operations",
    summary: "Turn recurring data checks, operational reporting and quality reviews into a managed rhythm.",
    challenge: "Business reporting becomes slow and inconsistent when source data, validation rules and review ownership are not clearly defined.",
    approach: "We help translate reporting and quality requirements into repeatable preparation, validation, sampling and exception-management workflows.",
    outcomes: ["Repeatable reporting cycles", "Visible data-quality exceptions", "Documented review criteria and ownership"],
    deliverables: ["Source and metric register", "Validation and sampling rules", "Reporting production calendar", "Issue and correction log"],
    bestFor: "Operations, service quality and management reporting teams",
    launch: "Planning range: 2–4 weeks",
    coverage: "Recurring cycles or defined reporting projects",
  },
  {
    slug: "product-engineering",
    code: "PE",
    name: "Product & Engineering Delivery Pods",
    summary: "Add coordinated product, engineering and quality capacity around a defined roadmap or delivery backlog.",
    challenge: "A roadmap can stall when design, development, testing and delivery coordination are sourced separately without one working cadence.",
    approach: "GoWorkora can assemble a role-based delivery pod and align backlog ownership, review checkpoints, quality expectations and release communication to your team.",
    outcomes: ["A coordinated cross-functional delivery cadence", "Reviewable milestones and acceptance criteria", "Clear ownership across build and quality work"],
    deliverables: ["Role and responsibility map", "Delivery backlog and milestone plan", "Quality and review checkpoints", "Release and handover record"],
    bestFor: "Product teams, digital programmes and internal platforms",
    launch: "Planning range: 4–7 weeks",
    coverage: "Milestone-based or dedicated pod",
  },
  {
    slug: "executive-operations",
    code: "EO",
    name: "Executive & Business Operations",
    summary: "Give leaders a reliable operating layer for coordination, research and recurring administrative work.",
    challenge: "High-value priorities compete with calendar, inbox, research, meeting and project follow-up that still require judgement and consistent ownership.",
    approach: "We help define an executive-support or virtual-operations scope with communication protocols, decision boundaries, recurring routines and progress visibility.",
    outcomes: ["More protected leadership capacity", "Reliable follow-through on recurring work", "Clear communication and decision boundaries"],
    deliverables: ["Operating preferences and protocol", "Calendar and inbox workflows", "Meeting and action tracking", "Weekly priorities review"],
    bestFor: "Executives, founders and distributed operating teams",
    launch: "Planning range: 2–4 weeks",
    coverage: "Fractional or dedicated support",
  },
];

const MANAGED_ENGAGEMENTS = [
  {
    slug: "launch-sprint",
    name: "Launch sprint",
    label: "Defined setup",
    description: "Map one workflow, define controls and stand up an initial operating team around a bounded requirement.",
    includes: ["Scope and workflow design", "Role and capacity plan", "Initial onboarding support"],
  },
  {
    slug: "dedicated-team",
    name: "Dedicated team",
    label: "Ongoing capacity",
    description: "Create stable, named capacity with agreed coverage, responsibilities and direct working routines.",
    includes: ["Curated role-based team", "Agreed operating cadence", "Performance review rhythm"],
  },
  {
    slug: "managed-function",
    name: "Managed function",
    label: "Outcome-led operation",
    description: "Combine people, workflow governance, quality review and service reporting under a scoped operating model.",
    includes: ["Delivery ownership", "Quality and exception management", "Capacity and continuity planning"],
  },
];

const LEGAL = {
  "/terms": ["Terms", [
    ["Acceptance and eligibility", "Account creation and platform use are subject to approved legal terms, age and authority requirements."],
    ["Accounts", "Users are responsible for accurate information, authorised access and protecting verification credentials."],
    ["Marketplace role", "GoWorkora provides marketplace and managed-service workflows; the exact contractual role must be approved in final legal language."],
    ["Clients and freelancers", "Each party is responsible for lawful scope, accurate representations, professional conduct and agreed deliverables."],
    ["Fees and payments", "Applicable fees and supported payment processes must be displayed before commitment. Final refund and payout terms require legal approval."],
    ["Contracts, disputes and reviews", "Structured workflows preserve important states but do not replace professional or legal advice."],
    ["Prohibited conduct", "Fraud, impersonation, harassment, illegal work, credential sharing and attempts to bypass security controls are prohibited."],
    ["Intellectual property and confidentiality", "Final ownership, licences and confidentiality provisions must be agreed and legally reviewed."],
    ["Termination, disclaimers and liability", "Suspension, termination, warranty, liability and governing-law language remains subject to counsel approval."],
  ]],
  "/privacy": ["Privacy Notice", [
    ["Data collected", "GoWorkora processes account, profile, job, proposal, contract, message, file, support and technical log data needed for platform operation."],
    ["Payments", "Stripe processes payment and connected-account data. GoWorkora stores required identifiers and status information, not full bank or card details."],
    ["Service providers", "Supabase, Stripe, Resend, Amazon Web Services and GitHub Pages process relevant data for authentication, hosting, payments and email."],
    ["Usage statistics", "GoWorkora keeps anonymous, cookie-free usage statistics (page type, referring website, campaign tags, device type and signed-in status) to improve the service. They exclude IP addresses, account identity and full page addresses, and Do Not Track and Global Privacy Control signals are respected."],
    ["Uses and sharing", "Data is used to provide, secure, support and improve the service and is shared only for defined operational, legal or safety purposes."],
    ["Retention and rights", "Final retention schedules, legal bases and jurisdiction-specific user rights require legal approval."],
    ["International processing and security", "Providers may process data across regions. Technical controls reduce risk but no system can promise absolute security."],
    ["Children and contact", "Eligibility and formal privacy-contact details must be confirmed in the approved notice."],
  ]],
  "/cookies": ["Cookie Policy", [
    ["Essential storage", "GoWorkora uses browser storage and cookies needed for Supabase authentication, session continuity, security and preferences."],
    ["Analytics", "GoWorkora counts anonymous page views and sign-up steps without cookies or any other storage on your device. It records the page type, the referring website, campaign tags, device type and whether you are signed in, and never your IP address, account identity or full page address. Browsers that send Do Not Track or Global Privacy Control are not counted."],
    ["Third parties", "Supabase and Stripe may use necessary storage in their hosted flows under their own notices."],
    ["Managing preferences", "Blocking essential authentication storage may prevent sign-in and protected workflows from functioning."],
    ["Retention and contact", "Specific storage durations and the formal contact point require legal review before launch."],
  ]],
};

function escape(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function slugify(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function routePage(eyebrow, title, intro, body, actions = [], description = intro) {
  return { eyebrow, title, intro, body, actions, description };
}

function managedContactPath({ service = "", engagement = "" } = {}) {
  const query = new URLSearchParams({ subject: "managed-services" });
  if (service) query.set("service", service);
  if (engagement) query.set("engagement", engagement);
  return `/contact?${query.toString()}`;
}

function managedServicesPage(search = "") {
  const requestedService = new URLSearchParams(search).get("service");
  const activeService = MANAGED_SERVICES.find((service) => service.slug === requestedService) || MANAGED_SERVICES[0];
  const serviceTabs = MANAGED_SERVICES.map((service) => {
    const selected = service.slug === activeService.slug;
    return `<button id="managed-service-tab-${escape(service.slug)}" class="ms-service-tab" type="button" role="tab" aria-selected="${selected}" aria-controls="managed-service-panel-${escape(service.slug)}" tabindex="${selected ? "0" : "-1"}" data-managed-service-tab="${escape(service.slug)}">
      <span>${escape(service.code)}</span><strong>${escape(service.name)}</strong><small>${escape(service.summary)}</small>
    </button>`;
  }).join("");
  const servicePanels = MANAGED_SERVICES.map((service) => {
    const selected = service.slug === activeService.slug;
    return `<section id="managed-service-panel-${escape(service.slug)}" class="ms-service-panel" role="tabpanel" aria-labelledby="managed-service-tab-${escape(service.slug)}" data-managed-service-panel="${escape(service.slug)}"${selected ? "" : " hidden"}>
      <div class="ms-service-heading">
        <div><span>${escape(service.code)} · Managed service</span><h3>${escape(service.name)}</h3><p>${escape(service.summary)}</p></div>
        <a class="btn btn-lime" href="${escape(managedContactPath({ service: service.slug }))}" data-route="${escape(managedContactPath({ service: service.slug }))}">Discuss this service <b aria-hidden="true">↗</b></a>
      </div>
      <div class="ms-service-narrative">
        <article><small>The operating challenge</small><p>${escape(service.challenge)}</p></article>
        <article><small>How GoWorkora can help</small><p>${escape(service.approach)}</p></article>
      </div>
      <div class="ms-service-detail-grid">
        <section><span>Designed outcomes</span><ul>${service.outcomes.map((item) => `<li>${escape(item)}</li>`).join("")}</ul></section>
        <section><span>Typical scoped deliverables</span><ul>${service.deliverables.map((item) => `<li>${escape(item)}</li>`).join("")}</ul></section>
        <aside>
          <small>Best suited to</small><strong>${escape(service.bestFor)}</strong>
          <small>Launch planning</small><strong>${escape(service.launch)}</strong>
          <small>Engagement shape</small><strong>${escape(service.coverage)}</strong>
        </aside>
      </div>
    </section>`;
  }).join("");
  const engagementCards = MANAGED_ENGAGEMENTS.map((engagement, index) => `<article class="ms-model-card${index === 1 ? " featured" : ""}">
    <div><span>0${index + 1}</span><small>${escape(engagement.label)}</small></div>
    <h3>${escape(engagement.name)}</h3><p>${escape(engagement.description)}</p>
    <ul>${engagement.includes.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>
    <a href="${escape(managedContactPath({ engagement: engagement.slug }))}" data-route="${escape(managedContactPath({ engagement: engagement.slug }))}">Scope this model <b aria-hidden="true">→</b></a>
  </article>`).join("");

  return routePage(
    "Managed services",
    "Your operation, staffed and managed.",
    "Build dependable remote capacity with a clear scope, accountable delivery and the right level of GoWorkora support.",
    `<div class="managed-services-page">
      <section class="ms-principles" aria-label="Managed service foundations">
        <article><span>01</span><strong>Scope before staffing</strong><p>Define outcomes, ownership, systems and decision boundaries before a team is proposed.</p></article>
        <article><span>02</span><strong>Curated for the work</strong><p>Review suitable professionals against the role, coverage and operating context you approve.</p></article>
        <article><span>03</span><strong>Visible operations</strong><p>Use documented workflows, checkpoints and reporting instead of relying on informal handoffs.</p></article>
        <article><span>04</span><strong>Support that can evolve</strong><p>Start with a bounded scope and review capacity as demand, process and priorities change.</p></article>
      </section>

      <section class="ms-catalogue" aria-labelledby="managed-service-catalogue-title">
        <header class="ms-section-heading"><span>Service catalogue</span><h2 id="managed-service-catalogue-title">Choose the operating function you need to strengthen.</h2><p>Every option is a starting point. The final team, controls, hours, responsibilities and commercial terms are confirmed in a written scope.</p></header>
        <div class="ms-service-tabs" role="tablist" aria-label="Managed service options">${serviceTabs}</div>
        <div class="ms-service-panels">${servicePanels}</div>
      </section>

      <section class="ms-models" aria-labelledby="managed-engagement-title">
        <header class="ms-section-heading"><span>Engagement options</span><h2 id="managed-engagement-title">Choose how much operating ownership you need.</h2><p>Commercial terms are quoted after scope. No team, timeline or compliance requirement is treated as agreed until it appears in the written plan.</p></header>
        <div class="ms-model-grid">${engagementCards}</div>
      </section>

      <section class="ms-process" aria-labelledby="managed-process-title">
        <div class="ms-process-intro"><span>Operating model</span><h2 id="managed-process-title">From requirement to a working service.</h2><p>A practical sequence keeps people, process and accountability connected from the start.</p><a href="${escape(managedContactPath())}" data-route="${escape(managedContactPath())}">Start a scoped conversation <b aria-hidden="true">↗</b></a></div>
        <ol>
          <li><span>01</span><div><strong>Discover</strong><p>Confirm outcomes, volumes, hours, systems, risks and success criteria.</p></div></li>
          <li><span>02</span><div><strong>Design</strong><p>Define roles, workflows, access boundaries, governance and a commercial scope.</p></div></li>
          <li><span>03</span><div><strong>Launch</strong><p>Review the proposed team, complete approved onboarding and begin with controlled handoffs.</p></div></li>
          <li><span>04</span><div><strong>Improve</strong><p>Review quality, capacity, exceptions and priorities through the agreed service rhythm.</p></div></li>
        </ol>
      </section>

      <section class="ms-assurance" aria-labelledby="managed-assurance-title">
        <div><span>Responsible delivery</span><h2 id="managed-assurance-title">Controls belong inside the service design.</h2><p>GoWorkora assesses access, privacy, security and regulatory needs during scoping. Any certification, jurisdictional requirement or service-level commitment must be verified and agreed in writing.</p></div>
        <ul><li>Role and access boundaries</li><li>Documented escalation paths</li><li>Quality and exception reviews</li><li>Business continuity planning where scoped</li></ul>
      </section>

      <section class="ms-faq" aria-labelledby="managed-faq-title">
        <header class="ms-section-heading"><span>Practical answers</span><h2 id="managed-faq-title">Before you request a managed plan.</h2></header>
        <div>
          <details><summary>Is this the same as hiring one freelancer?</summary><p>No. Marketplace hiring lets you select and manage an individual directly. A managed scope can add workflow design, coordinated recruitment, onboarding support, operating cadence, quality review or broader delivery ownership.</p></details>
          <details><summary>Can we start with a small scope?</summary><p>Yes. A bounded workflow or launch sprint is often the clearest way to validate responsibilities, demand and working routines before considering longer-term capacity.</p></details>
          <details><summary>Do you publish standard prices?</summary><p>Not for managed services. Team shape, region, coverage hours, systems, governance and risk requirements materially affect the scope, so pricing is provided through a written quote.</p></details>
          <details><summary>Can GoWorkora support regulated work?</summary><p>Potentially, but only after the specific tasks, data, access, jurisdiction and control requirements are reviewed. The page does not represent certification or legal compliance by default.</p></details>
        </div>
      </section>
    </div>`,
    [["Request a managed plan", managedContactPath()], ["Explore the client workflow", "/how-it-works/clients"]],
    "Explore GoWorkora managed services for customer experience, healthcare operations, finance administration, revenue operations, IT support, data quality, product delivery and executive operations.",
  );
}

async function loadCategories(supabase) {
  if (!supabase) return { items: [], error: true };
  const [skills, jobs] = await Promise.all([
    supabase.from("skills").select("name,slug,category").eq("is_active", true).order("category"),
    supabase.from("jobs").select("category").eq("status", "published").eq("visibility", "public").eq("moderation_status", "visible"),
  ]);
  // Categories remain useful when one optional marketplace source is unavailable
  // (for example, while an additive moderation migration is still being applied).
  // RLS remains the source of truth for every row returned by either query.
  if (skills.error && jobs.error) return { items: [], error: true };
  const groups = new Map();
  for (const skill of skills.error ? [] : skills.data || []) {
    const name = skill.category || "Other";
    const current = groups.get(name) || { name, slug: slugify(name), skills: [], jobs: 0 };
    current.skills.push(skill.name);
    groups.set(name, current);
  }
  for (const job of jobs.error ? [] : jobs.data || []) {
    const name = job.category || "Other";
    const current = groups.get(name) || { name, slug: slugify(name), skills: [], jobs: 0 };
    current.jobs += 1;
    groups.set(name, current);
  }
  return { items: [...groups.values()], error: false, partial: Boolean(skills.error || jobs.error) };
}

function contactForm(search = "") {
  const query = new URLSearchParams(search);
  const requested = query.get("subject") || "other";
  const selected = ENQUIRIES.some(([value]) => value === requested) ? requested : requested === "accessibility" ? "support" : "other";
  const service = MANAGED_SERVICES.find((item) => item.slug === query.get("service"));
  const engagement = MANAGED_ENGAGEMENTS.find((item) => item.slug === query.get("engagement"));
  const managedContext = [service?.name, engagement?.name].filter(Boolean);
  const subjectValue = selected === "managed-services"
    ? `Managed services enquiry${managedContext.length ? ` — ${managedContext.join(" · ")}` : ""}`
    : "";
  const options = ENQUIRIES.map(([value, label]) => `<option value="${value}"${value === selected ? " selected" : ""}>${escape(label)}</option>`).join("");
  return `<form id="public-contact-form" class="public-form" novalidate>
    ${managedContext.length ? `<div class="public-form-context"><small>Managed service context</small><strong>${escape(managedContext.join(" · "))}</strong><span>You can adjust the subject and add the operational detail below.</span></div>` : ""}
    <div class="public-form-grid">
      <label>Name *<input name="name" autocomplete="name" required></label>
      <label>Email *<input name="email" type="email" autocomplete="email" required></label>
      <label>Account type<select name="accountType"><option value="visitor">Not registered</option><option value="client">Client</option><option value="freelancer">Freelancer</option><option value="company">Company representative</option></select></label>
      <label><span class="public-label">Company <small>(optional)</small></span><input name="company" autocomplete="organization"></label>
      <label>Enquiry type *<select name="enquiryType">${options}</select></label>
      <label>Preferred contact<select name="preferredContact"><option value="email">Email</option><option value="phone">Phone</option></select></label>
      <label><span class="public-label">Phone <small>(optional)</small></span><input name="phone" type="tel" autocomplete="tel"></label>
      <label class="public-honeypot" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
    </div>
    <label>Subject *<input name="subject" value="${escape(subjectValue)}" minlength="5" required></label>
    <label>Message *<textarea name="message" rows="7" minlength="20" placeholder="Tell us about the work, team size, coverage, systems and preferred start date." required></textarea></label>
    <label class="public-consent"><input name="consent" type="checkbox" required><span>I understand GoWorkora will process this information to respond, as described in the <a href="/privacy" data-route="/privacy">Privacy Notice</a>.</span></label>
    <p id="public-contact-status" class="public-form-status" aria-live="polite"></p>
    <button class="btn btn-dark" type="submit">Send enquiry</button>
    <p class="public-note">Do not include passwords, verification codes, payment credentials or sensitive identity documents.</p>
  </form>`;
}

function legalPage(path) {
  const [title, itemSections] = LEGAL[path];
  const toc = itemSections.map(([heading], index) => `<li><a href="#legal-${index + 1}" data-legal-anchor="legal-${index + 1}">${escape(heading)}</a></li>`).join("");
  const body = itemSections.map(([heading, copy], index) => `<section id="legal-${index + 1}" class="nx-reveal"><span class="pp-step-index">${String(index + 1).padStart(2, "0")}</span><div><h2>${escape(heading)}</h2><p>${escape(copy)}</p></div></section>`).join("");
  return routePage(
    "Draft for legal review",
    `GoWorkora ${title}`,
    "This draft describes how GoWorkora works today. It has not yet been approved by a lawyer, and the final version will replace it before launch.",
    `<div class="pp-page pp-legal">
      <aside class="pp-legal-aside"><div class="public-legal-note"><strong>Legal review required</strong><p>Company identity, jurisdiction, formal contact details, retention periods and liability terms must be approved before production launch.</p></div><nav aria-label="${escape(title)} sections"><span class="pp-label">On this page</span><ol>${toc}</ol></nav></aside>
      <article class="pp-legal-body">${body}<p class="pp-meta">Questions about this document? <a href="/contact?subject=other" data-route="/contact?subject=other">Contact GoWorkora</a>.</p></article>
    </div>`,
    [],
  );
}

function categoryCards(items) {
  return `<div class="pp-link-grid pp-category-grid" data-nx-stagger>${items.map((item) => `<a class="pp-link-card nx-reveal" data-filter-item href="/categories/${escape(item.slug)}" data-route="/categories/${escape(item.slug)}">
      <small>${item.jobs ? `${item.jobs} open job${item.jobs === 1 ? "" : "s"}` : `${item.skills.length} skill${item.skills.length === 1 ? "" : "s"}`}</small>
      <strong>${escape(item.name)}</strong>
      <span>${escape(item.skills.slice(0, 4).join(" · ") || "Browse professionals and jobs in this field")}</span>
      <b aria-hidden="true">→</b>
    </a>`).join("")}</div>`;
}

// GoWorkora is in its founding beta: say so plainly on every category page
// instead of implying a full bench of professionals.
function foundingCategoryNote(selected) {
  const requestPath = talentRequestPath({ category: selected.name, source: "category" });
  return `<aside class="pp-note pp-founding-note nx-reveal" aria-label="Founding beta"><span class="pp-label">Founding beta</span><h3>GoWorkora is in its founding beta — we’re hand-picking the first professionals in ${escape(selected.name)}.</h3><p>Profiles appear only after a real professional joins and passes review, so the list starts small. Tell us what you need and the GoWorkora team will reply by email, or apply to be one of the first professionals in this category.</p><div class="route-actions"><a class="btn btn-lime" href="${escape(requestPath)}" data-route="${escape(requestPath)}">Tell us what you need</a><a class="btn btn-outline" href="/signup/freelancer" data-route="/signup/freelancer">Apply as a founding freelancer</a></div></aside>`;
}

function talentRequestForm(search = "") {
  const query = new URLSearchParams(search);
  const category = foundingCategory(query.get("category"));
  const source = TALENT_REQUEST_SOURCES.includes(query.get("source")) ? query.get("source") : "";
  const options = (items, selected, placeholder) => `${placeholder ? `<option value="">${escape(placeholder)}</option>` : ""}${items.map(([value, label]) => `<option value="${escape(value)}"${value === selected ? " selected" : ""}>${escape(label)}</option>`).join("")}`;
  return `<form id="talent-request-form" class="public-form" novalidate>
    <input type="hidden" name="source" value="${escape(source)}">
    <div class="public-form-grid">
      <label>Name *<input name="name" autocomplete="name" maxlength="120" required></label>
      <label>Email *<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
      <label>Category<select name="category">${options(MARKETPLACE_CATEGORIES.map((name) => [name, name]), category, "Not sure / something else")}</select></label>
      <label>When do you need to start? *<select name="timeframe" required>${options(TALENT_REQUEST_TIMEFRAMES, "", "Choose a timeframe")}</select></label>
      <label><span class="public-label">Budget range <small>(optional)</small></span><select name="budget">${options(TALENT_REQUEST_BUDGETS, "", "Prefer not to say")}</select></label>
      <label class="public-honeypot" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
    </div>
    <label>What do you need? *<textarea name="need" rows="6" minlength="20" maxlength="2000" placeholder="The outcome you want, the skills involved and anything a professional should know." required></textarea></label>
    <p id="talent-request-status" class="public-form-status" aria-live="polite"></p>
    <button class="btn btn-dark" type="submit">Send request</button>
    <p class="public-note">We use these details only to reply about this request, as described in the <a href="/privacy" data-route="/privacy">Privacy Notice</a>. Do not include passwords or payment details.</p>
  </form>`;
}

function talentRequestPage(search) {
  return routePage(
    "Founding beta",
    "Tell us what you need.",
    "GoWorkora is in its founding beta and we’re hand-picking the first professionals. Describe the work and the GoWorkora team will reply by email — no account needed.",
    `<div class="pp-page pp-contact">
      ${talentRequestForm(search)}
      <aside class="pp-contact-aside">
        <div class="pp-note nx-reveal"><span class="pp-label">What happens next</span><h3>A person reads every request.</h3><p>We reply by email, usually with questions or suitable professionals as they are approved. There is no fee to ask.</p></div>
        <div class="pp-note nx-reveal"><span class="pp-label">Prefer to post it yourself?</span><h3>Post a job for free.</h3><p>Create a client account and publish your job so it is ready for the first approved professionals.</p><a class="pp-card-link" href="/signup/client?returnTo=/app/jobs/new" data-route="/signup/client?returnTo=/app/jobs/new">Post a job <b aria-hidden="true">→</b></a></div>
      </aside>
    </div>`,
    [],
    "Tell GoWorkora what you need. During the founding beta the team replies personally to every request for freelance help.",
  );
}

function categoryDetailPage(selected) {
  const talentPath = `/find-talent?category=${encodeURIComponent(selected.name)}`;
  const workPath = `/find-work?category=${encodeURIComponent(selected.name)}`;
  const skills = [...new Set(selected.skills)];
  return routePage(
    "Category",
    selected.name,
    selected.jobs
      ? `${selected.jobs} public job${selected.jobs === 1 ? " is" : "s are"} open in ${selected.name} right now. Browse professionals with these skills or find work that matches yours.`
      : `Browse professionals with ${selected.name} skills or post a job for this kind of work.`,
    `<div class="pp-page pp-category">
      <section class="pp-section" aria-labelledby="pp-skills-title">
        <header class="pp-head nx-reveal"><span class="pp-label">Skills in this category</span><h2 id="pp-skills-title">${skills.length ? `${skills.length} skill${skills.length === 1 ? "" : "s"} to search by` : "Skills are being added"}</h2></header>
        ${skills.length ? `<ul class="pp-chips nx-reveal">${skills.map((skill) => `<li><a href="/find-talent?q=${escape(encodeURIComponent(skill))}" data-route="/find-talent?q=${escape(encodeURIComponent(skill))}">${escape(skill)}</a></li>`).join("")}</ul>` : ""}
      </section>
      ${foundingCategoryNote(selected)}
      <div class="pp-split pp-note-row">
        <article class="pp-note nx-reveal"><span class="pp-label">Hiring</span><h3>Find ${escape(selected.name)} professionals</h3><p>Compare public profiles, rates and availability, then invite the right person to your job.</p><a class="pp-card-link" href="${escape(talentPath)}" data-route="${escape(talentPath)}">Browse talent <b aria-hidden="true">→</b></a></article>
        <article class="pp-note nx-reveal"><span class="pp-label">Freelancing</span><h3>Find ${escape(selected.name)} work</h3><p>See open jobs in this category, with budgets and deadlines shown up front.</p><a class="pp-card-link" href="${escape(workPath)}" data-route="${escape(workPath)}">Browse jobs <b aria-hidden="true">→</b></a></article>
      </div>
    </div>`,
    [],
  );
}

function contactPage(search) {
  return routePage(
    "Contact",
    "Talk to the GoWorkora team.",
    "Questions about hiring, freelancing, payments, managed services or safety. Choose a topic and we’ll route your message to the right person.",
    `<div class="pp-page pp-contact">
      ${contactForm(search)}
      <aside class="pp-contact-aside">
        <div class="pp-note nx-reveal"><span class="pp-label">Faster answers</span><h3>Most questions are answered in the Help Centre.</h3><ul class="pp-mini-links"><li><a href="/help/account-access" data-route="/help/account-access">Signing in with a code</a></li><li><a href="/help/gosparks-and-fees" data-route="/help/gosparks-and-fees">GoSparks and fees</a></li><li><a href="/help/contracts-and-milestones" data-route="/help/contracts-and-milestones">Milestones and disputes</a></li></ul></div>
        <div class="pp-note nx-reveal"><span class="pp-label">Safety first</span><h3>Reporting something unsafe?</h3><p>Choose “Safety report” as the enquiry type and include links or reference numbers.</p></div>
      </aside>
    </div>`,
    [],
  );
}

export async function publicPageContent(match, { supabase } = {}) {
  const path = match.pathname;
  if (path === "/managed-services") return managedServicesPage(match.search);
  if (path === "/how-it-works") return howItWorksPage(match.search);
  if (path === "/pricing") return pricingPage();
  if (path === "/about") return aboutPage();
  if (path === "/trust-and-safety") return trustPage();
  if (path === "/accessibility") return accessibilityPage();
  if (path === "/categories" || match.path === "/categories/:categorySlug") {
    const loaded = await loadCategories(supabase);
    if (match.params?.categorySlug) {
      if (loaded.error) return routePage("Category", "This category could not be loaded.", "The marketplace did not respond. Try again in a moment, or browse all talent and jobs.", "", [["Find talent", "/find-talent"], ["Find work", "/find-work"]]);
      const selected = loaded.items.find((item) => item.slug === match.params.categorySlug);
      return selected ? categoryDetailPage(selected) : { notFound: true };
    }
    const content = loaded.error
      ? `<div class="public-state"><h2>Categories could not be loaded</h2><p>The marketplace did not respond. Try again in a moment, or browse all talent and jobs.</p></div>`
      : loaded.items.length
        ? categoryCards(loaded.items.sort((a, b) => (b.jobs - a.jobs) || a.name.localeCompare(b.name)))
        : `<div class="public-state"><h2>GoWorkora is in its founding beta</h2><p>Categories appear as skills are added to the marketplace. Tell us what you need and the GoWorkora team will reply by email.</p><div class="route-actions"><a class="btn btn-lime" href="${TALENT_REQUEST_PATH}" data-route="${TALENT_REQUEST_PATH}">Tell us what you need</a></div></div>`;
    return routePage("Categories", "Browse the marketplace by skill.", "Each category is built from the skills professionals list and the jobs clients publish, with live counts of open work.", content, [["Find talent", "/find-talent"], ["Find work", "/find-work"]]);
  }
  if (path === "/blog" || match.path === "/blog/:articleSlug") {
    if (match.params?.articleSlug) {
      const guide = GUIDES.find((item) => item.slug === match.params.articleSlug);
      return guide ? guidePage(guide) : { notFound: true };
    }
    return guidesIndexPage();
  }
  if (path === "/help" || match.path === "/help/:articleSlug") {
    if (match.params?.articleSlug) {
      const article = HELP_ARTICLES.find((item) => item.slug === match.params.articleSlug);
      return article ? helpArticlePage(article) : { notFound: true };
    }
    return helpIndexPage();
  }
  if (path === "/contact") return contactPage(match.search);
  if (path === TALENT_REQUEST_PATH) return talentRequestPage(match.search);
  if (LEGAL[path]) return legalPage(path);
  return null;
}

function setFormStatus(form, message, isError = false) {
  const status = form.querySelector("#public-contact-status");
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function bindTalentRequestForm(root, supabase) {
  const form = root.querySelector("#talent-request-form");
  if (!form) return;
  const status = form.querySelector("#talent-request-status");
  const say = (message, isError = false) => { status.textContent = message; status.classList.toggle("error", isError); };
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const errors = validateTalentRequest(data);
    const first = Object.keys(errors)[0];
    if (first) {
      say(errors[first], true);
      form.querySelector(`[name="${first}"]`)?.focus();
      return;
    }
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    say("Sending securely…");
    const { data: response, error } = await supabase.rpc("submit_talent_request", talentRequestRpcArgs(data));
    if (error || !response?.received) {
      say(talentRequestErrorMessage(error), true);
      submit.disabled = false;
      return;
    }
    form.innerHTML = `<div class="public-state" role="status"><h2>Thanks — we’ve got your request</h2>${response.reference ? `<p>Your reference is <strong>${escape(response.reference)}</strong>.</p>` : ""}<p>The GoWorkora team will reply by email. While you wait, you can <a href="/signup/client?returnTo=/app/jobs/new" data-route="/signup/client?returnTo=/app/jobs/new">post the job yourself</a>.</p></div>`;
  });
}

export function bindPublicPageActions({ root, supabase }) {
  root.classList.toggle("route-content-page", Boolean(root.querySelector(".pp-page")));
  root.querySelector("[data-copy-url]")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    try {
      await navigator.clipboard?.writeText(location.href);
      button.textContent = "Link copied";
    } catch {
      button.textContent = "Copy failed";
    }
  });
  root.querySelectorAll("[data-legal-anchor]").forEach((anchor) => anchor.addEventListener("click", (event) => {
    // In-page anchors must not trigger the legacy hash router.
    event.preventDefault();
    root.querySelector(`#${anchor.dataset.legalAnchor}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  bindPublicContent(root);
  playPageEnter(root);
  bindReveals(root);
  const managedTabs = [...root.querySelectorAll("[data-managed-service-tab]")];
  root.classList.toggle("route-managed-services", managedTabs.length > 0);
  if (managedTabs.length) {
    const activateManagedService = (target, moveFocus = false) => {
      managedTabs.forEach((tab) => {
        const selected = tab === target;
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
        const panel = root.querySelector(`[data-managed-service-panel="${tab.dataset.managedServiceTab}"]`);
        if (panel) panel.hidden = !selected;
      });
      if (moveFocus) target.focus();
    };
    managedTabs.forEach((tab, index) => {
      tab.addEventListener("click", () => activateManagedService(tab));
      tab.addEventListener("keydown", (event) => {
        let nextIndex = null;
        if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIndex = (index + 1) % managedTabs.length;
        if (event.key === "ArrowLeft" || event.key === "ArrowUp") nextIndex = (index - 1 + managedTabs.length) % managedTabs.length;
        if (event.key === "Home") nextIndex = 0;
        if (event.key === "End") nextIndex = managedTabs.length - 1;
        if (nextIndex === null) return;
        event.preventDefault();
        activateManagedService(managedTabs[nextIndex], true);
      });
    });
  }
  root.querySelectorAll("[data-helpful]").forEach((button) => button.addEventListener("click", async () => {
    const box = button.closest("[data-help-article]");
    const output = box.querySelector("p");
    box.querySelectorAll("button").forEach((item) => { item.disabled = true; });
    output.textContent = "Saving feedback…";
    const { error } = await supabase.functions.invoke("public-page-actions", { body: { action: "help-feedback", articleSlug: box.dataset.helpArticle, helpful: button.dataset.helpful === "true" } });
    output.textContent = error ? "Feedback could not be saved. Please try again." : "Thank you. Your feedback was recorded.";
    if (error) box.querySelectorAll("button").forEach((item) => { item.disabled = false; });
  }));
  bindTalentRequestForm(root, supabase);
  const form = root.querySelector("#public-contact-form");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    data.consent = new FormData(form).get("consent") === "on";
    if (!data.name?.trim() || !/^\S+@\S+\.\S+$/.test(data.email || "") || (data.subject || "").trim().length < 5 || (data.message || "").trim().length < 20 || !data.consent) {
      setFormStatus(form, "Complete the required fields, use a valid email and provide at least 20 characters of detail.", true);
      return;
    }
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    setFormStatus(form, "Sending securely…");
    const { data: response, error } = await supabase.functions.invoke("public-page-actions", { body: { action: "contact", ...data } });
    if (error || !response?.reference) {
      setFormStatus(form, response?.message || "Your enquiry could not be sent. Please wait and try again.", true);
      submit.disabled = false;
      return;
    }
    form.innerHTML = `<div class="public-state" role="status"><h2>Enquiry received</h2><p>Keep this reference: <strong>${escape(response.reference)}</strong></p><p>We’ll reply by email to the address you gave us.</p></div>`;
  });
}

export function updatePublicMetadata(page, match, browserDestination) {
  if (!page) return;
  const title = `${page.title} | GoWorkora`;
  document.title = title;
  const set = (selector, attribute, value) => {
    let element = document.querySelector(selector);
    if (!element) {
      element = document.createElement(selector.startsWith("link") ? "link" : "meta");
      if (selector.includes("canonical")) element.setAttribute("rel", "canonical");
      else if (selector.includes("property=")) element.setAttribute("property", selector.match(/property="([^"]+)/)[1]);
      else element.setAttribute("name", selector.match(/name="([^"]+)/)[1]);
      document.head.append(element);
    }
    element.setAttribute(attribute, value);
  };
  set('meta[name="description"]', "content", page.description || page.intro);
  set('meta[property="og:title"]', "content", title);
  set('meta[property="og:description"]', "content", page.description || page.intro);
  set('link[rel="canonical"]', "href", new URL(browserDestination(match.pathname), location.origin).href);
}
