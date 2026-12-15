// GoWorkora legal documents: Terms, Privacy, Cookies, Fees, Refunds and
// Acceptable use. Every statement describes how the product works today (see
// docs/legal-pages.md for the source of each fact and what a lawyer must check).
//
// Authoring syntax inside copy strings:
//   [[COMPANY LEGAL NAME]]  business detail still to be supplied (rendered highlighted)
//   {{/fees|Fees page}}     link to another GoWorkora route
//   `goworkora.theme`       code-formatted storage key
// A block is a paragraph string, or an array of strings rendered as a list.
//
// Launch gate: `GOWORKORA_LEGAL_FINAL=1 node --test tests/legal-pages.test.mjs`
// fails while any [[placeholder]] remains or the draft banner is still set.

import {
  GOSPARK_PACKS,
  GOSPARK_PROPOSAL_COST,
  GOSPARK_WELCOME_GRANT,
  MINIMUM_PLATFORM_FEE_MINOR,
  PLATFORM_FEE_BASIS_POINTS,
  formatUsd,
  platformFeeMinor,
} from "./public-content.js?v=fl-pages-20261129";
import { PLAN_CATALOGUE } from "../shared/plans.js?v=fl-pages-20261129";

/** Shown at the top of every legal page. Set to "" once counsel has approved the documents. */
export const LEGAL_DRAFT_BANNER = "Draft — pending legal review";

/** Date the approved documents take effect, shown at the top of each page. */
export const LEGAL_EFFECTIVE_DATE = "[[EFFECTIVE DATE]]";

export const LEGAL_PLACEHOLDER_PATTERN = /\[\[([^\]]+)\]\]/g;

const FEE_PERCENT = `${PLATFORM_FEE_BASIS_POINTS / 100}%`;
const MINIMUM_FEE = `US$${(MINIMUM_PLATFORM_FEE_MINOR / 100).toFixed(2)}`;
const AUTO_RELEASE_DAYS = 7;
const usd = (minor) => `US$${Number.isInteger(minor / 100) ? minor / 100 : (minor / 100).toFixed(2)}`;
const PLAN = Object.fromEntries(PLAN_CATALOGUE.map((plan) => [plan.plan_code, plan]));
const EXAMPLE_MILESTONE_MINOR = 50000;
const EXAMPLE_FEE_MINOR = platformFeeMinor(EXAMPLE_MILESTONE_MINOR);
const PACK_LIST = GOSPARK_PACKS.map((pack) => `${pack.credits} Sparks for ${formatUsd(pack.amountMinor)} (US dollars)`);
const OPERATOR = "GoWorkora is operated by [[COMPANY LEGAL NAME]], a company registered under number [[REGISTRATION NUMBER]] with its registered office at [[REGISTERED ADDRESS]] (“GoWorkora”, “we”, “us”).";

