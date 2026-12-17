# GoWorkora development safeguards

Status: written 2026-12-17 on branch `safeguards/protected-architecture`. Read this with `AGENTS.md` (the rules) and
`docs/rollback-procedure.md`.

## What "protected" means here

An area is protected only if all four are true: an automated check exists, it is registered in
`tests/auth-protection-manifest.json`, it is wired into CI, and it has been run. All four hold for the areas in the
table below as of 2026-12-17: every gate ran locally, and the full workflow ran on GitHub for this branch and passed
(run 50094999045, all five jobs). **What has not yet run is the deploy workflow's `needs: gates` on `main`**, because
that workflow only runs on a push to `main`. See "Verification record" and "Remaining limitations".

Nothing here replaces a working system. No second authentication provider, database, router or design system was
added. The existing Supabase Auth flow, migrations, RLS policies and tests are untouched, apart from one stale
assertion message corrected in `supabase/tests/admin_mfa_security.sql` (see "Changes to existing files").

## Protected areas and their checks

The same register lives in `tests/auth-protection-manifest.json`, and `tests/auth-protection-manifest.test.mjs`
fails if a listed file is missing or a check is not wired into CI.

| Area | Checks that guard it |
| --- | --- |
| Supabase authentication | `tests/auth-regression-protocol.test.mjs`, `scripts/auth-e2e.mjs` |
| Passwordless email OTP | same, plus `tests/auth-flow.test.mjs`, `tests/otp-security.test.mjs`, `supabase/tests/password_sign_in_safety.sql`, `invite_only_signups.sql` |
| Email verification | `tests/signup-verification-regression.test.mjs`, `supabase/tests/authorization_hardening.sql`, e2e |
| Session handling (refresh, logout, revocation) | `tests/auth-regression-protocol.test.mjs`, e2e |
| Role assignment | `tests/auth-regression-access.test.mjs`, `authorization_hardening.sql`, `financial_and_private_data_protection.sql`, e2e |
| Administrator provisioning | `tests/admin-provisioning.test.mjs`, `supabase/tests/admin_roles_access.sql` |
| MFA | `supabase/tests/admin_mfa_security.sql` (17 of 17 pass), `tests/auth-regression-access.test.mjs` |
| RLS policies | all of `supabase/tests/*.sql`; every public table has RLS (asserted); e2e direct requests |
| Database relationships and migrations | `scripts/check-migrations.mjs`, fresh-database apply (CI), `tests/quality-gates.test.mjs` |
| Existing API contracts | route access snapshot, public-function allowlist, `scripts/check-routes.mjs`, `tests/site-audit.test.mjs` |
| Financial records | `financial_and_private_data_protection.sql`, `launch_security_blockers.sql` |
| Audit logs | `financial_and_private_data_protection.sql`, `admin_mfa_security.sql` |
| Suspended accounts, role isolation, cross-account data, direct database requests | `authorization_hardening.sql`, `financial_and_private_data_protection.sql`, `tests/auth-regression-access.test.mjs`, e2e |
| Secrets | `scripts/check-secrets.mjs --history` |

### The requested regression list, one by one

| Requirement | Where it is tested | Level |
| --- | --- | --- |
| Client signup | protocol test; e2e (real signup through Auth and the inbox) | client protocol + real stack |
| Freelancer signup | protocol test; e2e | same |
| Email verification | protocol test (code, wrong code, short code); e2e (code read from the real inbox) | same |
| Login | protocol test; e2e (existing member, fresh code) | same |
| Logout | protocol test; e2e (token revoked, old tokens rejected) | same |
| Session refresh | protocol test (rotation, revoked token); e2e | same |
| Administrator access | access test (router guard, admin-only routes); `authorization_hardening.sql`; e2e (client and signed-out cannot call admin RPCs) | client + database + real stack |
| MFA | `admin_mfa_security.sql` (TOTP required, 10-minute step-up, stale refused); access test (`adminMfaSnapshot`) | database + client |
| Suspended accounts | access test (the shipped gate function); `authorization_hardening.sql`; e2e (the same edit works active, fails suspended) | all three |
| Role isolation | route access snapshot; `authorization_hardening.sql`; the new database file; e2e | all three |
| Cross-account data access | new database file (real contract, milestone, payment, notification rows); e2e | database + real stack |
| Direct unauthorized database requests | new database file (signed-out and signed-in callers, real privileges); e2e (REST as anon and as a member) | database + real stack |

