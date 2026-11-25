# Control Centre audit — 26 November 2026

Scope: every Control Centre section, card, number, list and button, checked on the local demo
stack. **Real** means the value comes from a live RPC over the actual tables. Every figure was
compared with an independent SQL count (`audit-numbers.sql`, below), and nothing is hard-coded,
sampled or cached between page loads. **Actions** means the button was performed end to end in
the browser run or in pgTAP. **Live** means the value updates without a page reload.

- **Auto:** refreshes within about 2 seconds of the change. The data comes from Supabase
  realtime on `admin_live_events`; when realtime is unavailable, the page polls every 45
  seconds while it is visible.
- **Prompt:** the page shows "New updates · Refresh now" instead of redrawing itself. This
  applies to step-up-protected pages (finance, credits, settings, feature flags, audit, admin
  team, roles), and to any page while the administrator is typing or has a dialog open.

**Result:** PASS = already correct before this change. FIX = it was missing or wrong and is
fixed by this change (`20261126200000_admin_live_operations.sql` and the UI in this commit).

## Numbers checked against SQL

| Metric (RPC → field) | RPC | SQL | Result |
| --- | --- | --- | --- |
| Overview users.genuine_total | 43 | 43 | PASS |
| Overview users.pending_approvals | 9 | 9 | PASS |
| Overview users.suspended_accounts | 0 | 0 | PASS |
| Overview marketplace.published_jobs | 6 | 6 | PASS |
| Overview marketplace.active_contracts | 3 | 3 | PASS |
| Overview trust.open_disputes (not closed) | 4 | 4 | PASS |
| Overview trust.open_reports | 0 | 0 | PASS |
| Overview support.open_cases | 6 | 6 | PASS |
| Overview system.failed_email_deliveries | 0 | 0 | PASS |
| Today approvals / support / disputes / reports / messages / talent / credits / delivery / account requests | 9/6/0/0/0/1/0/0/0 | same | PASS |
| Approvals stats pending | 9 | 9 | PASS |
| Outbox email pending | 334 | 334 | PASS |
| Companies active (not archived) | 14 | 14 | PASS |
| Account requests open | 0 | 0 | PASS |

The counts were taken between test runs, so some are zero.

## Sections

