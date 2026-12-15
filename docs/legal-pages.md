# Legal pages

Six public legal pages describe how GoWorkora works today. They are a draft
for a lawyer to review, not approved legal advice.

| Route | Page | Covers |
|---|---|---|
| `/terms` | Terms of Service | Operator, marketplace role, eligibility (18+), sign-in (email code + optional password), profile review, jobs/proposals/GoSparks, contracts and milestones, payments summary, content licence, moderation and "view as user", account closure, changes, liability and consumer-law carve-outs, governing law |
| `/privacy` | Privacy Policy | Controller, data collected (given, generated, from others), lawful bases (GDPR) and purpose limits (NZ IPPs / APPs), visibility, processors, international transfers, retention, security, rights and regulators, children |
| `/cookies` | Cookie Policy | No first-party cookies; every local/session storage key the site uses; push service worker; Stripe/Google Fonts/jsDelivr |
| `/fees` | Fees and Payment Protection | Free actions, 10% release fee (min 1.00), worked example, how the milestone hold works, "escrow" wording, currencies, payouts via Stripe Connect, hourly contracts, GoSparks |
| `/refunds` | Refunds and Disputes | Milestone refunds (full only, before release), released funds, GoSpark purchases, dispute opening, contract hold, decisions, one second review, chargebacks, complaints |
| `/acceptable-use` | Acceptable Use Policy | Identity, conduct, prohibited work, payment rules, platform integrity, reporting, enforcement |

## Where the copy lives

- Copy: `public/goworkora/pages/legal-content.js` (`LEGAL_DOCUMENTS`).
  Fee and GoSpark figures are interpolated from the constants in
  `pages/public-content.js`, so they cannot drift from the Pricing page.
- Rendering: `legalPage()` in `public/goworkora/pages/public-pages.js`.
  `[[NAME]]` renders as a highlighted `<mark>`, `{{/route|label}}` as an
  in-app link and `` `key` `` as code.
- Routes: `routing/site-routes.js`; sitemap: `sitemap.xml`; footer:
  `SITE_FOOTER_GROUPS` in `shared/site-chrome.js` plus the static footer in
  `index.html`.

## Launch checklist

1. Replace every placeholder below in `legal-content.js`.
2. Set `LEGAL_DRAFT_BANNER = ""` (removes the "Draft — pending legal review"
   banner on all six pages).
3. Run `GOWORKORA_LEGAL_FINAL=1 node --test tests/legal-pages.test.mjs`. It
   fails while any `[[` placeholder remains or the banner is still set.
4. Bump the `?v=` key on `pages/public-pages.js` in `main.js` (and
   `main.js` in `index.html`), then `npm run static:sync`.

## Placeholders

| Placeholder | Used in | Notes |
|---|---|---|
| `[[COMPANY LEGAL NAME]]` | Terms, Privacy | Operating entity |
| `[[REGISTRATION NUMBER]]` | Terms, Privacy | Company number (and NZBN/ABN if relevant) |
| `[[REGISTERED ADDRESS]]` | Terms, Privacy | Also the postal contact point |
| `[[GOVERNING LAW COUNTRY]]` | Terms | Governing law and courts |
| `[[SUPPORT EMAIL]]` | Terms, Refunds, Acceptable use | Support, complaints, security reports |
| `[[PRIVACY EMAIL]]` | Privacy, Cookies | Privacy officer / data requests |
| `[[EFFECTIVE DATE]]` | All pages (header line and closing sentence) | |
| `[[LIABILITY CAP AMOUNT]]` | Terms | Floor of the liability cap |
| `[[DATA HOSTING REGION]]` | Privacy | Supabase project region (check the dashboard) |
| `[[DELETION PERIOD]]` | Privacy | Time to delete/anonymise after an approved deletion request |
| `[[FINANCIAL RECORD RETENTION PERIOD]]` | Privacy | e.g. NZ 7 years, AU 5 years; confirm |
| `[[CONTRACT RECORD RETENTION PERIOD]]` | Privacy | Contracts, messages, disputes, evidence |
| `[[SECURITY LOG RETENTION PERIOD]]` | Privacy | Audit logs, admin actions, view-as sessions |
| `[[SUPPORT RECORD RETENTION PERIOD]]` | Privacy | Support requests, contact-form submissions |
| `[[TAX TREATMENT OF FEES]]` | Fees | Whether GST/VAT is included or added, and registration numbers |
| `[[FEE CHANGE NOTICE PERIOD]]` | Fees | Notice before a fee increase |