## Quality gates

| Gate | Command | Runs in CI | What it catches |
| --- | --- | --- | --- |
| Static copy in sync | `npm run static:check` | verify job | `github-pages-dist` drifting from `public/goworkora` |
| Lint | `npm run lint` | verify | code problems |
| Type checking | `npm run typecheck` | verify | type errors |
| Production build | `npm run build` | verify | a build that no longer compiles |
| Automated tests | `npm run test:run` | verify | all 800+ unit and regression tests |
| Dependency security | `npm run audit:deps` | security | high or critical vulnerabilities in production dependencies (blocks). All dependencies are also reported without blocking |
| Secret detection | `node scripts/check-secrets.mjs --history` | security | credentials in the working tree or any commit, 15 detectors |
| Migration validation | `npm run check:migrations` | structure | edited or deleted applied migrations, back-dated versions, destructive statements, tables without RLS, new anon grants, `SECURITY DEFINER` without `search_path` |
| Broken route detection | `npm run check:routes` | structure | links to pages that do not exist, bad route table, broken redirects, sitemap URLs |
| Authentication regression | `npm run test:auth` | auth-regression | the auth, access-control and gate self-tests |
| Fresh database + database tests | `scripts/run-db-tests.mjs` after `supabase start` | database | every migration applied to an empty database, 47 test files, no new failures |
| Real authentication end to end | `scripts/auth-e2e.mjs` | database | signup through logout and isolation on a real local stack |

The deploy workflow (`deploy-aws.yml`) now calls the same gates and its deploy job has `needs: gates`. A deploy cannot
start unless every gate passed. That has a cost: if a gate fails for an infrastructure reason (for example the
database job cannot start Docker), deploys are blocked until it is fixed. Fix the gate; do not bypass it. In a real
emergency use the rollback procedure, which does not need CI.

## Verification record

Run on 2026-12-17 in a clean worktree off `main` (commit `98ceca2`), Node 24.20 locally unless stated.

| Check | Result |
| --- | --- |
| `node scripts/check-secrets.mjs --history` | no secrets in 1,099 files and 318 commits |
| `node scripts/check-migrations.mjs` | 126 migrations, all in the applied baseline, none new |
| `node scripts/check-routes.mjs` | 136 routes, 144 source files, no broken routes (2 decorative sample paths allow-listed with reasons) |
| `npm run audit:deps` | 0 vulnerabilities in production dependencies. Dev-only: 8 (1 critical, 4 high, 2 moderate, 1 low), see limitations |
| `tests/auth-regression-protocol.test.mjs` | 12 of 12 pass |
| `tests/auth-regression-access.test.mjs` | 13 of 13 pass |
| `tests/quality-gates.test.mjs` | 13 of 13 pass (each gate catches planted violations) |
| 126 migrations applied to a brand-new Supabase Postgres | all 126 applied (one transaction per file, as the Supabase CLI does) |
| `scripts/run-db-tests.mjs` on that fresh database | 47 files, 869 assertions pass, 5 known failures, 0 new problems |
| `scripts/auth-e2e.mjs` on the local stack | 32 of 32 checks pass, throwaway accounts removed |
| **GitHub Actions, branch `safeguards/protected-architecture`** | 5 of 5 jobs passed on GitHub's runners (run 50094999045): build/lint/types/tests, dependencies and secrets (history scan), migrations and routes, authentication regression, and the database job (a fresh Supabase built from all 126 migrations, 47 database test files with no new failures, and 32 of 32 real end-to-end checks). The first run failed on the end-to-end step; the cause is under "Changes to existing files" |
| Full test suite on Node 22.13 (the CI version) | 832 tests: 831 pass, 0 fail, 1 skipped (the same one skipped before). 46 more tests than before this work |
| `npm run test:auth` on Node 22.13 | 111 of 111 pass |
| Lint, type check, production build | lint 0 errors (15 existing warnings), type check clean, build succeeds |
| Database suite, final files, fresh database | 47 files, 870 assertions pass, 5 known failures, 0 new problems |
| Mutation checks on the code | 6 deliberate security regressions (suspended gate removed, session persistence off, admin route guard removed, an admin page re-routed, a function made public, MFA weakened) were each caught by a named test |