| Section / element | Data source | Real | Actions (end to end) | Live | Result |
| --- | --- | --- | --- | --- | --- |
| Overview — Today: profiles awaiting review | `admin_triage_summary` | Yes | Links to each profile | Auto | PASS |
| Today: resubmitted profiles count | `admin_triage_summary` (snapshot exists) | Yes | — | Auto | FIX (added) |
| Today: support requests (+ not picked up, unassigned) | `admin_triage_summary` | Yes | Links | Auto | PASS |
| Today: disputes awaiting a decision | `admin_triage_summary` | Yes | Links to the case | Auto | PASS |
| Today: safety reports, reported messages | `admin_triage_summary` | Yes | Links | Auto | PASS |
| Today: new talent requests | `admin_triage_summary` | Yes | Links | Auto | PASS |
| Today: stuck contracts | `admin_triage_summary` | Yes | Links | Auto | PASS |
| Today: payment problems (failed, stuck > 1 h, read-only) | `admin_triage_summary` | Yes | Links (no payment actions, out of scope) | Auto | PASS |
| Today: credits awaiting a second approver | `admin_triage_summary` | Yes | Links | Auto | PASS |
| Today: account deactivation / deletion requests | `admin_triage_summary` → `account_requests` | Yes | Links to the new queue | Auto | FIX (was missing) |
| Today: companies to verify (+ duplicates) | `admin_triage_summary` | Yes | Links | Auto | FIX (was missing) |
| Today: suspensions and restrictions ending this week | `admin_triage_summary` | Yes | Links to User 360 | Auto | FIX (was missing) |
| Today: notification delivery failures / stalled | `admin_triage_summary` + `admin_delivery_health` | Yes | Links to the outbox | Auto | FIX (was missing) |
| Today: administrators without an authenticator | `admin_triage_summary` (`auth.mfa_factors`) | Yes | Links to the admin team | Auto | FIX (was missing) |
| Today: assigned to me | `admin_my_queue` | Yes | Links | Auto | PASS |
| Today: find a user | `admin_user_directory` (name, email, company) | Yes | Search | — | PASS |
| Overview — Platform numbers (6 cards) | `admin_control_overview` | Yes (verified above) | Links | Auto | PASS |
| Navigation badges (waiting counts, red when overdue) | `admin_triage_summary` on every page | Yes | — | Auto | FIX (added) |
| Live indicator ("Live · updated hh:mm", "Auto-refresh", "New updates") | realtime channel status | Yes | Refresh now | Auto | FIX (added) |
| Global search | `admin_global_search` | Yes | Open result | — | PASS |
| Users / Clients / Freelancers directory | `admin_user_directory` | Yes | Filter by status, open User 360 | Auto | PASS |
| User 360 — profile, counts, contracts, jobs or proposals, payments, support, disputes, reports, GoSparks, credits, restrictions, review history | `admin_user_360` | Yes | Links | Auto | PASS |
| User 360 — notes | `admin_add_note` / `admin_notes_list` | Yes | Add note (performed) | Auto | PASS |
| User 360 — suspend / reinstate (member told) | `admin_set_account_access` | Yes | Performed | Auto | PASS |
| User 360 — send notice | `admin_notify_user` | Yes | Performed | Auto | PASS |
| User 360 — add GoSparks | `admin_issue_credit` | Yes | Performed | Auto | PASS |
| User 360 — restrictions apply / release | `admin_apply_restriction` / `admin_release_restriction` | Yes | Performed (pgTAP) | Auto | PASS |
| User 360 — audit trail | `admin_user_360.audit` (30-minute code) | Yes | Confirm code to show | Auto | PASS |
| Restrictions ending on schedule | `expire_account_restrictions` had no scheduler | — | Now runs every 5 min (`goworkora-admin-housekeeping`) | Auto | FIX |
| Approvals queue (waiting time, SLA, stats, role tabs) | `admin_profile_review_queue`, `admin_review_queue_stats` | Yes | Open review | Auto | PASS |
| Approval detail (photo, portfolio, experience, preview, diff) | `admin_profile_review_detail` + `_extras` | Yes | Approve / request changes / decline (performed; member notified) | Prompt while deciding | PASS |
| Profile submissions notify reviewers | none before | — | `admin_profile_submitted` notice | — | FIX |
| Account requests section (new) | `admin_account_requests` | Yes | Review / approve / complete (deactivates) / decline, with optional member message (performed; member notified in-app + email) | Auto | FIX (was missing) |
| Account requests notify administrators | none before | — | `admin_account_request` notice | — | FIX |
| View as user | `admin_view_as_*` | Yes | Start view (existing tests) | — | PASS |
| Companies (owner, members, invitations, duplicates, evidence) | `admin_companies_overview` | Yes | Evidence / verify / reject / archive / restore (pgTAP) | Auto | PASS |
| Company verification tells the owner | none before | — | `company_verification_verified/rejected` notice | — | FIX |
| New companies notify administrators | none before | — | `admin_company_created` notice | — | FIX |
| Talent requests | `admin_talent_requests` | Yes | Contacted / closed (existing tests) | Auto | PASS |
| Beta invites | `admin_founding_invites` | Yes | Create / revoke (existing tests) | — | PASS |
| Jobs list | `admin_resource_list('jobs')` + names | Yes | Hide / restore / pause / close | Auto | PASS |
| Job moderation tells the client | none before | — | `job_moderation_hidden/visible` notice | — | FIX |
| Proposals, invitations, milestones, deliverables, work diaries | `admin_resource_list` | Yes | Void diary entry | Auto (contracts/jobs areas) | PASS |
| Contracts list | `admin_resource_list('contracts')` | Yes | Pause / resume | Auto | PASS |
| Reported messages | `admin_resource_list('messages')` | Yes | Review / resolve / dismiss (reporter told, existing trigger) | Auto | PASS |
| Reported messages notify administrators | none before | — | `admin_message_report` notice | — | FIX |
| Safety reports | `admin_resource_list('reports')` | Yes | Advance / dismiss (performed; reporter told) | Auto | PASS |
| Safety reports notify administrators | none before | — | `admin_safety_report` notice | — | FIX |
| Disputes list + case | `admin_resource_list`, `admin_dispute_detail` | Yes | Assign / transition / contract outcome (both parties told, existing trigger) | Auto | PASS |
| New disputes notify administrators | none before | — | `admin_dispute_opened` notice | — | FIX |
| Support queue (request text, notes, case-bound messages) | `admin_resource_list('support')`, `admin_support_request_context` | Yes | Assign / status / notes | Auto | PASS |
| Support — reply to the member | none before | — | `admin_reply_support_request` (performed; member gets the reply in-app + email) | Auto | FIX |
| Support — status changes tell the member | none before | — | `support_request_updated` notice | — | FIX |
| New support requests notify administrators | none before | — | `admin_support_request` notice | — | FIX |
| Financials (summary, monthly, projection, accounts, expenses, export) | `admin_finance_*` | Yes (pgTAP `admin_financials.sql`) | Save / delete expense, export | Prompt (sensitive) | PASS |
| Payments, invoices (with names) | `admin_resource_list` | Yes | Read-only | Prompt (sensitive) | PASS |
| Credits (issue, approve, reverse) | `admin_issue_credit` etc. | Yes | Performed (pgTAP) | Prompt (sensitive) | PASS |
| Credit approvals notify approvers | none before | — | `admin_credit_approval` notice | — | FIX |
| Content & taxonomy | `admin_resource_list('content')` | Yes | Activate / deactivate | — | PASS |
| Platform settings / feature flags | `admin_resource_list`, `admin_update_*` | Yes | Edit / toggle / create (reason dialog) | Prompt (sensitive) | PASS |
| Audit history (readable) / raw records | `admin_activity_feed` / `admin_resource_list('audit')` | Yes | Filter | Prompt (sensitive) | PASS |
| Security (MFA status, events) | Supabase MFA + `admin_security_events` | Yes | Verify code | — | PASS |
| System health + outbox | `admin_system_health`, `admin_delivery_*` | Yes | Retry failed (pgTAP) | Auto | PASS |
| Admin team / roles | `admin_team_overview`, `admin_access_catalog` | Yes | Add / change / deactivate, role matrix (existing tests) | Prompt (sensitive) | PASS |
| Step-up in place for every action | trust-admin `verifyAdminInPlace` | — | Performed (round 3) | — | PASS |

