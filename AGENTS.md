# AGENTS.md: rules for anyone (human or AI) changing GoWorkora

GoWorkora is a live freelance marketplace. It holds real accounts and will hold real money. These rules are
permanent. Read them before changing anything, and follow them even when a task seems to pull the other way.
If a request conflicts with a rule here, stop and ask the owner; do not work around it.

Details, evidence and known gaps: `docs/development-safeguards.md`. Rollback: `docs/rollback-procedure.md`.

## The five hard rules

1. **Do not replace working systems.** Extend them. Do not introduce a second authentication provider, database,
   router, state library or design system. There is exactly one of each (see "One of each" below).
2. **Never reset, truncate, drop or overwrite production data.** No `supabase db reset`, no `truncate`, no
   `delete` without a `where`, no restoring a dump over production, no editing rows by hand to "fix" things.
3. **Never deploy to production without (a) every quality gate passing and (b) the owner's explicit approval
   in this conversation.** Approval for one deploy does not carry over to the next. A push to `main` deploys.
4. **Database changes are additive and backward compatible.** Never edit a migration that has been applied.
5. **Never claim something is protected, tested or fixed unless the check exists and you actually ran it.**
   Say what you ran and what it printed. If you could not run it, say so plainly.

## Protected systems

Changing any of these needs a written reason in the PR, a second look, and the checks below passing. If the
list under "Checks" is empty for an area, that area has **no** automated protection; say so, do not imply it.

| Area | What must stay true | Where it lives | Automated checks |
| --- | --- | --- | --- |
| Supabase authentication | Supabase Auth is the only identity system | `public/goworkora/features/auth/`, `main.js`, `vendor/supabase-js-*` | `tests/auth-regression-protocol.test.mjs`, `scripts/auth-e2e.mjs` |
| Passwordless email OTP | One entry for sign-up and login, 6-digit code, neutral answers, no account enumeration | `features/auth/flow.js`, `otp-security.js` | same, plus `tests/auth-flow.test.mjs`, `tests/otp-security.test.mjs` |
| Email verification | Only verified emails become active accounts | `signup-verification-regression`, DB triggers | `tests/signup-verification-regression.test.mjs`, `supabase/tests/authorization_hardening.sql` |
| Session handling | Sessions persist, refresh and end on logout; refresh tokens are revoked | Supabase client config in `main.js` | `tests/auth-regression-protocol.test.mjs`, `scripts/auth-e2e.mjs` |
| Role assignment | Role is chosen after verification via `choose_account_role`; never self-promoted; never `admin` from the browser | `choose_account_role` RPC (migration `20261121203809_profile_review_signup_flow.sql`), `profiles` guard triggers | `tests/auth-regression-access.test.mjs`, `supabase/tests/authorization_hardening.sql`, `scripts/auth-e2e.mjs` |
| Administrator provisioning | Admins are created only by `scripts/provision-admin.mjs` (server side, service role) | `scripts/provision-admin.mjs`, `provision_admin_membership` | `tests/admin-provisioning.test.mjs`, `supabase/tests/admin_roles_access.sql` |
| MFA | Admins need TOTP at `aal2`; risky actions need a TOTP check in the last 10 minutes | `features/admin-security/`, `is_admin()`, `has_recent_admin_verification()` | `supabase/tests/admin_mfa_security.sql`, `tests/auth-regression-access.test.mjs` |
| RLS policies | Row-level security on every public table; policies are the real security boundary | `supabase/migrations/` | `supabase/tests/*.sql` via `npm run test:db`, `scripts/check-migrations.mjs` |
| Database relationships | Foreign keys, constraints and triggers keep data consistent | `supabase/migrations/` | `scripts/check-migrations.mjs`, fresh-database apply in CI |
| Existing API contracts | RPC names and arguments, Edge Function request and response shapes, route table and who may open each page | `supabase/functions/`, `routing/site-routes.js` | `tests/auth-regression-access.test.mjs` (route access snapshot), `scripts/check-routes.mjs` |
| Financial records | Payment and ledger rows are written only by the server, never edited or deleted | `payment_transactions`, `ledger_entries`, `supabase/functions/stripe-*` | `supabase/tests/financial_and_private_data_protection.sql`, `launch_security_blockers.sql` |
| Audit logs | Append-only, unreadable to members | `admin_actions`, `audit_logs`, `admin_security_events` | `supabase/tests/financial_and_private_data_protection.sql`, `admin_mfa_security.sql` |
| Secrets | Nothing secret in this PUBLIC repository, now or in history | whole repo | `scripts/check-secrets.mjs --history` |

