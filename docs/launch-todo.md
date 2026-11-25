# GoWorkora launch to-do

Status as of 2026-11-22. Tick items off as they are done.

## A. You (needs your accounts, keys or decisions)

- [ ] **A1. Resend account + domain** (fixes BOTH sign-in emails and notification emails)
  - Create a Resend account, add `goworkora.com`, add the DNS records it gives you (SPF, DKIM, return-path) at your domain registrar, wait until it says "Verified".
  - Create an API key and send it to Claude (for the notification email worker).
  - In Supabase Dashboard → Authentication → Emails → SMTP Settings: enable custom SMTP — host `smtp.resend.com`, port `465`, user `resend`, password = the Resend API key, sender `GoWorkora <no-reply@goworkora.com>`.
  - Then raise Authentication → Rate Limits → "emails sent per hour" (e.g. 100+).
- [ ] **A2. Confirm sign-in email delivery today** — Supabase Dashboard → Authentication → Emails → SMTP Settings: is custom SMTP on? If not, real users may not receive sign-in codes (built-in sender is limited to a few emails/hour and may only deliver to team members).
- [ ] **A3. Stripe test keys** — Stripe Dashboard (test mode) → Developers → API keys: secret key + webhook signing secret. Send to Claude (tested on demo only).
- [ ] **A4. Stripe live activation** — complete business verification in Stripe, enable Connect (Express) for freelancer payouts; live keys only after A3 testing passes.
- [ ] **A5. Bot protection** — Cloudflare Turnstile site key + secret key, or tell Claude "skip".
- [ ] **A6. Business details for legal pages** — legal company name, registration number (NZBN/ABN/other), registered address, country whose law applies, support email, privacy contact email.
- [ ] **A7. Legal review** — have a lawyer (or a reputable template service) review the Terms, Privacy Policy and Fees/Refunds drafts Claude prepares.
- [ ] **A8. Decisions still open**
  - [ ] "Total earned" shows gross (before fees)?
  - [ ] Withdrawn offer → proposal back to "shortlisted"?
  - [ ] GoSpark prices in USD?
  - [ ] Redesign lime `icon.svg` in gold?
  - [ ] Sign-up flow defaults OK (code first, pending users can browse only, both roles reviewed)?
  - [ ] Admin defaults OK (view-only "view as user", automatic + manual expenses, admin-team roles only)?
- [ ] **A9. Operations owner** — who reviews profile approvals (promise: within 2 working days) and who answers the support inbox.
- [ ] **A10. Approve production release** of the work on the local preview (workspace shell, roles & access, view-as, financials).
- [ ] **A12. Password sign-in settings** — Supabase Dashboard → Authentication → Sign In / Providers → Email: Confirm email ON, Secure password change ON, Minimum password length 10, Prevent leaked passwords ON (Pro plan). Must be done before password sign-in goes live (see `docs/password-sign-in.md`).
- [ ] **A11. Founding users** — list of 20–50 freelancers (2–3 categories) and 5–10 clients to invite to the closed beta.

## B. Claude (can do now, no input needed)

- [ ] **B1. Release preview work to production** (after A10 and A12): 5 database updates (including password sign-in safety) with drift check, deploy `admin-view-as`, redeploy payment functions, enable the view-as request check, publish site, live test.
- [ ] **B2. Draft legal pages** from how GoWorkora actually works: Terms of Service, Privacy Policy, Fees & payment protection, Refunds & disputes, Acceptable use, Cookies. Business details left as clearly marked blanks until A6.
- [ ] **B3. Empty-marketplace experience** — honest "founding talent" states on Find Talent / Find Work, a "tell us what you need" request for clients, invite links for the beta.
- [ ] **B4. Site monitoring** — scheduled health check (site, sign-in page, database, functions) that alerts on failure.
- [ ] **B5. Small fixes** — "Joining as a freelancer" label wrapping; blocked job publish should save as draft; approval badge visibility on phones.
- [ ] **B6. Stripe processing fees** recorded per payment so Financials shows real costs (code ready before keys arrive).
- [ ] **B7. Clean-up (needs your OK to delete)** — `@test.invalid` accounts, "Support Lite" test role/admin in the local demo DB; stop local test servers; remove finished builder worktrees.

## C. Together (after A1–A5)

- [ ] **C1. Wire keys** — Resend → notification worker; Stripe test → demo; Turnstile → forms.
- [ ] **C2. Full payment test on demo** — fund → release → payout → refund → dispute.
- [ ] **C3. Switch Stripe to live** and remove "Stripe test mode" wording.
- [ ] **C4. One full live test with real people** — sign-up → approval → job → proposal → contract → payment → release → payout → review, emails arriving at each step.
- [ ] **C5. Backups & alerts** — confirm Supabase plan has daily backups (PITR if possible) and error alerts reach you.
- [ ] **C6. Closed beta** — invite founding freelancers first, then clients; help each first hire personally.
- [ ] **C7. Open marketing** — after several real jobs paid out with no problems.
