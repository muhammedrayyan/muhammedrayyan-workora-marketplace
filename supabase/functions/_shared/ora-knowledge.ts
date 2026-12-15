// Ask Ora: a compact help library about how GoWorkora works, for clients.
//
// Pure (no Deno or network APIs) so tests import it. Every fact here comes
// from the product as built; the comment on each article names where:
//   fees           migrations/20260718090000_stripe_connect_payments.sql (platform_fee_basis_points 1000,
//                  minimum_platform_fee_minor 100, minimum_milestone_minor 500), stripe-fund-milestone
//                  (the client pays the milestone amount), 20261125120000_stripe_processing_fees.sql
//                  (Stripe's fee is GoWorkora's cost), 20261127120000_usd_only_currency.sql
//   milestones     20260717190000_contracts_milestones_workflow.sql (who moves which status)
//   auto-release   20261130220000_verified_delivery.sql (7 days by default, reminder 2 days before,
//                  any client review action or an open dispute stops it)
//   done means     _shared/delivery-check.ts, verified_delivery.sql (advisory; only auto-release needs a pass)
//   disputes       20261121103536_dispute_contract_hold.sql, 20260719200000_trust_admin_revenue.sql
//   change reqs    20261130150000_track_record_scope_disputes.sql, _shared/scope-check.ts
//   refunds        features/payments/workflow.js, 20261129170000_admin_member_permission_gaps.sql
//   Sparks         20260804120000_gospark_application_credits.sql, pages/public-content.js
//   invitations    20260823150000_client_company_role_boundaries.sql, 20260719230000_security_hardening.sql
//   hourly         20261129110000_timesheets.sql, 20260730120000_freelancer_workspace_reports.sql
//   company roles  20260811120000_client_workspace_company_access.sql, 20261126170000_company_contract_payment_roles.sql
//   reviews        trust_admin_revenue.sql (double-blind, 14 days, 48-hour edit)
//   hiring         20261026120000_job_proposal_hiring_flow.sql
// Keep it in step with those files when the rules change.

export type HelpArticle = {
  id: string;
  title: string;
  // Phrases that point at this article; longer phrases weigh more.
  keywords: string[];
  // Markdown, short: a client should read it in under a minute.
  body: string;
  links: { label: string; href: string }[];
};