## One of each (do not add a second)

- **Identity:** Supabase Auth. Not Auth0, Clerk, Firebase, NextAuth, custom JWTs, or a password store of our own.
- **Database:** Supabase Postgres. Not another database for app data.
- **Router:** `public/goworkora/routing/site-routes.js` with the router in `main.js`. Not a second router or framework.
- **Design system:** the Nocturne tokens in `public/goworkora/styles/nocturne.css` and `platform-theme.css`.
  Not a second UI kit. New styles use the existing tokens.
- **Payments:** Stripe, server side only (`supabase/functions/stripe-*`). The browser never moves money.
- `public/goworkora/` is the source of truth for the site. `github-pages-dist/` is a generated copy:
  run `npm run static:sync` and commit both. `app/` and `src/` (a Next.js scaffold) do not ship; do not build on them.

## Separate the layers

Keep these apart wherever practical, and put new code in the right one:

| Layer | Lives in | Rule |
| --- | --- | --- |
| Authentication (who are you) | `features/auth/`, Supabase Auth | No business logic here |
| Authorization (what may you do) | RLS policies, SQL guards, `site-routes.js` roles | **Enforced in the database.** A hidden button is not security. The browser is never trusted |
| Business logic | SQL RPC functions, `supabase/functions/` | One implementation, server side |
| Data access | `*/workflow.js`, `*/actions.js` modules calling `supabase.from()` / `.rpc()` | No HTML here |
| Presentation | `*/experience.js`, `pages/*`, `styles/` | No security decisions here |

Authorization changes (a new RLS policy, `SECURITY DEFINER` function, grant, role or route role) are security
changes: add or update a test in `supabase/tests/` and a row in the table above.

## Database and migrations

- New file in `supabase/migrations/`, version later than the latest, `YYYYMMDDHHMMSS_snake_case.sql`.
- **Never edit or rename an applied migration.** `supabase/migration-baseline.json` fingerprints them and the gate fails.
  Fix forward with a new migration. After a migration ships, record it with `node scripts/check-migrations.mjs --update-baseline`.
- Additive first: add columns nullable or with a default, add tables, add functions. To remove something, use
  expand, migrate, contract over separate releases. A migration that drops, truncates, deletes without `where`, disables
  RLS, changes a column type or renames needs a comment `-- destructive-ok: <reason>` and the owner's approval.
- Every new `public` table enables RLS in the same migration and gets policies. New `SECURITY DEFINER` functions set
  `search_path`. No new grant to `anon` without `-- anon-ok: <reason>`.
- Compare workora guard flags as `coalesce(current_setting('workora.<flag>', true), '') <> 'on'` (see `docs/launch-security-blockers.md`).
- Before any production migration: fresh backup, `--dry-run`, then apply. Production project ref: `zjkoravrmiieclneepiy`.

## Deployment

- Production is AWS S3 + CloudFront. A push to GitHub `main` runs `.github/workflows/deploy-aws.yml`, which first runs
  all quality gates and deploys only if they pass.
- Develop and review on the local preview first (`http://127.0.0.1:4190`, see `~/.goworkora-local` helpers), then release.
- Release only your own change, from a clean worktree off `main`. Do not push unrelated local work.
- Supabase migrations and Edge Function deploys are separate, explicitly approved production changes.
- New features that cost money or touch real users ship behind a `feature_flags` row that is OFF in production.

## Running the checks

```
npm run gates              secrets, migrations, routes, dependency audit, static copy, lint, types, build, all tests
npm run test:auth          authentication, access-control and gate self-tests (no database needed)
npm run test:db            database tests; needs DATABASE_URL (or DB_CONTAINER and DB_NAME) of a LOCAL database with all migrations
npm run test:auth:e2e      real signup, email code, login, refresh, logout and isolation against a LOCAL Supabase stack
```

`test:db` and `test:auth:e2e` refuse to run against a hosted Supabase project. Never point them at production.
CI runs everything (`.github/workflows/quality-gates.yml`), including a fresh local Supabase built from the migrations.

## Reporting honestly

When you finish, state what you ran, the command, and its result. If a check was not run, or failed, or is a known
failure in `supabase/tests/baseline.json`, say so. Do not describe an area as protected if its row above has no
check that passed. Do not edit a test to make it pass unless the test is wrong, and say why in the PR. New
failures never go into `baseline.json` unless they are an understood, documented defect.

## Remaining limitations

Listed in `docs/development-safeguards.md#remaining-limitations`. Read them: some protections are partial.
