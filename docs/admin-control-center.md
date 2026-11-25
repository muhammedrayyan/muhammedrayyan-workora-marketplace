# GoWorkora administrator control center

Reviewed: 26 November 2026

This document describes the additive administrator control-center extension in
`20260823180000_admin_control_center.sql`. It reuses the existing GoWorkora
Auth, profile, marketplace, communication, finance, trust, support, storage,
and audit models. It does not create a parallel account or business system.

## Architecture

- The static web client is served from `public/goworkora`; the generated
  GitHub Pages mirror is `github-pages-dist`.
- Canonical administrator paths are mapped by `routing/site-routes.js` to the
  existing protected hash runtime.
- Supabase Auth provides passwordless email OTP and TOTP-backed AAL2.
- `profiles`, `admin_memberships`, and `admin_role_permissions` are the trusted
  identity and authorization source. Browser metadata, URL parameters, hidden
  buttons, and email comparisons do not grant authority.
- RLS remains the final table boundary. Security-definer RPCs validate the
  current active user, AAL2, permission, recent MFA where required, legal state
  transition, ownership/relationship, and audit reason.
- Existing business tables remain authoritative. Administrator views use
  bounded, paginated RPCs instead of downloading sensitive datasets for
  browser-side filtering.

## Administrator assurance

Every administrator page requires an authenticated, email-verified, active
administrator profile, active RBAC membership, TOTP enrollment, and AAL2. A
fixed ten-minute recent-TOTP window additionally protects finance, credits,
settings, feature flags, audit, security, and administrator-team operations.

Delegated administrators never inherit broad legacy administrator policies.
The compatibility `is_admin()` helper resolves true only for an AAL2 super
administrator with `legacy.full_access`.

## Roles

| Role | Intended scope |
| --- | --- |
| `super_admin` | All reviewed permissions and administrator-team control |
| `operations_admin` | Users, companies, marketplace lifecycle, system overview |
| `trust_safety_admin` | Restrictions, moderation, message reports, disputes, audit |
| `finance_admin` | Masked finance, invoices, credits, approvals, reconciliation context |
| `support_admin` | Support queue, safe account context, case-bound communication access |
| `content_admin` | Taxonomy and non-secret public/platform content configuration |
| `auditor` | Read-only permission-scoped operational, finance, trust, security, and audit views |

Super administrators receive all current permissions. Every delegated mapping
is explicit, so a future permission is denied until it is deliberately added
to a role.

## Canonical destinations

The control center exposes these protected routes:

- Command: `/app/admin`, `/app/admin/overview`, `/app/admin/search`.
- People: `/app/admin/users`, `/app/admin/users/:userId`,
  `/app/admin/clients`, `/app/admin/freelancers`, `/app/admin/companies`.
- Marketplace: `/app/admin/jobs`, `/app/admin/proposals`,
  `/app/admin/invitations`, `/app/admin/contracts`,
  `/app/admin/milestones`, `/app/admin/deliverables`,
  `/app/admin/work-diaries`.
- Trust and support: `/app/admin/messages`, `/app/admin/disputes`,
  `/app/admin/disputes/:disputeId`, `/app/admin/reports`,
  `/app/admin/support`.
- Finance: `/app/admin/payments`, `/app/admin/transactions`,
  `/app/admin/invoices`, `/app/admin/credits`.
- Platform: `/app/admin/content`, `/app/admin/settings`,
  `/app/admin/feature-flags`, `/app/admin/audit`, `/app/admin/security`,
  `/app/admin/system`, `/app/admin/admin-team`.

Navigation is generated from the administrator's permission list. Typing a
route directly does not bypass the database permission check.

## Implemented operational controls

- Permission-scoped overview with genuine-user and marketplace counts, trust
  and support queues, deadline urgency, failed delivery indicators, and
  currency-separated finance totals. Positively marked demo jobs/users are
  excluded from genuine performance totals.
- Global search across permitted users, companies, jobs, proposals,
  invitations, contracts, milestones, work diaries, message reports, support,
  disputes, transactions, invoices, credits, and recent-MFA audit records.
  Search previews do not expose invitation messages or work-diary notes.
- Paginated user and role directories, safe user summary, restriction history,
  credit balances, and permission-scoped links to filtered account activity.
- Scoped, expiring account restrictions with optional session revocation,
  retained history, trusted enforcement helpers, and compensating release.
- Marketplace moderation actions constrained to explicit status transitions.
- Case assignment and state-machine-driven dispute handling with append-only
  events; evidence metadata is visible without exposing storage paths.
