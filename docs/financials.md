# Financials (Control Centre → Finance → Financials)

This page explains every figure on the administrator Financials tabs and where
it comes from. All aggregation happens in SQL, in SECURITY DEFINER functions
with `search_path = ''` that check the administrator permission before reading
anything:

| Function | Tab | Permission |
| --- | --- | --- |
| `admin_finance_summary` | Income | `finance.read` |
| `admin_finance_expenses` | Expenses | `finance.read` |
| `admin_finance_projection` | Projected income | `finance.read` |
| `admin_finance_monthly` | Past income | `finance.read` |
| `admin_finance_accounts` | By account, By user (picker) | `finance.read` |
| `admin_finance_account_detail` | By user (detail) | `finance.read` |
| `admin_finance_export` | CSV export on every tab (audited) | `finance.read` + `finance.export` |
| `admin_finance_save_expense`, `admin_finance_delete_expense` | Expense edits | `finance.adjust` + authenticator step-up in the last 10 minutes, written to `admin_actions` / `audit_logs` |

The section is also in the Control Centre's sensitive list, so the browser asks
for a fresh authenticator code before it opens.

Migrations: `supabase/migrations/20261122110000_finance_expenses.sql` and
`supabase/migrations/20261122110100_admin_financials_reporting.sql`.

## The money model

GoWorkora's **income is only what the platform keeps**. Client money held in
escrow and money paid to freelancers is never income; it is shown separately
as context.

When a client funds a milestone, a `payment_transactions` row of type
`funding` is written (client → escrow). When the milestone is released, a
`release` row is written with `platform_fee_minor` = the platform fee and
`net_amount_minor` = what the freelancer receives. The ledger mirrors this: a
`platform / credit / fee` entry in `ledger_entries` for every release. The fee
is `floor(amount × payments.platform_fee_basis_points / 10000)`, at least
`payments.minimum_platform_fee_minor`, never more than the amount (today 10%,
minimum 1.00). GoSpark packs are sold to freelancers through
`gospark_purchases`.

### Currencies

Amounts are stored in minor units (cents). There is no exchange-rate table, so
**figures are never converted or added across currencies**. Every function
returns one total per ISO currency; the UI shows one currency at a time
(USD by default) and points out when another currency (for example AUD) has
activity.

### Dates

Ranges are inclusive calendar dates interpreted in UTC. Payment events are
dated when the provider confirmed them (`processed_at`, falling back to
`created_at`); GoSpark sales when the purchase completed. "Compare to previous
period" uses the equally long period immediately before the chosen range.

### Demo accounts

A row is demo when the client, freelancer or company involved is flagged
(`profiles.is_demo`, `companies.is_demo`). Demo rows are **excluded by
default** everywhere; the "Include demo accounts" switch adds them. An account
opened explicitly on the By user tab always shows its own activity.

## Income tab

| Figure | Calculation |
| --- | --- |
| Payment fees — freelancer side | Sum of `platform_fee_minor` on `release` transactions that succeeded (or succeeded and were later reversed). Equals the platform `fee` ledger credits. |
| Payment fees — client side | Sum of `platform_fee_minor` on succeeded `funding` transactions. GoWorkora charges no client fee today, so this is 0. |
| GoSpark sales | `amount_minor` of `gospark_purchases` with status `succeeded` or `refunded`, on their completion date. |
| Other platform fees | Succeeded `payment_transactions` of type `fee`. None exist today. |
| Fee reversals | When a release (or fee) is reversed, its fee is subtracted on the reversal date. Any fee on a refund transaction is also subtracted. |
| GoSpark refunds | Refunded GoSpark purchases subtracted on the refund date. |
| **Net platform income** | Sum of all lines above. |
| Gross volume (GMV) | Succeeded escrow `funding` amounts — client money paid in. Not income. |
| Released to freelancers | Gross value of releases. |
| Refunded to clients | Succeeded `refund` transactions (escrow returned before release). Not a platform cost. |
| Expenses | Automatic costs + manual expenses (see Expenses). |
| Profit | Net platform income − expenses. |

The trend chart stacks payment fees, GoSpark sales and other income per day,
week or month. GMV is in the trend table rather than on the chart because it
is about ten times larger than income.

## Expenses tab

**Automatic costs** (worked out from platform records):