Mutation checks (to prove the tests can fail): granting members `update` on `payment_transactions`, adding a
read-everything policy on `notifications`, and granting `anon` insert on `audit_logs` each made the database gate fail
with the right test named. Planting secrets, edited migrations and a broken link made the other gates fail.

## Known failures (tracked in `supabase/tests/baseline.json`)

The database gate is a ratchet: anything new fails the build, and the failures below are recorded so they cannot grow
unnoticed. Remove an entry when its cause is fixed (the runner tells you when one starts passing).

| File | Kind | What it means |
| --- | --- | --- |
| `admin_view_as` | **defect** | "View as user" is not read-only on newer tables: the guard trigger is missing. Fix with a migration calling `attach_admin_view_session_guards()` (audit P0-6) |
| `anon_function_execute` | **defect** | `can_view_freelancer_certifications` and `guard_timesheet_edits` can be executed by signed-out callers outside the allowlist (audit P0-6) |
| `financial_and_private_data_protection` | **defect** | Payers and payees can read the platform's Stripe cost columns (`stripe_fee_minor`, `stripe_net_minor`, `provider_data`, `failure_message`) (audit P0-6) |
| `admin_financials` | test-rot | Fixture inserts a non-USD job, which a later constraint rejects. None of 37 assertions run, so admin financial reporting has no working database test |
| `stripe_processing_fees` | test-rot | Same cause. None of 34 assertions run, so Stripe fee recording has no working database test |
| `profile_review_approval` | test-rot | Fixture has a null `client_user_id`. 22 of 44 assertions run |
| `ai_contract_plan` | test-rot | Fixture funds a milestone before the freelancer agrees the definition of done. 8 of 9 run |
| `admin_polish` | test-rot | A notification wording assertion. Not access control |
| `admin_round5_fixes` | test-rot | A notification wording assertion. Not access control |

The three **defects** are real security gaps found by these tests and by the 2026-12-17 audit. They are recorded, not
fixed, because fixing them changes production behaviour and needs its own reviewed migration and approval.

## Changes to existing files

- `supabase/tests/admin_mfa_security.sql`: one expected message updated ("...is required for user.suspended" became
  "...is required"). A later migration rewrote `admin_set_user_status` and dropped the suffix; the protection is
  unchanged (stale MFA is still refused with SQLSTATE 42501). The suite is now 17 of 17.
- `supabase/config.toml` (local stack only) now enables the existing six-digit-code email template for both sign-up and
  sign-in messages. Before, a fresh local stack sent the default link-only email, so no code could be read. The first CI
  run of the end-to-end test found this. Hosted Supabase email templates are separate and were not changed.
- `.github/workflows/quality.yml` now calls the shared gates; `.github/workflows/deploy-aws.yml` gains a `gates` job and
  `needs: gates`. `package.json` gains scripts only. `scripts/check-routes.allow.json` holds the two allow-listed route paths, each with
  a written reason. The secret scanner reads an optional `.secret-scan-allow.json` (none exists: nothing needed one).

## Remaining limitations

Read these before relying on any of the above.