## Summary

- **Numbers:** 14 checks, all PASS. No number is hard-coded, sampled or stale.
- **Sections:** 65 rows.
  - **PASS:** 43 (already real and working).
  - **FIX:** 22 (gaps closed in this change):
    - 11 notifications to administrators or members that were missing
    - the new Account requests section
    - support replies to the member
    - 6 Today additions: resubmissions, account requests, companies to verify, suspensions and ending restrictions, delivery failures, administrators without an authenticator
    - navigation badges
    - the live indicator
    - scheduled release of expired restrictions

## How it was checked

- `audit-numbers.sql` (session scratch folder) signs in as a super administrator in a rolled-back transaction and compares every number above with an independent SQL count.
- pgTAP: `supabase/tests/admin_live_operations.sql` (49 checks), plus all 33 test files.
- Browser (`browse-live.cjs`):
  - An admin page and a member, in separate sessions.
  - The member submits a support request, asks to deactivate, reports a user, a visitor sends a talent request, and a profile is resubmitted. Each Today count changed within about 2 seconds without a page reload.
  - The admin then replied to support, deactivated the account, dismissed the report and approved the profile. The member received each outcome.

## Follow-up after independent verification (round 5)

The verification pass found problems this audit had marked PASS or had not
covered. All of them are now fixed (see "Round 5 fixes" in
`docs/admin-control-center.md`).

| Element | Previous result | Problem | Now |
| --- | --- | --- | --- |
| Disputes list (nav, direct URL, reload) | PASS (wrong) | `/app/admin/disputes` opened the member disputes page | FIX: routing; the Control Centre queue shows real data and updates live |
| Contact-form enquiries | Not covered | No admin screen read `contact_submissions` | FIX: Enquiries inbox, Today card, badge, live updates, notes, reply, convert to safety report |
| Safety reports about profiles and jobs | PASS (list only) | No subject details or subject actions | FIX: subject panel, warn, restrict, hide job; the reporter is told the outcome |
| Support attachments | PASS (flag only) | No way to open the file | FIX: signed download for support readers |
| Deactivation | FIX (stored as suspended) | No distinct state | FIX: `deactivated` state, restricted page, filter, reactivation |
| Login lock | Not covered | The workspace loaded with 403 widgets | FIX: restricted page, plus notices when restrictions start and end |
| Credit / GoSparks notices and approvals | Not covered | Members were not told; GoSparks had no realistic threshold | FIX: notices; second approver from 500 GoSparks |
| Reversal / Release flows | PASS (wrong) | Not clearly open-then-confirm | FIX: explanation, confirm button, then the reason dialog |
| Companies counts, approvals demo counts, delivery headline | PASS (wrong) | The same idea was counted in different ways | FIX: one definition each, demo counts labelled, stalled headline |
| Company rejection message | Not covered | The owner never saw why | FIX: optional message to the owner |