- Support queue priority and service-deadline targets (urgent 4h, high 24h,
  normal 72h, low 120h).
- Time-limited, case-bound communication access. Private messages cannot be
  opened through a general message browser.
- Typed credit accounts, idempotent adjustment requests, append-only ledger,
  two-person approval above the configured threshold, non-negative balance
  checks, and compensating reversals. GoSparks application units use the same
  controlled workflow.
- Masked finance listings, deterministic invoice references, currency-aware
  values, feature flags, non-secret platform settings, sanitized system health,
  append-only audits, and final-super-admin protection.

## Operations console (closed beta, November 2026)

Migration `20261126100000_admin_operations_console.sql` and
`features/admin-control/operations.js` add the day-to-day tools a small
operations team needs. Nothing new bypasses the existing model: every read is
a permission-checked `admin_*` RPC, every write needs a recent authenticator
code and a reason, and every write lands in `admin_actions`/`audit_logs`.

### Today (Overview)

`admin_triage_summary()` (needs `overview.read`) returns one queue per area the
caller's role can open, each with a count, how many are overdue, when the
oldest item started waiting and the five oldest items. Overdue cards sort
first and every item links to its record.

| Queue | Shown with | Counts as overdue |
| --- | --- | --- |
| Profiles awaiting review | `users.review` | more than 2 working days since submission |
| Support requests (also "not picked up yet", "unassigned") | `support.read` | response deadline passed |
| Open disputes (also "unassigned") | `trust.read` | open 5+ days |
| Safety reports | `trust.read` | still `submitted` after a day |
| Reported messages | `communications.report_manage` | still `open` after a day |
| New talent requests | `founding.read` | not contacted after a working day |
| Stuck contracts | `marketplace.read` | unfunded 3+ days, submitted work waiting 5+ days, or on dispute hold |
| Payment problems (also failed provider events) | `finance.read` | failed in the last 30 days (pending 1+ day also listed) |
| Credits awaiting approval | `credits.approve` | waiting over a day |

A "Find a user" box searches name, email, organisation and company name
(`admin_user_directory` now also matches companies).

### User 360 (`/app/admin/users/:userId`)

`admin_user_360(user_id)` (needs `users.read`) returns the account, review
status, company, counts, recent contracts (with the other party), jobs or
proposals, GoSparks balance, credit balances, restrictions, review history and
internal notes. Payments need `finance.read`, support requests `support.read`,
disputes and reports `trust.read`. The audit trail needs `audit.read` and a
recent authenticator code; without the code the page offers "Confirm code and
show history".

Quick actions, each shown only when the role allows it:

| Action | Permission | RPC |
| --- | --- | --- |
| Review profile now / Open profile review | `users.review` | existing approvals flow |
| View as this user | `users.view_as` | existing read-only view |
| Suspend / reinstate | `users.restrict` | `admin_set_account_access` |
| Send a notice (in-app + email) | `users.notify` (new) | `admin_notify_user` |
| Add GoSparks | `credits.issue` | existing `admin_issue_credit` (application credit) |
| Add an internal note | `users.notes` (new) | `admin_add_note` |
| Scoped restriction / release | `users.restrict` | existing RPCs, reason now inside each form |

`admin_set_account_access` refuses self-changes, administrator accounts
(managed on the Admin team page), double suspensions and reinstating a
non-suspended account. To let delegated administrators use it,
`guard_profile_sensitive_fields` now also accepts an `account_status` change
made inside the trusted `workora.allow_admin_moderation` transaction flag (the
flag `guard_profile_moderation_fields` already trusts). Members still cannot
change their own status.

### Internal notes

`admin_notes` is append-only (no edits or deletes; add a correcting note),
RLS-forced, with no browser grants. Notes attach to an account or a support
request. Reading needs `users.read` (accounts) or `support.read` (support);
writing needs `users.notes`. Super, operations, support and trust & safety
administrators hold the two new permissions by default.

### Support queue

Each support row now has "Read the request and internal notes", which loads
`admin_support_request_context` (the member's own words, requester, related
record, assignee and notes; attachment paths stay private) and lets the
operator add a note. It also links to the member's User 360. Fixed: support
row actions (assign, status) previously used the member's user id instead of
the request id.

### Approvals

The pending queue shows waiting time, an On time / Due today / Overdue badge
(target: 2 working days, Monday–Friday UTC, matching
`admin_working_days_between`) and a summary from `admin_review_queue_stats`.
After each decision the profile that has waited longest opens next.