## Facts the copy relies on (and where they come from)

- Sign-in: emailed code; optional password ≥10 chars; reset by code
  (`docs/password-sign-in.md`). Admins need an authenticator (AAL2).
- Profile review: `draft → pending → approved | changes_requested | rejected`;
  unapproved accounts cannot publish jobs, submit proposals, send invitations
  or offers, create contracts or fund payments; "usually within 2 working
  days" is the in-product message (`20261121204028_profile_approval_locks.sql`).
- Fee: `payments.platform_fee_basis_points = 1000`, minimum 100 minor units,
  capped at the amount, charged on release only; no client-side fee
  (`20260718090000_stripe_connect_payments.sql`, `docs/financials.md`).
- Minimum milestone 5.00; currencies AUD and USD (`payments.*` settings).
- Funding through Stripe Checkout on the platform account; release by
  `transfers.create` to a Stripe Connect **Express** account
  (`supabase/functions/stripe-*`).
- Refunds: client (or admin) only, before release, full remaining amount only
  (`payments.refund_policy = full_before_release`).
- Disputes: either party on an active/paused contract; one active dispute per
  milestone/contract; 30–10,000 char description; evidence PDF/Word/text/
  JPEG/PNG/WebP ≤15 MB; contract on hold while open; admin outcomes
  client/freelancer/split; one second review (20–2,000 chars)
  (`20260719200000_trust_admin_revenue.sql`, `20261121103536_dispute_contract_hold.sql`).
- GoSparks: 20 welcome, 4 per public proposal, free for invitations, packs
  20/50/100 for US$4/8/13, no cash value, purchase refunds remove credits
  (`docs/gospark-application-credits.md`, `20261121103806_price_gosparks_in_usd.sql`).
- Account deletion: `request_account_change` creates a reviewed request;
  blocked while a contract is pending funding, active, paused or disputed.
- View as user: reason required, ≤30 minutes, read-only enforced in the
  database, audited (`20261122100100_admin_view_as.sql`). The user is **not**
  notified.
- Analytics: `record_analytics_event`, no cookies/storage/IP/user id, route
  patterns only, DNT/GPC respected; production only.
- Browser storage keys: see the Cookie Policy; `tests/legal-pages.test.mjs`
  fails if a listed key disappears from the code or `document.cookie` appears.
- Third parties actually contacted by the browser: Supabase, Stripe, Google
  Fonts, jsDelivr (Supabase JS library), Google/Cloudflare STUN (video
  interviews), Pexels (homepage background video). Server side: Resend
  (notification and contact emails), web-push services.
- Client plans (Free / Pro $29 / Team $79, 14-day Pro trial with no card,
  cancel at period end, admin can turn AI off): `20261201130000_client_plans.sql`,
  `supabase/functions/stripe-subscription-checkout`, `stripe-billing-portal`,
  the subscription branch of `stripe-webhook`, and the Stripe portal setting
  "cancel at period end". Prices shown on the site come from `shared/plans.js`.
- Automatic release after 7 days (agreed checklist, passed delivery check,
  Stripe-funded, active contract with no dispute, payout-ready freelancer,
  reminder 2 days before): `20261130220000_verified_delivery.sql` and
  `supabase/functions/milestone-auto-release`.
- The delivery check (Terms › "AI features and the delivery check"): it marks
  each agreed point met / partly met / not met / can't tell, reads only the
  submission and a public link (opened read-only, no sign-in, no forms), and
  the AI is told never to call work approved, passed, guaranteed, secure,
  lawful, original or good quality, or to tell anyone to pay:
  `_shared/delivery-check.ts` (CHECK_SYSTEM), `_shared/site-test.ts`,
  `features/contracts/verified-delivery.js` (CHECK_ADVISORY shown on every
  report). The UI says "All points met" / "Points to review", never "Passed".
