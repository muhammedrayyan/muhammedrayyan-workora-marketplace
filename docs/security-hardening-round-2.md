# GoWorkora security hardening — round 2

Follow-ups from the pre-launch security review, after
[the launch blockers](launch-security-blockers.md).

## Database

Migration: `supabase/migrations/20261119132553_security_hardening_round_2.sql`

| Issue | Fix |
|---|---|
| A GoSpark webhook that failed once was answered as a duplicate on every Stripe retry, so the buyer never got credits. | `process_gospark_webhook_event` reprocesses events whose status is not `processed` or `ignored`. |
| Company owners could set `verification_status = 'verified'`. | `guard_company_verification` resets it on insert and rejects changes unless the caller is an administrator or the service role. |
| Clients could set a job's GoSpark price (`application_credit_cost`) to 0. | `guard_job_application_credit_cost` applies the default on insert and rejects changes from non-administrators. |
| `activate_contract_for_testing` / `fund_milestone_for_testing` let any client mark contracts active and milestones funded without money moving. | Revoked from `anon` and `authenticated`; the contract screen no longer offers them. Clients fund milestones through Stripe. |
| Analytics flood guard keyed on a caller-chosen session id. | Global cap of 600 events per minute (excess is silently dropped). |
| `ensure_gospark_account` was only revoked from `PUBLIC`. | Also revoked from `anon` and `authenticated`. |

Related migrations from the test-suite repair:
`20261119131035_restore_admin_action_security_events.sql`,
`20261119131059_revoke_api_role_table_ddl_privileges.sql` (TRUNCATE/TRIGGER/REFERENCES
removed from API roles), `20261119131103_fix_offer_acceptance_contract_creation.sql`.

## Edge Functions

- `stripe-refund-milestone`: administrators must have an AAL2 (authenticator app) session.
- `public-page-actions`: throttle fingerprint uses the network only (the user agent is
  caller-controlled); per-network limit lowered to 5/hour and a global cap of 30 enquiries
  per 10 minutes bounds acknowledgement emails.
- Notification workers ignore environment secrets shorter than 32 characters.

## Browser and CI

- CSP: scripts limited to `cdn.jsdelivr.net/npm/@supabase/`, network access limited to the
  GoWorkora Supabase project, Google Fonts allowed so the brand fonts load.
- Frame-busting guard in `index.html`, because GitHub Pages cannot send `frame-ancestors`.
- Database status values are escaped before being used in class attributes.
- `deploy-pages.yml` grants `pages: write` / `id-token: write` only to the deploy job.
- Dependencies: `next` 16.4.6, React 19.3.1, `vite` 8.3.8, `@cloudflare/vite-plugin` 1.70.0,
  `wrangler` 4.165.0. No critical advisories remain.

## Known follow-ups

- The CSP still allows `'unsafe-inline'` scripts because the app bootstrap is inline and
  rewritten by the build's cache-busting step. Move it to a file, then drop `'unsafe-inline'`.
- Remaining `npm audit` items need major upgrades of build-only tools (`vinext`, `drizzle-kit`).
- Contact form CAPTCHA (Cloudflare Turnstile or hCaptcha) needs a provider account.
- Leaked-password protection (HaveIBeenPwned) requires the Supabase Pro plan. GoWorkora
  signs users in with email codes only, so it is not needed today; instead set a
  12-character minimum and letters/digits/symbols requirement under
  Authentication → Email in case passwords are ever set through the API.

## Tests

`supabase/tests/security_hardening_round_2.sql` covers the database changes.
Run it only against a disposable local Supabase database.