### Activity (Audit history)

`/app/admin/audit` is now a readable timeline from `admin_activity_feed`
(needs `audit.read` and a recent code): "Ana suspended the account of Sam",
the reason, the area, a before → after diff and the correlation reference,
grouped by day, filterable by text, area and account (`?user=`). The raw
`audit_logs` listing is still available at `/app/admin/audit?view=raw`.

### Filters

Resource lists (jobs, proposals, invitations, contracts, milestones, reports,
disputes, support, payments, companies, users) use a status dropdown with the
real database values instead of a free-text status box.

## Round 2 (QA pain points, 26 November 2026)

Migration `20261126140000_admin_operations_round2.sql` with
`features/admin-control/{reason-dialog,review-detail,companies,delivery}.js`.

### Step-up tiers

The authenticator code's age comes from the `amr` TOTP timestamp in the
session token (`admin_mfa_verified_at`). Two windows now apply:

| Tier | Window | Covers |
| --- | --- | --- |
| Standard | 30 minutes | Internal notes; profile review decisions; reading the activity history and a user's audit trail; saving company verification evidence; retrying failed notifications |
| Sensitive | 10 minutes (unchanged) | Everything else: suspend/reinstate, restrictions, credits and GoSparks, roles and admin team, view-as, finance and payment views, settings, feature flags, disputes, job/contract moderation, company verify/reject/archive, raw audit records |

`has_recent_admin_verification()` is unchanged (10 minutes).
`has_recent_admin_verification_for(tier)` and `admin_action_step_up_tier()`
add the standard tier, and `append_admin_action` checks each action type's
tier. An action type not on the standard list is sensitive by default. The
browser uses the same windows (`isRecentStandard` in the MFA snapshot,
`adminSectionStepUpTier`, and `onHighRisk(action, 'standard')`).

### Names instead of ids

`admin_reference_labels(user_ids, contract_ids, job_ids, milestone_ids)`
resolves the people and records on a page in one call. Names need
`users.read`; contract, job and milestone titles need one of
`marketplace.read`, `finance.read`, `trust.read` or `support.read`. Lists,
credits and dispute facts show the name (email as a second line and tooltip).
People link to their User 360; contracts, jobs and milestones link to their
list filtered to that record with the row highlighted.

### Action reasons

The shared "Required action reason" box is gone. Every audited button (row
actions, reports, flags, settings, credits, disputes, case-bound messages,
roles and admin team, companies, outbox retries) opens a small dialog that
names the action and the record and asks for the reason. The dialog has a
label, inline validation, Escape to cancel, and returns focus to the button.
User 360 forms keep their own inline reason fields.

### Profile review

- Large profile photo (opens full size), full portfolio (title,
  description, signed image, safe external link), work history and
  education with "Mar 2021 – Present" style dates, and a "Preview public
  profile" panel with the future `/find-talent/<slug>` address.
- New change reasons: Portfolio and Work history.
- Every decision stores a snapshot in `profile_review_snapshots`, built by
  `profile_review_snapshot()`. On resubmission, "What changed since the last
  review" lists added and removed items and before → after values. Decisions
  made before this release have no snapshot, and the panel says so.
- Reviewers can read portfolio images through the storage policy
  `workora_portfolio_assets_reviewer_select`, which needs `users.review`.

### Companies

`admin_companies_overview` has four views: all active, not verified,
possible duplicates, archived. Each company shows:
- the owner and members; invitations too, if a `company_invitations` table
  with `company_id` exists, with token or code columns stripped
- jobs, contracts and client profiles that use it
- likely duplicates: same owner, same letters-and-digits name, or the same
  slug stem
- structured evidence: website checked, registry number and country, notes

Evidence is stored in `company_admin_records`. Verify stays disabled until the
website check or a registry number is recorded.

"Archive this duplicate" (`admin_archive_company`) is only allowed when:
- the kept company is a duplicate candidate, and
- nothing uses the archived one: no jobs, contracts or client profiles.

Archiving only writes an administrator marker; the `companies` row is never
changed. `admin_restore_company` removes the marker.

### Email and push outbox (System health)

`admin_delivery_health` returns these counts for each channel: waiting,
failed, suppressed, delivered in the last 24 hours, oldest waiting and last
delivered. It flags **stalled** when an item has waited over 30 minutes and
nothing was delivered in the last 30 minutes. `admin_delivery_queue` lists the
queue with recipient, kind, title, attempts, age and the last error.
`admin_retry_deliveries` (new `system.manage`, held by super and operations)
puts failed items back to pending with attempts reset. Only failed items are
touched, the batch is capped at 200, and the retry is audited.