export const HELP_ARTICLES: HelpArticle[] = [
  {
    id: "fees",
    title: "Fees",
    keywords: ["fee", "fees", "commission", "service fee", "platform fee", "charge", "charges", "cost to use", "how much does goworkora", "stripe fee", "processing fee", "card fee", "take rate", "cut"],
    body: [
      "As a client you pay **exactly the milestone amount** — there's no client service fee, and Stripe's card processing cost is covered by GoWorkora.",
      "",
      "- The freelancer pays a **10% platform fee** (minimum $1), taken from each payment when it's released to them.",
      "- Nothing is charged for a milestone that's never funded, or refunded before release.",
      "- Everything is in **US dollars**, and the smallest milestone is $5.",
    ].join("\n"),
    links: [{ label: "Payments", href: "/app/payments" }],
  },
  {
    id: "escrow",
    title: "How payments are held",
    keywords: ["escrow", "held", "hold the money", "safe", "secure payment", "protected", "where does my money go", "how does payment work", "how do payments work", "payment protection", "how payments work"],
    body: [
      "Work on GoWorkora is paid **milestone by milestone**:",
      "",
      "1. You **fund** a milestone through Stripe checkout. The money is held — the freelancer can't touch it yet.",
      "2. The freelancer does the work and **submits** it.",
      "3. You **approve** and **release** the payment, or ask for a revision.",
      "",
      "Held money stays put until it's released or refunded. (GoWorkora holds funds through Stripe; it isn't a licensed escrow agent.)",
    ].join("\n"),
    links: [{ label: "Contracts", href: "/app/contracts" }],
  },
  {
    id: "funding",
    title: "Funding a milestone",
    keywords: ["fund", "funding", "fund a milestone", "pay upfront", "pay for a milestone", "checkout", "how do i pay", "deposit", "awaiting funding"],
    body: [
      "Funding puts a milestone's money on hold so the freelancer can start.",
      "",
      "- Open the contract and press **Fund** on the milestone (or ask me to “fund the next milestone”).",
      "- You pay on **Stripe's secure checkout** by card; the milestone shows as funded once the payment goes through.",
      "- If the milestone has a “done means” checklist, the freelancer has to agree to it before you can fund.",
      "",
      "I never pay anything for you — I prepare it, and you confirm.",
    ].join("\n"),
    links: [{ label: "Contracts", href: "/app/contracts" }],
  },
  {
    id: "release",
    title: "Approving work and releasing payment",
    keywords: ["release", "releasing", "approve", "approving", "approval", "pay the freelancer", "pay out", "payout", "submitted work", "revision", "request changes", "ask for changes", "review work"],
    body: [
      "When a freelancer submits work you have three choices:",
      "",
      "- **Approve and release** — the freelancer is paid the milestone amount, less their 10% fee. A released payment can't be refunded.",
      "- **Request a revision** — say what to change (a short reason is required); they resubmit.",
      "- **Open a dispute** — if you can't agree.",
      "",
      "If you do nothing, the payment may be released automatically after 7 days — see *auto-release*.",
    ].join("\n"),
    links: [{ label: "Contracts", href: "/app/contracts" }],
  },
  {
    id: "auto_release",
    title: "Automatic release after 7 days",
    keywords: ["auto release", "auto-release", "autorelease", "automatic release", "automatically", "released automatically", "7 days", "seven days", "if i don't approve", "if i do nothing", "don't respond", "deadline to approve"],
    body: [
      "If you don't respond to submitted work, GoWorkora pays it out **7 days after submission** — so freelancers aren't left waiting.",
      "",
      "- It only happens when the **delivery check found every agreed point met**, the contract is active and the milestone is funded. Both sides agree to this when the milestone is funded.",
      "- You get a reminder **2 days before**.",
      "- **Approving**, **requesting a revision** or **opening a dispute** stops it.",
    ].join("\n"),
    links: [{ label: "Contracts", href: "/app/contracts" }],
  },
  {
    id: "verified_delivery",
    title: "“Done means” and the delivery check",
    keywords: ["done means", "verified delivery", "delivery check", "checklist", "acceptance criteria", "definition of done", "verified", "check the work", "quality check"],
    body: [
      "Each milestone can have a **“done means” checklist** of up to 10 items, agreed by both of you before it's funded.",
      "",
      "- When work is submitted, each item is checked as met, partly met, not met or unclear.",
      "- It shows **all points met** when nothing is unmet or unclear and at least half the items are fully met.",
      "- The check is **notes to help you review**, not an inspection or guarantee: it can miss things, and it never approves or rejects work for you. If it finds points to review, the 7-day auto-release doesn't apply.",
    ].join("\n"),
    links: [],
  },
  {
    id: "disputes",
    title: "Disputes",
    keywords: ["dispute", "disputes", "disagree", "disagreement", "conflict", "problem with freelancer", "unhappy", "not happy", "bad work", "scam", "mediation", "complaint"],
    body: [
      "If you and the freelancer can't agree, either of you can **open a dispute** on a milestone or the whole contract, from the contract page.",
      "",
      "- Pick a category and describe what happened (at least 30 characters).",
      "- While it's open the contract is **on hold**: no funding, submissions or releases, and held money stays where it is. You can still message each other.",
      "- A GoWorkora trust team member reviews it and decides; either side can ask once for a second review.",
      "",
      "Talking it through in messages first often resolves things faster.",
    ].join("\n"),
    links: [{ label: "Contracts", href: "/app/contracts" }],
  },
  {
    id: "change_requests",
    title: "Change requests and scope",
    keywords: ["change request", "change requests", "scope", "scope creep", "extra work", "more work", "add work", "new work", "out of scope", "scope guard", "price change"],
    body: [
      "When you ask for something beyond what was agreed, the freelancer can send a **change request**: a title, a price, a due date and an optional checklist.",
      "",
      "- **You** accept or decline it. Accepting adds a new draft milestone that you fund like any other (on fixed-price contracts the contract value goes up too).",
      "- GoWorkora's scope guard may quietly point out to the freelancer that a message sounds like new work — it never blocks anything.",
      "",
      "You can also add a milestone yourself — try “add a milestone called Testing for $300”.",
    ].join("\n"),
    links: [],
  },
  {
    id: "refunds",
    title: "Refunds",
    keywords: ["refund", "refunds", "refunded", "money back", "get my money back", "cancel milestone", "return the money", "chargeback"],
    body: [
      "You can refund a funded milestone **any time before it's released** (funded, in progress, submitted or approved) from the contract page.",
      "",
      "- Refunds are **full** — the whole held amount goes back to your card.",
      "- A **released** payment can't be refunded; open a dispute if something went wrong.",
      "- Banks usually show the refund within **5–10 business days**.",
    ].join("\n"),
    links: [{ label: "Payments", href: "/app/payments" }],
  },
  {
    id: "sparks",
    title: "Sparks",
    keywords: ["spark", "sparks", "gosparks", "gospark", "credits", "application credits", "connects"],
    body: [
      "Sparks are **freelancer credits** for applying to tasks — you never pay for them as a client.",
      "",
      "- Applying to a public task usually costs a freelancer **4 Sparks**.",
      "- Applying because **you invited them** costs **0 Sparks**, so invitations are a friendly way to get strong applicants.",
      "- New freelancers start with 20 free Sparks.",
    ].join("\n"),
    links: [],
  },
  {
    id: "invitations",
    title: "Inviting freelancers",
    keywords: ["invite", "invites", "invitation", "invitations", "invite someone", "ask someone to apply", "headhunt", "reach out to a freelancer"],
    body: [
      "You can invite a freelancer to apply to one of your **open** tasks.",
      "",
      "- Add a short personal note (at least 20 characters).",
      "- Invitations last **7 days** by default; you can have one active invitation per freelancer per task, and send up to 20 an hour.",
      "- Invited freelancers apply for free (no Sparks).",
      "",
      "Try “invite Priya to the logo task”.",
    ].join("\n"),
    links: [{ label: "Invitations", href: "/app/invitations" }, { label: "Find talent", href: "/find-talent" }],
  },
  {
    id: "hourly",
    title: "Hourly contracts and timesheets",
    keywords: ["hourly", "hourly contract", "timesheet", "timesheets", "time tracking", "tracker", "hours", "work diary", "screenshots", "webcam", "track time"],
    body: [
      "On hourly contracts the freelancer logs time in a **timesheet** you can see.",
      "",
      "- Timesheets are a **record only** — nothing is charged automatically. You pay through funded milestones, like fixed-price work.",
      "- You choose the tracker's capture mode (off, active screen, all displays, or with webcam — the webcam only with the freelancer's consent) and can lock manual edits.",
      "- If an entry is edited, you still see the original minutes.",
    ].join("\n"),
    links: [{ label: "Contracts", href: "/app/contracts" }],
  },
  {
    id: "company_roles",
    title: "Company accounts and roles",
    keywords: ["company", "team", "teammate", "colleague", "roles", "role", "permissions", "members", "add a member", "hiring manager", "recruiter", "billing role", "owner", "admin role"],
    body: [
      "A company account lets your team hire together. Roles decide who can do what:",
      "",
      "- **Owner / Admin** — everything, including managing members (team invitations last 14 days).",
      "- **Hiring manager** — create and manage tasks, recruit, and see contracts and payments.",
      "- **Recruiter** — invite and review applicants.",
      "- **Billing** — see contracts and payments.",
      "- **Viewer / Member** — read-only.",
      "",
      "Funding, refunds and change requests stay with the person who is the client on that contract.",
    ].join("\n"),
    links: [{ label: "Company", href: "/app/company" }],
  },
  {
    id: "reviews",
    title: "Reviews",
    keywords: ["review", "reviews", "rating", "ratings", "feedback", "leave a review", "stars"],
    body: [
      "You can review a freelancer once a contract is **completed**: 1–5 stars and a short written review.",
      "",
      "- Reviews are **double-blind**: neither of you sees the other's until both are in, or 14 days after the contract ends.",
      "- You can edit your review for 48 hours after submitting it.",
    ].join("\n"),
    links: [],
  },
  {
    id: "hiring",
    title: "Hiring: proposals, interviews and offers",
    keywords: ["hire", "hiring", "how do i hire", "offer", "offers", "send an offer", "proposal", "proposals", "applicant", "applicants", "shortlist", "interview", "interviews", "start a contract", "accept a proposal"],
    body: [
      "1. Freelancers send **proposals** to your task. You can shortlist, book an **interview** (15 minutes to 2 hours) or decline.",
      "2. When you've chosen, send an **offer** with a fixed price or hourly rate.",
      "3. The contract starts when the freelancer **accepts** — then you fund the first milestone.",
      "",
      "Ask me “who are the best applicants for my latest task?” and I'll rank them.",
    ].join("\n"),
    links: [{ label: "My tasks", href: "/app/jobs" }],
  },
  {
    id: "task_post",
    title: "Writing a good task post",
    keywords: ["good task post", "write a task", "write a good", "task post", "job post", "post a task", "better applicants", "more applicants", "attract", "description", "how do i write", "tips for posting", "get more proposals"],
    body: [
      "Posts that get strong applicants usually have:",
      "",
      "1. **A specific title** — “Shopify store for 40 candle products”, not “Website needed”.",
      "2. **The outcome**, not just the task — who it's for and what success looks like.",
      "3. **Deliverables and a “done means” checklist**, so everyone agrees what finished looks like.",
      "4. **A realistic budget** and timeline — vague budgets attract vague proposals.",
      "5. **One or two screening questions**, like “share a similar project you've done”.",
      "",
      "Tell me what you need in a sentence and I'll draft the post for you.",
    ].join("\n"),
    links: [{ label: "Hire with AI", href: "/app/assistant" }],
  },
  {
    id: "ora_privacy",
    title: "About Ora and your privacy",
    keywords: ["ora", "privacy", "private", "who can see", "can admins see", "data", "is this private", "what can you see", "what do you know", "delete my chats", "history"],
    body: [
      "Ora only sees **your own** GoWorkora account — the same data you see on your pages — and nothing from anyone else's.",
      "",
      "- Your chats are private to you; GoWorkora staff can't read them.",
      "- Chats are deleted after 180 days without activity, and you can delete any chat (or all of them) at any time.",
      "- Anything that moves money waits for you to press the button.",
    ].join("\n"),
    links: [],
  },
];

