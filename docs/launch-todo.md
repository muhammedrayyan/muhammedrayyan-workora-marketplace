# GoWorkora launch to-do

Status as of 2026-11-26. Tick items off as they are done.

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
- [ ] **A14. Production function secret** — confirm `WORKORA_PUBLIC_ACTION_SALT` (32+ random characters) is set for the `public-page-actions` edge function; without it the Contact form fails.
- [ ] **A15. Mobile apps (iOS + Android)** — the apps in `mobile/` are built and Android-tested (see `mobile/README.md`). To test iPhone and publish:
  - Install Xcode from the Mac App Store (needed to build and test the iPhone app).
  - Apple Developer Program (US$99/year) and Google Play Console (US$25 one-off); an Expo account for EAS builds.
  - Push notifications: Firebase project (`google-services.json` + FCM V1 key) and an Apple APNs key, added via `eas credentials`.
  - Store listings: screenshots, description, privacy labels, and a support URL.
  - App links: the website must serve `/.well-known/apple-app-site-association` (needs Apple Team ID) and `/.well-known/assetlinks.json` (needs Play signing SHA-256).
- [ ] **A13. Decisions from this round** (defaults are in place; tell Claude to change any):
  - [ ] Clients can refund a funded milestone in full until release, even after work is submitted. Keep, or block once work is submitted?
  - [ ] Dispute outcomes: admins can only refund in full; there is no split payout. OK for beta?
  - [ ] Should users be notified when an admin uses "view as user" on their account? (Privacy policy currently discloses it generally.)
  - [ ] Beta invites: an invite for one role can be used for the other (recorded, not blocked). OK?
  - [ ] Who gets the founding-beta permissions (currently super, support and operations admins)?
  - [ ] Health-check alerts: comment only when the failing checks change (default) or every 15 minutes?
- [ ] **A11. Founding users** — list of 20–50 freelancers (2–3 categories) and 5–10 clients to invite to the closed beta.

## B. Claude (can do now, no input needed)

- [ ] **B1. Release preview work to production** (needs your approval; password sign-in also needs A12 and ideally A5 first). Branch `codex/launch-security-blockers`.
  - Database: the 34 migrations after `20261121204549`, applied in file order (`20261122100000` … `20261127150000`), with a drift check first; `pgrst.db_pre_request` for view-as is set by `20261122100100`. Replaying them in order on a separate local copy succeeded (2026-11-26).
  - First decide where production lives (new Supabase Pro project vs. upgrading the current one) and where the site is hosted; see `docs/production-readiness.md`.
  - Functions: deploy `admin-view-as` and `ai-contract-plan` (needs the `ANTHROPIC_API_KEY` secret); redeploy `stripe-webhook`, `notification-email-worker` and every function using `_shared/workora.ts`.
  - Stripe dashboard (when keys exist): add webhook events `charge.succeeded`, `charge.updated`, `charge.refund.updated`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`.
  - Push to main (publishes site + starts the 15-minute health check), then live test.
- [x] **B2. Legal pages drafted** — Terms, Privacy, Cookies, Fees & payment protection, Refunds & disputes, Acceptable use. 16 `[[PLACEHOLDERS]]` + "Draft — pending legal review" banner; `GOWORKORA_LEGAL_FINAL=1` test blocks launch until filled. Open points for you/lawyer in `docs/legal-pages.md`.
- [x] **B3. Founding beta** — honest empty states, `/tell-us-what-you-need` form (admin list + email), beta invite links (Control Centre → Founding beta).
- [x] **B4. Site monitoring** — `.github/workflows/site-health.yml` every 15 min; opens/closes a `site-down` GitHub issue (emails you). Runs only after push to main. See `docs/monitoring.md`.
- [x] **B5. Small fixes** — sign-up account-type hint no longer wraps; a blocked job publish is kept as a draft; the phone approval badge was already in the top bar.
- [x] **B6. Stripe processing fees** recorded per payment (idempotent) and shown in Financials. See `docs/financials.md`.
- [x] **B8. Password sign-in** (optional, after code sign-up) with takeover protections. See `docs/password-sign-in.md`.
- [x] **B9. End-to-end QA** of freelancer, client and admin workflows: three rounds, all findings fixed except payment-only H-3 (see `docs/qa/2026-11-25-end-to-end.md`).
- [x] **B10. Live Control Centre**: every admin queue on real data with live updates; new Enquiries, Account requests and member safety reports (see `docs/admin-audit-2026-11-26.md`).
- [x] **B11. Native apps** — Expo/React Native app for freelancers and clients in `mobile/`, same backend; Android end-to-end QA passed (payments excluded). Release needs the migration `20261127100000_mobile_push_tokens.sql` and redeploying `notification-push-worker`.
- [ ] **B7. Clean-up (needs your OK to delete)** — remove 16 finished builder worktrees + 4 just-merged ones (all work is on the branch); delete `@test.invalid` accounts and the "Support Lite" test role in the local demo DB; stop the spare launch-test database. Keep the 4190 preview running while you review.

## C. Together (after A1–A5)

- [ ] **C1. Wire keys** — Resend → notification worker; Stripe test → demo; Turnstile → forms.
- [ ] **C2. Full payment test on demo** — fund → release → payout → refund → dispute.
- [ ] **C3. Switch Stripe to live** and remove "Stripe test mode" wording.
- [ ] **C4. One full live test with real people** — sign-up → approval → job → proposal → contract → payment → release → payout → review, emails arriving at each step.
- [ ] **C5. Backups & alerts** — confirm Supabase plan has daily backups (PITR if possible) and error alerts reach you.
- [ ] **C6. Closed beta** — invite founding freelancers first, then clients; help each first hire personally.
- [ ] **C7. Open marketing** — after several real jobs paid out with no problems.