### My queue

The overview has an "Assigned to me" card (`admin_my_queue`) with the open
support requests and disputes assigned to the signed-in administrator.
Profile approvals have no assignment. They stay one shared queue, oldest
first, with the oldest wait shown on the card.

## Round 3 follow-ups (QA round 2, 26 November 2026)

- **Step-up in place.**
  - When an action needs a fresher authenticator code, a "Confirm it's you" dialog opens on the same page. It uses `supabase.auth.mfa.challengeAndVerify` and records `record_admin_mfa_verification`.
  - After a valid code, the action finishes there. The ticked reasons, notes and other form input stay on the page, and a confirmation is shown.
  - A wrong code is refused inside the dialog. Cancel leaves the page untouched. Codes are never stored.
  - A notice or error raised while main.js remounts after the new code is carried across the remount.
  - The security page is now only the fallback when no authenticator is set up yet.
- **Suspend / reinstate tell the member** in the app and by email, with the
  notification types `account_suspended` and `account_reinstated`.
  - The wording is neutral, and the internal reason is never sent.
  - An optional "Message to the member" is added only when it is filled in.
  - `admin_set_account_access(uuid, text, text, text)` is new. The original three-argument version still works and sends the neutral notice.
- **Today vs Platform numbers.**
  - The Today card is "Disputes awaiting a decision": opened, awaiting either party, or under review.
  - Platform numbers says "Disputes not yet closed (incl. resolved)".
  - "Payment problems" now also lists funding and release rows stuck in pending or processing for over an hour, with separate stuck and failed counts. It is read-only.
- **Outbox at phone width:** the panel no longer grows past the page. The banner, stats and filter chips wrap, and the queue table scrolls sideways in its own focusable region.
- **Copy:** the resubmission panel now says "Changes are shown after the first review decision."

Migration: `20261126160000_admin_round3_followups.sql`.

## Live Control Centre and complete processes (26 November 2026)

Migration `20261126200000_admin_live_operations.sql`. The full audit, with
PASS/FIX per section, is in `docs/admin-audit-2026-11-26.md`.

### Real time

- **Signals.** Triggers on 19 source tables write one row to
  `admin_live_events`: area, record id, time. No member data is stored. The
  tables are profiles, support, support replies, account requests, disputes,
  safety and message reports, talent requests, companies and company records,
  jobs, contracts, payments, credit requests, restrictions, admin team, admin
  actions, and the email and push queues (status changes only).
- **Who can read them.** Row-level security lets an administrator read a row
  only when they hold that area's read permission
  (`admin_live_area_permission`).
- **Delivery and clean-up.** The table is in the `supabase_realtime`
  publication. Rows older than an hour are purged, and a signal can never
  block the write it describes.
- **Browser.** The Control Centre subscribes once per administrator
  (`features/admin-control/live.js`) and debounces signals for 1.2 s. It then
  reloads the current view and the Today counts that drive the navigation
  badges, keeping the scroll position and open panels.
- **Nothing in progress is lost.** If the administrator is typing, has a
  dialog open, or is on a step-up-protected page, the page shows "New updates
  · Refresh now" instead of redrawing.
- **Fallback.** Without realtime, the page polls every 45 s while visible. It
  also catches up when the tab becomes visible again.
- **Indicator.** The command bar shows "Live · updated hh:mm",
  "Auto-refresh" or "New updates".

### Processes that need an administrator

| Process | Queue | Today | Admins told | Member told |
| --- | --- | --- | --- | --- |
| Profile submission / resubmission | Approvals | Yes (+ resubmissions) | `admin_profile_submitted` | On every decision |
| Account deactivation / deletion (`request_account_change`) | **Account requests** (new) | Yes | `admin_account_request` | Review, approve, complete, decline, plus an optional message |
| Support request | Support | Yes | `admin_support_request` | Status changes, and replies via `admin_reply_support_request` (in-app + email) |
| Safety report | Safety reports | Yes | `admin_safety_report` | Outcome (existing) |
| Reported message | Message reports | Yes | `admin_message_report` | Outcome (existing) |
| Dispute | Disputes | Yes | `admin_dispute_opened` | Every status change, to both parties (existing) |
| Talent request | Talent requests | Yes | Existing | By email, done by the team |
| New company / verification | Companies | Yes (+ duplicates) | `admin_company_created` | Verified or rejected |
| Job moderation | Jobs | — | — | Hidden or visible again |
| High-value credit | Credits | Yes | `admin_credit_approval` | Credit posted (existing) |
| Failed or stalled notifications | Outbox | Yes | — | Retry resends |
| Restrictions ending, suspended accounts | User 360 | Yes | — | Expired restrictions are released every 5 min by `run_scheduled_admin_housekeeping` (cron) |
| Administrators without an authenticator | Admin team | Yes | — | — |
| Stuck or failed payments | Payments (read-only) | Yes | — | Out of scope |