1. **The deploy gate has not been exercised on `main`.** The five gates ran and passed on GitHub for this branch. The
   `needs: gates` link in `deploy-aws.yml` only runs on a push to `main`, so it has not run yet. The first push to `main`
   after merging will be its first real use. If a gate fails for an infrastructure reason (a Docker image pull, a
   network error) the deploy is blocked until it is fixed or re-run. Re-run the workflow; do not bypass the gates. The
   database job takes about 3 to 5 minutes.
2. **No branch protection.** Required status checks, required reviews and the "Code Owners" setting are GitHub
   repository settings and are **not** configured by these files. Until you turn them on, anyone with push access can
   push to `main`. A failing gate then stops the deploy but not the push. `CODEOWNERS` is advisory until enabled.
3. **Hosted Supabase Auth is not tested.** Rate limits, code expiry, custom email (SMTP and the email templates), bot
   protection and leaked-password protection are hosted-project settings. The end-to-end test runs against a local
   stack using the repository's `config.toml`, which does not prove the hosted settings. In particular, whether the
   production "Confirm signup" email carries the six-digit code is not tested by anything here.
4. **Administrator two-step is tested by simulation.** The database tests set the same JWT claims a real TOTP session
   carries (`aal2`, a `totp` authentication method with a timestamp). No test drives a real authenticator through
   Supabase's MFA enrolment and challenge.
5. **No browser-level test.** Nothing clicks through the login screens in a real browser in CI. Client-side behaviour is
   tested at the code and protocol level and by the real-stack REST test.
6. **Not exhaustive.** The database tests sample the most sensitive tables and flows; they do not prove all 326 policies.
   The one universal check is that every public table has RLS enabled.
7. **Four database test files cannot run** (fixture rot, above). Admin financial reporting, Stripe fee recording, profile
   review and AI contract planning therefore have weaker database-level protection than the headline numbers suggest.
8. **Three known security defects are open** (above), recorded but not fixed.
9. **Production and the repository can drift.** The gates test what the migrations build. There is no automated diff of
   the production schema, grants or policies against them. A reviewer's local database showed broader grants than
   production did on 2026-12-17.
10. **Edge Function authorization has one structural test** (the list of public functions is pinned) but no test that
    each function rejects an unauthenticated or wrong-role caller.
11. **Pattern-based secret detection** finds known formats. It can miss an unusual or low-entropy secret. History scanning
    covers this clone's commits.
12. **Migration lint is a static check.** It reads statements with regular expressions, not a SQL parser, and it checks
    "RLS enabled" per file, so a table whose RLS is enabled in a later migration is flagged. Updating the applied
    baseline after a release is a manual, reviewed step.
13. **Dependency audit blocks only on production dependencies.** Eight dev-only vulnerabilities remain (Cloudflare
    `wrangler` and `miniflare` from the unused Next.js scaffold, a Windows-only `cross-spawn` issue). They do not ship to
    the site. GitHub Actions are pinned to tags, not commit hashes.
14. **Rollback has not been rehearsed.** See `docs/rollback-procedure.md`, section 8.
15. **Email delivery is not tested.** Sign-in codes are read from a local inbox; production email is not configured.

## How to change a protected area safely

1. Read the row in `AGENTS.md`. Make the smallest change that works; extend, do not replace.
2. Write or update the test first if it is an authorization change (RLS, grant, role, route role, function check).
3. Run `npm run gates`, `npm run test:auth`, and `npm run test:db` against a fresh local database.
4. If the route access snapshot changes, that is a security change: review it, then
   `UPDATE_ROUTE_SNAPSHOT=1 npm run test:auth`.
5. State what you ran and what it printed. Do not deploy without approval.

## Turning on the remaining protections (needs the owner, in GitHub)

Settings, Branches, add a rule for `main`: require a pull request, require the status checks "gates / Build, lint, types,
tests", "gates / Dependencies and secrets", "gates / Migrations and routes", "gates / Authentication regression" and
"gates / Database tests and real authentication end to end", require review from Code Owners, and disallow force
pushes. Settings, Environments: add a `production` environment with required reviewers if you want a second approval
before every deploy.