| Line | Calculation |
| --- | --- |
| Free GoSparks granted | Welcome grants and administrator adjustments in `gospark_ledger` (negative adjustments subtract), valued at the list price of one GoSpark = the per-credit price of the smallest active pack (today 4.00 / 20 = 0.20 USD). |
| Promotional account credits | Monetary credits in `credit_ledger_entries` (credit types other than `application`): credits add, debits and reversals subtract. |
| Chargebacks after payout | An escrow funding that was charged back (`status = reversed`) after its milestone was already paid out: the released net amount is a loss the platform bears. |
| Stripe processing fees | Automatic `finance_expenses` rows (`source` = `stripe_charge` / `stripe_refund` / `stripe_dispute`, category `payment_processing`) written by the payment webhook, one per Stripe balance transaction, dated when Stripe created the balance transaction. Fees returned on refunds or won disputes are negative rows. The count shown is the number of card charges. See "Stripe processing fees" below. |

**Manual expenses** are the `finance_expenses` rows with `source = 'manual'` (date, category, vendor,
description, amount, currency, optional monthly recurrence with an optional
end date, optional receipt reference, created/updated by, timestamps, soft
delete). A recurring expense repeats every month on its original day of month
(clamped to the last day of shorter months) from its first date until its end
date, and is counted once for every month that falls in the report range.
Deleting an expense sets `deleted_at`; the row and its audit history remain.

Profit = net platform income − (automatic + manual expenses), per currency.

### Stripe processing fees

Migration: `supabase/migrations/20261125120000_stripe_processing_fees.sql`.
Code: `supabase/functions/_shared/stripe-fees.ts` (used by `stripe-webhook`).

1. After `stripe-webhook` has processed an event (or seen it again as a
   duplicate), it looks up the Stripe balance transaction behind it:

   | Event | What is fetched |
   | --- | --- |
   | `payment_intent.succeeded`, `checkout.session.completed` (paid) | the payment intent with `latest_charge.balance_transaction` expanded |
   | `charge.succeeded`, `charge.updated` | the charge with `balance_transaction` expanded |
   | `refund.created`, `refund.updated`, `charge.refund.updated` (succeeded refunds) | the refund with `balance_transaction` expanded |
   | `charge.dispute.*` | the balance transactions embedded in the dispute |

   Events from connected accounts (`event.account`) and live-mode events are
   ignored: only GoWorkora's own platform balance is recorded.
2. It calls `record_stripe_processing_fee` (service role only). That finds
   the GoWorkora payment (by refund id, payment intent, charge id, then the
   checkout metadata), stores `stripe_balance_transaction_id`,
   `stripe_fee_minor`, `stripe_net_minor`, `stripe_fee_currency` and
   `stripe_fee_recorded_at` on the `payment_transactions` row (funding or
   refund) or `gospark_purchases` row, and inserts one automatic
   `finance_expenses` row (vendor Stripe, `provider_data` keeps the Stripe
   fee breakdown, net, gross and ids).

**Idempotency.** `finance_expenses.stripe_balance_transaction_id` is unique
and the insert is `on conflict do nothing`, so webhook retries and the several
events Stripe sends for one payment never double count. A payment record never
has its balance transaction replaced by a different one.

**Not available yet.** If the charge has no balance transaction yet (or the
payment is not a GoWorkora payment), nothing is written and the webhook still
succeeds; the later `charge.updated` event (or a retry) fills it in. Fee
recording is best effort: a Stripe or database error while recording a fee is
logged and the webhook still returns success, because the payment itself was
already processed.

**Refunds and disputes.** Stripe normally keeps its processing fee when a
charge is refunded: the refund balance transaction has fee 0, and nothing is
added (the original charge fee stays a cost). When Stripe does return part of
the fee, the refund balance transaction carries a negative fee and is recorded
as a negative row on the refund date, lowering costs. Dispute fees are costs;
a dispute fee reinstated after a won dispute is a negative row.

**Currency.** The fee is in the currency Stripe settled in (the balance
transaction currency), which can differ from the payment currency (for
example an AUD charge settled in USD). It is reported under that currency and
never converted or added to another currency.

**Demo accounts.** Each fee row keeps the paying user (`related_user_id`;
for refunds, the client who received the refund) so the usual demo filter
applies.

Automatic rows cannot be edited or deleted from the Expenses tab, are not
listed with the manual expense records and are not counted as manual expenses.

## Projected income tab (next 30 / 90 / 180 days)

Based on today's active contracts, active freelancers and recent GoSpark
buying. Each line shows its method on screen.