Admin notices are capped at 30 per kind per hour. They never block the
member's own write.

Completing a deletion request deactivates the account now and tells the
member. Erasing their personal data is still done by the trusted data tooling.

A deactivated member can no longer read in-app notifications, so they receive
the completion notice by email.

## Round 5 fixes (live-verification QA, 26 November 2026)

Migration `20261126210000_admin_round5_fixes.sql`.

- **F-1 Disputes routing.** `#admin/disputes` used to match the member
  disputes branch in `parseTrustAdminRoute`, so the member page opened instead
  of the Control Centre queue. Control Centre routes that share a name with a
  member page now resolve to `admin-*`. The admin queue opens from the nav, a
  direct URL or a reload, and "← Dispute queue" returns to it. No other
  section name collides; a test checks every section.
- **F-2 Enquiries** (`/app/admin/enquiries`, needs `support.read`).
  - Contact-form messages appear in an inbox with a Today card, a nav badge
    and live updates. Admins are notified of new ones
    (`admin_enquiry_received`).
  - Statuses: new, in progress, replied, closed, spam. Internal notes are
    supported.
  - Replies (`admin_reply_enquiry`): a member gets the reply in the app and
    by email. A visitor's reply is recorded and opens a prepared email in the
    administrator's mail app; there is no server-side mail path for
    non-members.
  - A safety enquiry can become a `user_reports` safety report
    (`admin_convert_enquiry_to_report`, needs `trust.manage`).
- **F-2 Safety reports** (`admin_safety_reports`).
  - Each case shows the reported account (with User 360 link, status and
    other open reports), the reported job (status and moderation) or a linked
    message, and the reporter.
  - Actions: triage, investigate, resolve, dismiss; warn the account (a
    member notice); restrict it in User 360; hide the job (the client is
    told). The reporter is told the outcome by the existing trigger.
  - Reports about profiles and jobs from member actions use the same queue.
- **F-3 Support attachments.** Admins with `support.read` can download them
  through a 10-minute signed link. This uses the storage policy
  `support_attachments_support_admin_select` and `admin_support_attachment`.
- **F-4 Deactivated accounts.**
  - `profiles.account_status` now also allows `deactivated`. The check
    constraint was extended; no column changed.
  - Completing an account request sets `deactivated`, not `suspended`.
  - Anything but `active` still means no access (`current_active_user`).
  - The app sends deactivated members to the restricted page with
    deactivation wording.
  - Users can be filtered by Deactivated. The Today suspensions card counts
    only suspended accounts.
  - User 360 offers "Reactivate account", and `admin_set_account_access`
    accepts deactivated as well as suspended.
- **F-5 Restrictions.**
  - A login lock or full-account restriction now keeps the member on the
    restricted page. The app reads `my_account_access()`, and the page
    explains the lock and when it ends.
  - Members are told when a restriction starts or ends
    (`notify_member_of_restriction`), in neutral words and never with the
    internal reason.
  - An optional message to the member can be added, through
    `admin_restrict_account` / `admin_release_account_restriction`.
- **F-6 Credits.**
  - Members are told when credits or GoSparks are added or reversed
    (`notify_member_of_credit`).
  - GoSparks credits of 500 or more now need a second approver. This is the
    platform setting `admin.gosparks_approval_threshold`; money credits keep
    `admin.credit_approval_threshold_minor`.
- **F-7 Clear confirm flows.** "Create reversal…" (Credits) and "Release this
  restriction…" (User 360) open a short explanation, then a confirm button,
  then the reason dialog.
- **F-9 Counts.**
  - Today "Companies to verify" and the Companies "Not verified" tab use the
    same definition: not archived, unverified or pending, not demo.
  - Approvals tabs say how many demo accounts each count includes.
  - The delivery card's headline counts failed items, plus waiting ones when
    the queue is stalled.
