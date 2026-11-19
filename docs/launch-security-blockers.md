# GoWorkora launch security blockers

## Scope

Fixes three database issues found in the pre-launch security review. No browser
code, Edge Function, or user journey changes.

The migration is:

`supabase/migrations/20261119120000_launch_security_blockers.sql`

## Security issues addressed

### LAUNCH-01 — double payout through concurrent release and refund

`prepare_milestone_release` and `prepare_milestone_refund` each checked only
their own transaction type. A milestone stays `approved` until the Stripe
transfer completes, so a release and a refund could both be prepared and both
reach Stripe.

A `BEFORE INSERT` trigger on `payment_transactions` now rejects a release while
a refund for the same milestone is `pending`, `processing`, or `succeeded`, and
vice versa. Both prepare RPCs lock the milestone row before inserting, so the
check is serialised per milestone.

A release that is stuck `pending` (for example `transfer_retry_required`) now
blocks refunds until an operator resolves it with `fail_payment_transaction`.
This is intentional: Stripe may already have created the transfer.

### LAUNCH-02 — proposals inserted without `submit_proposal`

The status-transition trigger only runs on `UPDATE`, and the insert policy did
not constrain `status`. A freelancer could insert a `submitted` or `accepted`
proposal directly through the REST API, skipping GoSpark debits, screening
questions and validation.

`proposals_insert_freelancer` now requires `status = 'draft'`,
`submitted_at is null`, and `gosparks_spent = 0`. The app already creates
drafts this way and submits through `submit_proposal`.

### LAUNCH-03 — guard flags fail open on a fresh connection

`current_setting('workora.<flag>', true)` returns `NULL` on a connection where
the flag was never set, and `NULL <> 'on'` is `NULL`, so guarded `IF` blocks
were skipped. This let profile owners change server-maintained fields such as
`freelancer_profiles.verification_status` and `average_rating`.

Seven guard functions are redefined with `coalesce(current_setting(...), '')`.
The bodies are otherwise identical to their previous definitions.

**Rule for new migrations:** always compare workora flags as
`coalesce(current_setting('workora.<flag>', true), '') <> 'on'`.

## Tests

`tests/launch-security-blockers.test.mjs` runs in the normal test suite. It
resolves the latest definition of every function across all migrations and
fails if any workora flag comparison is not coalesced.

`supabase/tests/launch_security_blockers.sql` exercises each attack against a
real database. Run it only against a disposable local Supabase database:

```sh
supabase test db supabase/tests/launch_security_blockers.sql
```

The suite wraps all fixtures in a transaction and rolls it back.