| Line | Low | Expected | High |
| --- | --- | --- | --- |
| Fixed-price milestones on active contracts | Fee on milestones whose money is already in escrow (funded, in progress, submitted, revision requested, approved) that are due in the window or undated | Fee on non-draft open milestones due in the window (overdue included) plus undated escrowed ones | Fee on every open milestone, including drafts and those due later |
| Hourly contracts | Half of expected | Last 4 weeks' average billable hours per week × hourly rate × weeks in the window × fee rate | The job's weekly hour limit (when higher than the average) × rate × weeks × fee rate |
| GoSpark sales | 75% of expected | Trailing 90-day net GoSpark sales ÷ active freelancers ÷ 90 = per-freelancer daily run-rate, × active freelancers × days in the window | 125% of expected |
| Recurring manual expenses | Every monthly expense that falls due in the window, at its recorded amount (same in all three columns) | | |

Milestone fees use the same rule as a real release (percentage with minimum).
An "active freelancer" is an active freelancer account seen, proposing,
contracting or using GoSparks in the last 90 days. Projected profit = projected
income − recurring expenses.

## Past income tab

Month by month for 6, 12 or 24 months, per currency: payment fees, GoSpark
sales, other (reversals, refunds of fees and GoSparks), net income, expenses
(automatic + manual), profit, GMV and net-income growth versus the previous
month (blank when the previous month was zero).

## By account tab

Accounts are:

* **Company** — a client company; covers contracts signed under that company
  by any member.
* **Individual client** — a client without an active company membership, or
  the company-less contracts of any client.
* **Freelancer** — one freelancer.

For the chosen range and currency each row shows GMV (for clients, escrow
funded; for freelancers, gross value released to them), platform income
generated (release fees on the account's contracts; freelancers also include
the GoSparks they bought), refunds, contracts active right now and the last
payment ever. Sortable, searchable and paginated (25 per page).

Note: the same release fee appears on both the client's and the freelancer's
row because both generated it. Do not add the client and freelancer rows
together.

## By user tab

Opening an account shows its totals, a 12-month income chart and one row per
user: for a company, every member (and anyone who contracted under it) with
jobs posted in the range, contracts (all time / active now), spend (escrow
funded) and fees their contracts generated; for a freelancer or individual
client, that person. "Monthly history" opens a drawer with the user's last 12
months.

## CSV export

Every tab exports what it shows (amounts in major units with a currency
column). Exports call `admin_finance_export`, which requires `finance.export`
and records `finance.report_exported` in `audit_logs`. Cells starting with
`=`, `+`, `-` or `@` are prefixed so spreadsheets do not run them as formulas.

## Gaps in the data model

* **Stripe processing fees start with the fee migration.** Payments made
  before `20261125120000_stripe_processing_fees.sql` was released have no
  fee recorded; add those as a manual "Payment fees" expense if needed (do
  not also enter fees that are now recorded automatically). The Stripe
  webhook endpoint must be subscribed to `charge.succeeded`,
  `charge.updated`, `charge.refund.updated` and
  `charge.dispute.funds_withdrawn` / `funds_reinstated` in addition to the
  events it already receives, so late balance transactions are picked up.
* **Stripe fees on payouts/transfers to freelancers** (Connect fees) are
  not recorded; they appear on the Stripe invoice, not on a balance
  transaction of a GoWorkora charge.
* **No exchange rates.** Totals cannot be combined into one reporting
  currency; add a rates table if a single USD view is needed.
* **`contracts.platform_fee_rate_basis_points` is stored but not used** — the
  release function always uses the platform setting. Projections follow the
  release function.
* **Hourly contracts have no weekly limit column**; the job's
  `weekly_hours` is used as the limit, and there is no hourly payment flow yet,
  so hourly projections are an estimate of future fee-bearing releases.
* **Chargebacks** are only visible once a funding transaction is marked
  `reversed`; open Stripe disputes (`stripe_dispute_id`) are not counted as a
  loss until then.
* **Payout timing** (`payments.payout_delay_days`) is not modelled; income is
  booked when the release succeeds.

## Demo data

`supabase/seed/finance_demo.sql` loads about 22 months of demo-flagged
activity (3 companies, 2 individual clients, 8 freelancers, ~90 contracts in
USD and AUD, GoSpark purchases, one refund, one reversed release, a promotional
credit) and ten manual expenses into the **local demo database only**. It is
re-runnable, removes only its own rows (ids starting `fdfdfd`) and refuses to
run unless `-v seed_target=local` is passed and payments are in test mode:

```sh
docker exec -i supabase_db_goworkora-demo psql -U postgres -d postgres \
  -v ON_ERROR_STOP=1 -v seed_target=local < supabase/seed/finance_demo.sql
# remove: add -v mode=remove
```

Turn on "Include demo accounts" to see it.