const tokens = (text: string) => String(text || "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9$ -]+/g, " ").replace(/-/g, " ").split(/\s+/).filter(Boolean);
const NOISE = new Set(["how", "do", "does", "what", "is", "are", "the", "a", "an", "i", "my", "on", "in", "of", "to", "for", "it", "work", "works", "can", "you", "me", "about", "tell", "explain", "and", "or", "when", "why", "if", "with", "goworkora", "there", "this", "that"]);

/** The best article for a question, with a score (0 when nothing fits). */
export function searchHelp(query: string): { article: HelpArticle | null; score: number; related: HelpArticle[] } {
  const words = tokens(query);
  const joined = ` ${words.join(" ")} `;
  const scored = HELP_ARTICLES.map((article) => {
    let score = 0;
    for (const keyword of article.keywords) {
      const key = tokens(keyword);
      if (!key.length) continue;
      if (key.length > 1) { if (joined.includes(` ${key.join(" ")} `)) score += key.length * 2; continue; }
      const word = key[0];
      if (NOISE.has(word)) continue;
      // Plurals and simple endings: "dispute" matches "disputes".
      if (words.some((item) => item === word || (word.length >= 4 && (item === `${word}s` || `${item}s` === word || item === `${word}ing`)))) score += 2;
    }
    return { article, score };
  }).sort((a, b) => b.score - a.score);
  const best = scored[0];
  return { article: best && best.score > 0 ? best.article : null, score: best?.score || 0, related: scored.slice(1, 3).filter((row) => row.score >= 2).map((row) => row.article) };
}

export const helpById = (id: string) => HELP_ARTICLES.find((article) => article.id === id) || null;