- **F-10 Company decisions.** Verify and reject accept an optional message to
  the company owner (`admin_set_company_verification`). It goes into the
  owner's notice; the internal reason stays in the audit history.

## Final polish (26 November 2026)

Migration `20261126250000_admin_polish.sql`.

- **N-1:** the Today headline counts work items only. Email delivery health is
  a separate chip in the summary, linking to System health.
- **N-2:** the administrator who requested a high-value credit sees "Waiting
  for another administrator" instead of Approve. The database already refused
  self-approval.
- **N-4 wording:**
  - Report outcomes name the subject: client (a job report about its
    client), job, profile, message or account.
  - "Restriction lifted" uses the notification type
    `account_restriction_lifted`. "released" was being read as a payment;
    old rows were renamed.
  - GoSparks counts are singular or plural correctly ("1 GoSpark",
    "10 GoSparks were taken back") in notices, Today and the admin pages.
- **N-8:** accounts closed through a deactivation or deletion request before
  the `deactivated` state existed are moved from `suspended` to
  `deactivated`. This only applies when no active full-account restriction
  exists and the suspension reason is the old automatic one. It is safe to
  re-run.
- **N-9:** hiding a reported job offers "Also resolve this report", ticked by
  default. The reporter is told action was taken; a new report is triaged
  first.

## Data and privacy boundaries

- Passwords, OTPs, MFA secrets, session tokens, service keys, raw payment
  instruments, private storage paths, and unrestricted message content are not
  returned by administrator RPCs.
- Deliverable lists expose metadata only. Authorized object retrieval remains
  subject to the existing signed-storage flow and storage policy.
- Payment/provider references are masked or reduced to approved operational
  context. Currency totals are never combined without conversion data.
- Every high-risk mutation requires a non-trivial reason and writes sanitized
  before/after/correlation data to immutable operational history.
- Direct browser mutation of memberships, restrictions, credit history,
  feature flags, health events, and audit/security history is revoked.

## Database deployment procedure

1. Confirm the target project and take a recoverable backup.
2. Review `npx supabase db push --linked --include-all --dry-run`.
3. Stop if the plan is destructive or includes an unreviewed migration.
4. Apply migrations through the approved release workflow.
5. Verify tables, RLS, grants, functions, and the latest migration identifier.
6. Run the source/database/authorization test suite.
7. Provision the administrator using `docs/admin-auth-provisioning.md`.
8. Complete email verification and TOTP enrollment.
9. Run hosted role and high-risk-action acceptance tests in separate sessions.

Do not paste a database password, service-role key, OTP, or TOTP seed into a
terminal transcript, browser, issue, pull request, or chat.

## Acceptance checklist

- Anonymous, client, freelancer, pending, suspended, and incomplete accounts
  cannot enter administrator routes or invoke administrator RPCs.
- Every delegated role sees only its mapped destinations and data.
- Admin without TOTP/AAL2 is denied; expired recent verification requires a
  fresh authenticator challenge.
- Cross-account and direct-resource requests fail at the database boundary.
- Restrictions, moderation, credit actions, settings, flags, disputes, and
  membership changes create immutable audit references.
- The final active super administrator cannot be deactivated or demoted.
- Login, signup, OTP, sessions, client pages, and freelancer pages continue to
  pass their existing regression tests.
- Static source/mirror checks, full tests, lint, typecheck, and build pass.

## Known release blockers and intentionally incomplete areas

The repository implementation is not equivalent to hosted acceptance. These
items must remain open until completed and proven:

- Apply the new migration to the intended hosted Supabase project after backup
  and migration review.
- Provision `rayyan.muhammed.a+admin@gmail.com` through the trusted tool,
  complete email verification, enroll TOTP, and verify AAL2/recent-MFA behavior.
- Run hosted cross-role, RLS, object-storage, finance, support-view, and audit
  E2E tests with isolated accounts.
- Configure a trusted scheduled invocation for expired restrictions; the
  migration provides `expire_account_restrictions()` but does not invent a
  scheduler outside the existing deployment platform.
- Full bulk-operation/CSV-export workflows, generalized payment hold/refund
  execution, versioned work-diary corrections, deep analytics, and a complete
  blog/help/legal CMS are not represented as complete production workflows.
  Existing safe listings and settings must not be described as those features.
- Validate production email delivery, redirect allowlists, and admin security
  event monitoring after deployment.

Until those hosted and functional gaps are closed, the control center must be
reported as blocked rather than production-complete.