- Ask Ora data flows (what is sent to Anthropic: the client's own account data
  for the question asked, saved notes, earlier chat summaries):
  `supabase/functions/ask-ora`, `_shared/ora.ts`, `20261201120000_ora_notes.sql`.

## What a lawyer must check

**Business and structure**
- Governing law, jurisdiction, entity, and whether the company needs an EU/UK
  GDPR representative (Art. 27) or a DPO.
- Minimum age of 18 and the one-account rule.
- Whether to add a non-circumvention clause (the Acceptable use policy only
  prohibits steering payments off-platform; there is no fee or term attached).
- Default IP ownership of work product: the Terms leave it to the parties.
- Liability cap, indemnity wording and the NZ Consumer Guarantees Act
  business contracting-out sentence (requires the business-purpose conditions
  in s 43 to be met).

**AI and the delivery check**
- The "AI features and the delivery check" section: that the check is
  described as help, not an inspection, certification or guarantee; that the
  client decides; and that the exclusion of responsibility for reliance on AI
  output is enforceable where we operate (it is subject to non-excludable
  consumer rights, which the Terms preserve).
- Automatic release uses the check result as one condition. Confirm that
  "the client did not respond within the review period they agreed to" is a
  sound basis for releasing funds, and that the reminder (2 days before) and
  the Fees page wording give enough notice.
- Marketing and in-product wording now says "reviews against the agreed list"
  and "All points met · your call" rather than "checks the work", "passed" or
  "ready to approve". Check the demo videos' narration before using them
  publicly: they were recorded with the older wording.

**Payments (highest risk)**
- "Escrow" wording. Funds sit in GoWorkora's Stripe platform balance, not a
  trust account; the pages say GoWorkora is not a licensed escrow agent.
  Confirm this is acceptable in each target market and under Stripe's terms
  (separate charges and transfers), and whether any money-transmission /
  stored-value / AML registration is needed.
- Payments are still locked to Stripe **test mode** in the database
  (`payments.test_mode = true`, `live_mode_enabled = false`). The pages
  describe the intended live behaviour.
- Product gaps the copy papers over — decide policy or fix the product:
  - A client can refund a funded milestone in full even after the freelancer
    has submitted work (UI offers "Request full refund" until release). The
    Refunds page discourages this and the Acceptable use policy forbids
    misuse, but the product does not block it.
  - Dispute outcomes are recorded, but money movement is not automated:
    administrators can refund in full, cannot release on the client's behalf
    (`prepare_milestone_release` is client-only) and cannot make a partial
    refund for a "split" outcome while `full_before_release` is set. The
    Refunds page says GoWorkora "releases or returns the held funds in line
    with the decision".
  - Whether refunds are blocked while a dispute holds the contract (the hold
    trigger does not list `refunded`).
- Who bears Stripe processing fees (not recorded today) and the tax
  treatment of the platform fee and GoSpark packs.
- GoSpark refunds vs. the Australian Consumer Law / NZ CGA, and whether
  "no expiry while the account is open" is the intended rule.
- "5 to 10 business days" refund timing is Stripe's typical guidance.

**Privacy**
- Lawful bases per purpose and whether a legitimate-interests assessment is
  needed for analytics, moderation and view-as.
- "View as user" is not disclosed to the affected user at the time; confirm
  the Terms/Privacy disclosure is sufficient.
- `email_managed_services` notification preference defaults to **on**;
  confirm it is service messaging rather than marketing, or change the
  default to opt-in.
- Retention periods (all placeholders) and whether analytics events need a
  purge job (none exists today).
- Transfer mechanisms with each provider (Supabase, Stripe, Resend, GitHub,
  Google, jsDelivr/Cloudflare, Pexels) and that their DPAs are signed.
- Whether STUN servers and the peer-to-peer IP exchange in video interviews
  need more prominent notice.
- Breach notification wording (NZ notifiable breaches, AU NDB scheme, GDPR
  72 hours).

**Cookies**
- That no consent banner is needed: only strictly necessary and
  user-requested preference storage is used, and analytics is storage-free.
  Re-check if Turnstile or any new analytics/marketing tool is added.