export const LEGAL_DOCUMENTS = Object.freeze({
  "/terms": {
    title: "Terms of Service",
    nav: "Terms of Service",
    summary: "The agreement between you and GoWorkora when you browse the site, create an account, hire or work through the marketplace.",
    sections: [
      ["About these terms", [
        OPERATOR,
        "These terms apply when you use www.goworkora.com or any GoWorkora account. By creating an account, or by using the site, you agree to them. If you use GoWorkora for a company, you confirm you are allowed to accept these terms for it, and “you” includes that company.",
        "These documents form part of the terms: the {{/fees|Fees and payment protection}} page, the {{/refunds|Refunds and disputes}} policy, the {{/acceptable-use|Acceptable use policy}}, the {{/privacy|Privacy Policy}} and the {{/cookies|Cookie Policy}}.",
      ]],
      ["What GoWorkora does", [
        "GoWorkora is an online marketplace. Clients post tasks and invite freelancers; freelancers build profiles and send proposals. When a client and a freelancer agree, they work together under a contract made of milestones, and payments move through GoWorkora’s payment partner, Stripe.",
        "The contract for the work is between the client and the freelancer. GoWorkora is not a party to it, is not the employer of any freelancer, and does not supervise, direct or guarantee the work. We provide the tools, hold milestone payments as described on the {{/fees|Fees page}}, and review disputes as described in the {{/refunds|Refunds and disputes}} policy.",
        "Managed services (where GoWorkora assembles and runs a team for a client) are agreed separately in a written scope, which takes priority over these terms where the two differ.",
      ]],
      ["Who can use GoWorkora", [
        "You must be at least 18 years old and able to enter into a binding contract. You may hold one personal account. Accounts are for a single person and cannot be shared, sold or transferred.",
        "You may not use GoWorkora if we have previously closed your account for breaking these terms, or if the law prevents you from receiving the services or payments involved.",
      ]],
      ["Your account and signing in", [
        "You sign up and confirm your email address with a one-time code we email to you. After that, you can add a password in Settings → Security and sign in with either the password or a fresh code. A password must be at least 10 characters. A forgotten password is replaced by signing in with a code and setting a new one.",
        "Keep your email account and password secure, and never share a sign-in code: GoWorkora staff will never ask for one. You are responsible for activity on your account. Tell us straight away at [[SUPPORT EMAIL]] if you think someone else has used it.",
        "Administrator accounts must also use an authenticator app.",
      ]],
      ["Profile review", [
        "Every client and freelancer profile is reviewed by the GoWorkora team before it can take part in the marketplace. Until your profile is approved you can browse, edit your profile, save tasks and use messages and settings, but you cannot publish tasks, submit proposals, send invitations or offers, create contracts or fund payments.",
        "We may approve a profile, ask for changes or decline it, and we tell you which. Profiles are usually reviewed within 2 working days. Approval means a profile met our review standards at that time; it is not a guarantee of anyone’s identity, skills or conduct.",
      ]],
      ["Tasks, proposals and Sparks", [
        "Clients are responsible for describing tasks accurately and lawfully. Freelancers are responsible for the accuracy of their profiles and proposals. Tasks and profiles must follow the {{/acceptable-use|Acceptable use policy}}.",
        `Freelancers use Sparks, GoWorkora’s application credits, to send proposals to public tasks. New freelancers receive ${GOSPARK_WELCOME_GRANT} free Sparks, a proposal to a public task uses ${GOSPARK_PROPOSAL_COST} unless a different cost is shown on the task, and replying to a client’s invitation is free. Sparks have no cash value and cannot be withdrawn, transferred or used outside GoWorkora. The {{/fees|Fees page}} explains how they are bought.`,
      ]],
      ["Contracts and milestones", [
        "A contract starts when a freelancer accepts a client’s offer. It records the agreed scope, price, currency and milestones. Each milestone is funded by the client before work on it begins, submitted by the freelancer, and then approved, sent back for changes or disputed by the client. In some cases a submitted milestone is approved and released automatically if the client does not review it in time, as explained on the {{/fees|Fees page}}.",
        "Hourly contracts let the freelancer record time in a timesheet. Logged time is a record only: GoWorkora does not charge it automatically. Money moves only through funded milestones.",
        "Agree who owns the work and any licence to use it in your contract, task description or milestone description. GoWorkora does not decide ownership of work product between clients and freelancers.",
      ]],
      ["AI features and the delivery check", [
        "Some GoWorkora features use AI to help you work: Ask Ora, task drafting, applicant ranking, contract plans, scope and dispute summaries, and the delivery check. What they produce is generated automatically and can be incomplete or wrong. It is there to help you decide, not to decide for you, so please check anything important before you rely on it.",
        "The delivery check compares a submission with the “done means” checklist the client and freelancer agreed, and marks each point as met, partly met, not met or can’t tell. It looks only at what was submitted: the files, the note and, where one is given, a public link, which it opens without signing in, filling in forms or changing anything. It is a helpful second look, not an inspection, test, audit or certification, and it does not confirm that work is complete, accurate, secure, original, lawful or fit for a particular purpose.",
        "The client decides whether to approve work, ask for changes or open a dispute, and the freelancer remains responsible for the work they deliver. A delivery check result is not an approval, rejection or guarantee by GoWorkora. Where both sides have agreed a checklist, the automatic release described on the {{/fees|Fees page}} follows from the client not responding within the review period, as both sides accept when the milestone is funded; the check result is one of its conditions.",
        "To the extent the law allows, GoWorkora is not responsible for decisions made in reliance on AI output, including a delivery check result. This does not limit the rights described under Our responsibility to you.",
      ]],
      ["Payments, fees and refunds", [
        `Clients pay the agreed milestone amount through Stripe. When a milestone is released, GoWorkora keeps a platform fee of ${FEE_PERCENT} of the milestone (at least ${MINIMUM_FEE}) and the rest is paid to the freelancer’s Stripe account. Full details are on the {{/fees|Fees and payment protection}} page.`,
        "Refunds of funded milestones, Spark purchases and the dispute process are covered by the {{/refunds|Refunds and disputes}} policy.",
        "Payment protection only covers money paid through GoWorkora. If you pay or are paid outside GoWorkora, there is no milestone protection and no dispute review.",
        "Freelancers receive payouts through a Stripe Connect account. Stripe verifies your identity and bank details under the Stripe Connected Account Agreement, which you accept with Stripe when you set up payouts.",
      ]],
      ["Client plans", [
        "Clients can use GoWorkora on the Free plan, or choose an optional Pro or Team plan that adds GoWorkora’s AI features. Freelancers do not need a plan. Plans, prices and what each includes are shown on the {{/pricing|Pricing page}} and the {{/fees|Fees page}}.",
        "New clients can use Pro free for 14 days. No card is needed for the trial, nothing is charged when it ends, and the account then stays on the Free plan unless you choose a paid plan.",
        "Paid plans are billed in advance, monthly or yearly, through Stripe. Prices are in US dollars and the amount is shown at checkout before you pay. A plan renews automatically at the end of each billing period until it is cancelled.",
        "You can cancel at any time from Settings → Plan & billing. Your plan and its AI features continue until the end of the period you have already paid for, and it does not renew after that.",
        "AI features must be used in line with the {{/acceptable-use|Acceptable use policy}}. GoWorkora may turn AI features off for an account that misuses them. [[PLAN CHARGES WHEN AI IS TURNED OFF FOR MISUSE]]",
      ]],
      ["Your content", [
        "You keep ownership of what you post: your profile, tasks, proposals, messages, files and reviews. You give GoWorkora a worldwide, non-exclusive, royalty-free licence to host, store, copy, display and share that content as needed to run, secure and promote the marketplace, for as long as it is on GoWorkora and afterwards where we need to keep records (see the {{/privacy|Privacy Policy}}).",
        "You confirm you have the rights to everything you post and that it does not break the law or anyone else’s rights. Reviews must be honest and based on real work.",
      ]],
      ["Moderation and enforcement", [
        "We may review, hide or remove tasks, profiles, messages, files or reviews, and we may restrict, suspend or close accounts, when we reasonably believe the {{/acceptable-use|Acceptable use policy}} or these terms have been broken, or to protect users, GoWorkora or the public. Where it is safe and lawful, we will tell you what we did and why, and you can ask us to look again by contacting [[SUPPORT EMAIL]].",
        "To give support, investigate reports and keep the service secure, authorised GoWorkora staff can open a time-limited, read-only view of an account. Each view needs a written reason, lasts at most 30 minutes and is logged. Staff cannot change anything or move money while viewing as you.",
      ]],
      ["Ending your account", [
        "You can request deactivation or deletion from Settings → Account. Our team reviews every request. Contracts that are awaiting funding, active, paused or in dispute must be finished or closed first, and we keep payment, contract and dispute records where the law requires it or to resolve disputes.",
        "We may close an account under the Moderation and enforcement section. Sections that by their nature should continue after an account closes (including payments owed, content licences for records, limits on liability and governing law) continue to apply.",
      ]],
      ["Service availability and changes", [
        "We work to keep GoWorkora available and secure, but it is provided as it is and as available. We may change, add or remove features. We will give reasonable notice of changes that materially reduce what you can do, where we can.",
        "We may update these terms. If a change is material, we will tell you by email or in your account before it takes effect. If you keep using GoWorkora after that, the new terms apply; if you do not agree, you can close your account.",
      ]],
      ["Our responsibility to you", [
        "Nothing in these terms limits rights you have under consumer law that cannot be excluded, including the Australian Consumer Law, the New Zealand Consumer Guarantees Act 1993 and Fair Trading Act 1986, and consumer laws in the UK and the European Union. Where you use GoWorkora for business purposes, the parties agree that the Consumer Guarantees Act 1993 does not apply, to the extent the law allows.",
        "To the extent the law allows, GoWorkora is not responsible for the conduct of clients or freelancers, the quality or legality of work, the accuracy of AI output, or losses that were not reasonably foreseeable. To the extent the law allows, our total liability to you for any claim related to GoWorkora is limited to the greater of the platform fees, Spark purchases and plan charges you paid us in the 12 months before the claim and [[LIABILITY CAP AMOUNT]].",
        "You are responsible for losses GoWorkora suffers because you broke these terms or the law, to the extent those losses were caused by you.",
      ]],
      ["Governing law and contact", [
        "These terms are governed by the laws of [[GOVERNING LAW COUNTRY]], and the courts of [[GOVERNING LAW COUNTRY]] have non-exclusive jurisdiction. If you are a consumer, you may also have the right to bring a claim where you live.",
        "Questions or complaints about these terms: [[SUPPORT EMAIL]] or [[REGISTERED ADDRESS]]. These terms take effect on [[EFFECTIVE DATE]].",
      ]],
    ],
  },
  "/privacy": {
    title: "Privacy Policy",
    nav: "Privacy Policy",
    summary: "What personal information GoWorkora collects, why, who it is shared with, how long it is kept and the rights you have over it.",
    sections: [
      ["Who is responsible for your information", [
        OPERATOR,
        "GoWorkora is responsible (the “controller”) for the personal information described here. You can reach our privacy contact at [[PRIVACY EMAIL]] or by post at [[REGISTERED ADDRESS]].",
        "This policy is written to meet the EU and UK General Data Protection Regulation, the New Zealand Privacy Act 2020 and the Australian Privacy Act 1988 (including the Australian Privacy Principles). It does not claim any certification.",
      ]],
      ["Information you give us", [
        [
          "Account: your email address, chosen account type (client or freelancer), and, if you add one, a password. Passwords are stored only as a secure hash by our authentication provider.",
          "Profile: name, professional title, summary, skills, experience, hourly rate, availability, country, region, city, time zone, phone number (optional), profile photo, portfolio images and, for clients, company name, logo and team members.",
          "Marketplace activity: tasks, attachments, proposals, invitations, offers, contracts, milestones, deliverable files, timesheet entries, reviews and saved tasks or talent.",
          "AI features (clients): your Ask Ora conversations, notes you ask Ora to remember, and the drafts, rankings and checks the AI features produce for you.",
          "Messages and calls: messages and attachments you send to other members. Video interviews connect your browser directly to the other participant’s browser and are not recorded by GoWorkora.",
          "Support and safety: support requests and attachments, safety reports, dispute statements and evidence files, contact-form enquiries and help-article feedback.",
          "Settings: notification, privacy and display preferences, and the dates you accepted these terms and this policy.",
        ],
      ]],
      ["Information created as you use GoWorkora", [
        [
          "Payment records: amounts, currencies, status, dates, platform fees and Stripe reference numbers for milestone funding, releases, refunds, payouts, Spark purchases and client plan subscriptions. We do not receive or store full card or bank account numbers.",
          "Spark balance and history of grants, purchases and spending.",
          "Security and audit records: sign-in and security events, administrator actions (including each read-only “view as user” session and its reason) and profile review decisions with their reasons.",
          "Notifications we send you, and, if you turn on browser push notifications, your push subscription and browser type.",
          "Usage statistics: anonymous page views and sign-up steps recorded without cookies or device storage. We record the page type (for example “/app/contracts/:contractId”, never the real address), the referring website, campaign tags, device type and whether you are signed in. We do not record your IP address, account, email or the full page address, and we do not count browsers that send Do Not Track or Global Privacy Control signals.",
          "Abuse prevention: to limit contact-form spam we store a one-way, salted fingerprint of the network address that sent the form, not the address itself.",
        ],
      ]],
      ["Information from others", [
        [
          "Stripe tells us whether a payment succeeded, was refunded or reversed, and whether a freelancer’s payout account is ready to receive transfers and payouts. Stripe collects identity and bank details for payouts directly, under its own privacy policy.",
          "Other members may share information about you in messages, reviews, reports, dispute evidence or company team invitations.",
        ],
      ]],
      ["How we use it and our lawful bases", [
        "Under the GDPR we must tell you the lawful basis for each use. Under the New Zealand and Australian privacy laws we use information only for the purposes we collected it for, or related purposes you would reasonably expect.",
        [
          "To run the marketplace you signed up for (contract): create and secure your account, show your profile, deliver messages and notifications, run contracts and milestones, provide the AI features a client uses, process payments and payouts, and provide support.",
          "To keep GoWorkora safe and improve it (legitimate interests): review profiles, moderate content, prevent fraud and abuse, investigate reports and disputes, protect accounts, keep audit records and understand anonymous usage. We balance these interests against your rights and you can object (see Your rights).",
          "To meet legal obligations: keep financial and tax records, respond to lawful requests and enforce our terms.",
          "With your consent: optional emails such as new-task alerts and product announcements, browser push notifications, and camera and microphone access for video interviews. You can withdraw consent at any time in Settings → Notifications or your browser settings.",
        ],
        "Profile approvals, moderation and dispute outcomes are decided by people on the GoWorkora team. We do not make decisions with legal or similarly significant effects about you by automated means alone. GoWorkora’s AI features only suggest, draft and check: a contract plan or task draft is saved only if the client chooses to use it, a delivery check is advice and never approves or rejects work by itself, and Ask Ora does only what the client asks, with every payment and every irreversible step waiting for the client to confirm it.",
      ]],
      ["Who can see your information", [
        [
          "Your profile is shown according to the visibility you choose in Settings → Privacy: public, GoWorkora members only, or private. Published public tasks and public reviews can be seen by anyone.",
          "Proposals, contracts, milestones, deliverables and messages are visible to the members involved.",
          "Authorised GoWorkora staff can see account information when needed for profile review, support, moderation, disputes, payments and security, including through the logged, read-only “view as user” tool.",
          "In a video interview your browser exchanges network addresses with the other participant’s browser so the call can connect directly.",
        ],
      ]],
      ["Service providers and other sharing", [
        "We do not sell personal information and we do not show third-party advertising. We share information only with:",
        [
          "Supabase: our database, authentication, file storage, server functions and real-time messaging. Supabase runs on Amazon Web Services infrastructure. Our project is hosted in [[DATA HOSTING REGION]].",
          "Stripe: milestone payments, Spark purchases, client plan subscriptions, refunds and freelancer payouts through Stripe Connect.",
          "Resend: delivery of notification emails and contact-form replies.",
          "Anthropic: its Claude AI model runs GoWorkora’s AI features (Ask Ora, AI task drafting, applicant ranking, delivery checks, contract plans, and dispute and scope summaries) when a member uses them. Anthropic receives only what a request needs. For contract plans and task drafting that is the task post and contract terms. For Ask Ora it can include the client’s own tasks, proposals, contracts, milestones, payments and messages, including names. Anthropic does not use this information to train its models. [[ANTHROPIC DATA RETENTION]]",
          "Amazon Web Services (S3 and CloudFront): hosting of the website files. Like any web host, it receives your network address when your browser loads the site.",
          "Google Fonts and jsDelivr: deliver the site’s fonts and a code library, and receive your network address when your browser downloads them. Photos and video on the site are served from GoWorkora’s own website. Google and Cloudflare STUN servers help video interviews connect and see your network address while a call starts.",
          "Your browser’s push service (for example Google, Mozilla or Apple), if you turn on push notifications.",
          "Cloudflare Turnstile, if we add it to protect sign-in from bots. We will update this policy when it is in use.",
          "Professional advisers, authorities or courts where the law requires it or to protect people from harm, and a buyer or successor if GoWorkora’s business is sold or reorganised.",
        ],
      ]],
      ["International transfers", [
        "Our providers process information in the United States and other countries, which may not have the same privacy laws as yours. Where the GDPR or UK GDPR applies, we rely on adequacy decisions or the European Commission’s standard contractual clauses (with the UK addendum) in our providers’ data processing terms. For New Zealand and Australian users, we take reasonable steps to ensure overseas recipients protect your information to comparable standards, as required by Information Privacy Principle 12 and Australian Privacy Principle 8.",
      ]],
      ["How long we keep it", [
        [
          "Account and profile information: while your account is open. After an approved deletion request we delete or anonymise it within [[DELETION PERIOD]], except the records below.",
          "Payment, fee, refund, payout and Spark records: [[FINANCIAL RECORD RETENTION PERIOD]], to meet tax and accounting law.",
          "Contracts, milestones, messages linked to contracts, disputes and their evidence: for as long as needed to resolve disputes and legal claims, and no longer than [[CONTRACT RECORD RETENTION PERIOD]].",
          "Security, audit and administrator records: [[SECURITY LOG RETENTION PERIOD]].",
          "Contact-form enquiries and support requests: [[SUPPORT RECORD RETENTION PERIOD]].",
          "Anonymous usage statistics contain no personal information and may be kept for trend reporting.",
        ],
      ]],
      ["How we protect it", [
        "Information is encrypted in transit. Database access is restricted by row-level security rules so members see only what they are allowed to see. Staff access is limited by role, administrator accounts require an authenticator app, and sensitive staff actions are logged. No system is perfectly secure; if a breach is likely to cause serious harm, we will notify you and the relevant regulator as the law requires.",
      ]],
      ["Your rights", [
        "Depending on where you live, you can ask to access the information we hold about you, correct it, delete it, receive a copy in a portable format, restrict or object to how we use it, and withdraw consent. You can edit most profile, privacy and notification details yourself in Settings, and request deletion from Settings → Account.",
        "To make any other request, email [[PRIVACY EMAIL]]. We will verify your identity first and reply within one month (GDPR), 20 working days (New Zealand) or 30 days (Australia). We may keep some information where the law requires it, and we will tell you if so.",
        "If you are unhappy with our response, you can complain to your data protection authority, such as the Office of the Privacy Commissioner in New Zealand, the Office of the Australian Information Commissioner, the UK Information Commissioner’s Office or your EU supervisory authority.",
      ]],
      ["Children", [
        "GoWorkora is not for anyone under 18 and we do not knowingly collect information from children. If you believe a child has created an account, contact [[PRIVACY EMAIL]] and we will remove it.",
      ]],
      ["Changes and contact", [
        "We will update this policy when the way we handle information changes, and tell you about material changes by email or in your account before they take effect. This policy takes effect on [[EFFECTIVE DATE]].",
        "Privacy questions: [[PRIVACY EMAIL]]. Cookies and device storage are explained in the {{/cookies|Cookie Policy}}.",
      ]],
    ],
  },
  "/cookies": {
    title: "Cookie Policy",
    nav: "Cookie Policy",
    summary: "GoWorkora sets no advertising or tracking cookies. This page lists the small amount of browser storage the site uses and why.",
    sections: [
      ["The short version", [
        "GoWorkora does not set any cookies of its own. Instead, the site keeps a few items in your browser’s local storage and session storage, all needed to keep you signed in, protect payments or remember a choice you made. Our usage statistics are recorded without cookies or any device storage.",
        "Because this storage is strictly necessary or remembers a setting you chose, we do not ask for consent before using it.",
      ]],
      ["Storage that keeps you signed in", [
        [
          "`sb-…-auth-token` (local storage): your Supabase sign-in session, so you stay signed in between visits. Removed when you sign out.",
          "`goworkora.adminViewAs` (local storage, staff only): marks a read-only “view as user” session for GoWorkora administrators. Removed when the view ends.",
        ],
      ]],
      ["Storage that protects payments", [
        [
          "`workora:payment:…` (session storage): a one-time key that stops a milestone being funded, released or refunded twice if you click again or reload. Cleared when the request finishes or the tab closes.",
          "`goworkora.gosparks.purchase.…` (session storage): the same protection for Spark purchases. Cleared when the tab closes.",
          "`goworkora.presetRole` (session storage): remembers whether you chose to sign up as a client or a freelancer while you confirm your email. Cleared after use or when the tab closes.",
        ],
      ]],
      ["Storage that remembers your choices", [
        [
          "`goworkora.theme` (local storage): light or dark appearance.",
          "`goworkora.freelancerSidebarCollapsed` and `goworkora.clientSidebarCollapsed` (local storage): whether the workspace sidebar is collapsed.",
          "`goworkora-message-favorites:…` (local storage): conversations you starred, on this device.",
        ],
        "These stay until you change the setting or clear your browser storage.",
      ]],
      ["Push notifications", [
        "If you turn on browser notifications, GoWorkora installs a small service worker that only displays notifications we send. You can turn them off in Settings → Notifications or in your browser.",
      ]],
      ["Other services", [
        "Stripe’s checkout and payout pages run on Stripe’s own websites and may set cookies there for security and fraud prevention, under Stripe’s cookie policy. Google Fonts and jsDelivr deliver fonts and a code library to your browser and do not set cookies on GoWorkora. If we add Cloudflare Turnstile to protect sign-in, we will update this page.",
      ]],
      ["Managing storage", [
        "You can clear or block site storage in your browser settings. If you block local storage, you will not be able to stay signed in, and payment pages may not work.",
        "Questions: [[PRIVACY EMAIL]]. More about how we handle personal information is in the {{/privacy|Privacy Policy}}. This policy takes effect on [[EFFECTIVE DATE]].",
      ]],
    ],
  },
  "/fees": {
    title: "Fees and Payment Protection",
    nav: "Fees and payment protection",
    summary: `What GoWorkora charges, how milestone payments are held and released, and how Sparks work. In short: free to join, a ${FEE_PERCENT} fee when a milestone is released.`,
    sections: [
      ["What is free", [
        "Creating an account, building a profile, posting tasks, browsing talent, messaging, and replying to a client’s invitation are free. Clients can hire, manage contracts and pay entirely on the Free plan; an optional paid plan adds AI features.",
      ]],
      ["Client plans", [
        [
          "Free: US$0. Everything is done by hand, end to end.",
          `Pro: ${usd(PLAN.pro.monthly_price_minor)} a month, or ${usd(PLAN.pro.yearly_price_minor)} a year, for one person. Adds every AI feature, including Ask Ora.`,
          `Team: ${usd(PLAN.team.monthly_price_minor)} a month, or ${usd(PLAN.team.yearly_price_minor)} a year. Pro for up to ${PLAN.team.seats} people in your company, on one bill.`,
        ],
        "New clients can use Pro free for 14 days, with no card needed. Nothing is charged when the trial ends; the account stays on the Free plan unless you choose a paid plan.",
        "Paid plans are billed in advance, monthly or yearly, through Stripe, and renew automatically until cancelled. Prices are in US dollars and the amount is shown at checkout before you pay.",
        "You can cancel at any time from Settings → Plan & billing. Your plan stays active until the end of the period you have already paid for, and it does not renew.",
        "Plan charges are separate from milestone payments and from the platform fee. GoWorkora may turn AI features off for an account that misuses them; see the {{/terms|Terms of Service}}.",
      ]],
      ["The platform fee", [
        `When a milestone is released, GoWorkora keeps ${FEE_PERCENT} of the milestone amount, with a minimum of ${MINIMUM_FEE}, and never more than the milestone itself. The fee comes out of the released amount: the client pays the agreed milestone amount and nothing on top.`,
        `Example: on a ${formatUsd(EXAMPLE_MILESTONE_MINOR)} milestone, the fee is ${formatUsd(EXAMPLE_FEE_MINOR)} and the freelancer receives ${formatUsd(EXAMPLE_MILESTONE_MINOR - EXAMPLE_FEE_MINOR)}.`,
        "No fee is charged on a milestone that is never funded, or that is refunded to the client before release.",
        "[[TAX TREATMENT OF FEES]]. You are responsible for your own taxes on money you pay or earn through GoWorkora.",
      ]],
      ["How payment protection works", [
        [
          "Fund: before work on a milestone starts, the client pays the milestone amount through Stripe Checkout. Card details go to Stripe; GoWorkora never sees them.",
          "Hold: the payment is held in GoWorkora’s Stripe platform account. It is not paid to the freelancer yet, and the freelancer can see that the milestone is funded.",
          "Submit: the freelancer delivers the work against that milestone.",
          "Review: the client approves it, requests changes, or opens a dispute. A milestone with changes requested stays funded.",
          "Release: when the client releases an approved milestone, the amount less the platform fee is transferred to the freelancer’s Stripe account.",
          `Automatic release: if the client does not approve the work, request changes or open a dispute within ${AUTO_RELEASE_DAYS} days of a submission, the milestone can be approved and released automatically. This applies only when the milestone has a “done means” checklist both sides agreed, the latest delivery check found every agreed point met (an automated condition, not an approval or guarantee by GoWorkora), the milestone was funded through Stripe, the contract is active, no dispute is open and the freelancer’s Stripe account can receive payouts. The client is reminded 2 days before. Approving, requesting changes, refunding or opening a dispute before then stops it.`,
        ],
        "GoWorkora uses the word “escrow” to describe this hold. GoWorkora is not a licensed escrow agent or bank, and held funds are not kept in a trust account; they are held through Stripe until they are released or refunded.",
        "Funds are released only by the client’s release or by the automatic release described above, or moved as a result of a GoWorkora dispute decision or a refund. See {{/refunds|Refunds and disputes}}.",
      ]],
      ["Currencies and limits", [
        "All prices, milestones, plans, Spark packs and payouts are in US dollars. GoWorkora does not convert currencies; your bank or card issuer may charge conversion fees. The minimum milestone is currently US$5.00.",
      ]],
      ["Getting paid as a freelancer", [
        "To receive money, connect a Stripe account from your earnings page. Stripe verifies your identity and bank details and pays released funds to your bank on your Stripe payout schedule. Stripe’s Connected Account Agreement applies between you and Stripe. GoWorkora cannot release payouts that Stripe has paused while it completes checks.",
      ]],
      ["Hourly contracts", [
        "Time logged in a timesheet is a record only and is not charged automatically. Hourly work is paid through funded milestones in the same way as fixed-price work.",
      ]],
      ["Sparks", [
        [
          `New freelancers receive ${GOSPARK_WELCOME_GRANT} free Sparks.`,
          `A proposal to a public task uses ${GOSPARK_PROPOSAL_COST} Sparks unless the task shows a different cost. The exact cost is shown before you submit, and Sparks are spent only when the proposal is submitted. Saving or editing a draft is free.`,
          "Replying to a client’s invitation uses no Sparks.",
          `Packs are one-off purchases through Stripe Checkout: ${PACK_LIST.join("; ")}.`,
          "Sparks have no cash value, do not expire while your account is open, and cannot be withdrawn, transferred or used outside GoWorkora.",
        ],
        "Refunds of Spark purchases are covered in {{/refunds|Refunds and disputes}}.",
      ]],
      ["Changes to fees", [
        "We will give at least [[FEE CHANGE NOTICE PERIOD]] notice by email or in your account before increasing any fee. A fee change does not apply to milestones already funded when it takes effect.",
      ]],
    ],
  },
  "/refunds": {
    title: "Refunds and Disputes",
    nav: "Refunds and disputes",
    summary: "When money can be returned, how Spark purchases are treated, and how GoWorkora reviews a disagreement between a client and a freelancer.",
    sections: [
      ["Refunding a funded milestone", [
        "Before a milestone is released, the client can refund it in full from the payments page. The whole remaining funded amount goes back to the original payment method through Stripe, the milestone closes, and no platform fee is charged. Partial refunds are not currently available.",
        "Banks usually show a refund within 5 to 10 business days. GoWorkora cannot speed this up once Stripe has sent it.",
        "If the freelancer has already delivered work for the milestone, request changes or open a dispute rather than refunding. Refunding delivered work to avoid paying for it breaks the {{/acceptable-use|Acceptable use policy}}.",
      ]],
      ["After a milestone is released", [
        "Released money has been transferred to the freelancer, so GoWorkora cannot refund it from the platform. Raise the problem with the freelancer first, then contact [[SUPPORT EMAIL]] if you need help. This does not affect any rights you have under consumer law.",
      ]],
      ["Spark purchases", [
        "Sparks have no cash value and spent Sparks are not returned, including when a client closes a task or does not hire. If a purchase was charged in error, charged twice, or the Sparks did not arrive, contact [[SUPPORT EMAIL]] and we will fix it, either by adding the Sparks or refunding the payment. Refunding a pack removes its Sparks from your balance. Nothing here limits your rights under consumer law.",
      ]],
      ["Try to resolve it together first", [
        "Most problems are solved by talking in the contract’s messages and, for a submitted milestone, by requesting changes with clear feedback.",
      ]],
      ["Opening a dispute", [
        [
          "Either the client or the freelancer can open a dispute from an active or paused contract, about a specific milestone or the contract as a whole.",
          "Choose a category and explain what happened in at least 30 characters. Only one open dispute is allowed for the same milestone or contract.",
          "Both sides can add messages and evidence files (PDF, Word, plain text, JPEG, PNG or WebP, up to 15 MB each).",
          "The other party is notified straight away.",
        ],
      ]],
      ["What happens during a dispute", [
        "While a dispute is open, the contract is placed on hold: new milestone funding, submissions, approvals and releases (including automatic releases) are paused, and the money already held stays where it is. Messaging continues as normal.",
        "A GoWorkora team member reviews the contract, milestones, submissions, messages and evidence, and may ask either side for more information. Keep all communication on GoWorkora so it can be reviewed. Delivery check results and other AI summaries are one part of the evidence: the team weighs them alongside everything else and is not bound by them.",
      ]],
      ["Decisions and second review", [
        "The reviewer decides in favour of the client, in favour of the freelancer, or splits the outcome, and explains the decision in the dispute record. Both sides are notified. GoWorkora then releases or returns the held funds in line with the decision.",
        "Either side can ask once for a second review of a decision, giving reasons (20 to 2,000 characters). After that, the dispute is closed and the contract returns to its previous state, or is completed or cancelled as decided.",
        "GoWorkora’s decision is about funds held on GoWorkora. It is not a court or arbitration ruling, and either party keeps their legal rights against the other.",
      ]],
      ["Card chargebacks", [
        "Please use the dispute process before asking your card issuer to reverse a payment. If a chargeback is made, Stripe and the card issuer decide it, and GoWorkora may pause the related contract and account while it is resolved.",
      ]],
      ["Complaints about GoWorkora", [
        "If you are unhappy with how we handled a refund or dispute, email [[SUPPORT EMAIL]] with the contract or dispute reference. This policy takes effect on [[EFFECTIVE DATE]].",
      ]],
    ],
  },
  "/acceptable-use": {
    title: "Acceptable Use Policy",
    nav: "Acceptable use",
    summary: "The rules every client and freelancer agrees to, so GoWorkora stays safe, honest and fair.",
    sections: [
      ["Be who you say you are", [
        [
          "Use your real identity and accurate profile details. Do not impersonate anyone or misrepresent your skills, experience, location or company.",
          "Hold one account. Do not share, sell, rent or transfer an account, or create extra accounts to get more free Sparks or avoid a restriction.",
          "Write honest reviews about real work. Do not offer anything in exchange for a review or threaten someone over one.",
        ],
      ]],
      ["Treat people with respect", [
        [
          "No harassment, threats, hate speech, sexual content or unwanted contact.",
          "Do not discriminate in hiring or applying because of race, ethnicity, religion, sex, gender identity, sexual orientation, disability, age or another protected characteristic.",
          "Do not share someone else’s personal information without a lawful reason.",
        ],
      ]],
      ["Work that is not allowed", [
        [
          "Anything illegal where you or the other party are, including fraud, money laundering, and trading in prohibited goods.",
          "Work that infringes someone’s copyright, trademark or other rights, or that creates fake reviews, fake engagement or misleading content.",
          "Malware, phishing, spam, or unauthorised access to systems or accounts.",
          "Adult sexual services, or anything that exploits or endangers children.",
          "Tasks that require payment to apply, “unlock” work or receive training.",
        ],
      ]],
      ["Keep payments on GoWorkora", [
        [
          "Do not ask someone you met on GoWorkora to pay or be paid outside GoWorkora for work found here. Off-platform payments have no milestone protection and no dispute review.",
          "Never ask for or share sign-in codes, passwords or full card or bank details in messages.",
          "Do not misuse refunds or chargebacks, for example by refunding delivered work to avoid paying for it.",
        ],
      ]],
      ["Respect the platform", [
        [
          "Do not scrape, copy or harvest data from GoWorkora, or access it with bots or automated tools, other than search engines indexing public pages.",
          "Do not probe, test or bypass security, rate limits, profile review or other controls. If you find a security problem, report it to [[SUPPORT EMAIL]] and do not access other people’s data.",
          "Upload only files you have the right to share, and do not upload files containing malware.",
        ],
      ]],
      ["Reporting a problem", [
        "Report unsafe behaviour, scams or content that breaks these rules with the Report button on the message, profile or task involved (signed-in members), or through {{/contact?subject=safety-report|Contact → Safety report}}. If someone is in immediate danger, contact local emergency services first.",
      ]],
      ["What we do when rules are broken", [
        "We may warn you, hide or remove content or tasks, adjust Sparks obtained unfairly, restrict features, place an account on hold, or suspend or close it. We consider how serious the issue is, whether it has happened before and the risk to others. Where safe and lawful, we will explain what we did, and you can ask us to review it at [[SUPPORT EMAIL]]. This policy takes effect on [[EFFECTIVE DATE]].",
      ]],
    ],
  },
});

/** Every placeholder token (e.g. "COMPANY LEGAL NAME") still present in the legal documents. */
export function legalPlaceholders(documents = LEGAL_DOCUMENTS) {
  const found = new Set();
  const visit = (value) => {
    if (typeof value === "string") for (const match of value.matchAll(LEGAL_PLACEHOLDER_PATTERN)) found.add(match[1]);
    else if (value && typeof value === "object") Object.values(value).forEach(visit);
  };
  visit([documents, LEGAL_EFFECTIVE_DATE]);
  return [...found].sort();
}
