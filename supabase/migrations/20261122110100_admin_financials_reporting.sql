-- Administrator Financials: income, expenses, projections, monthly history
-- and per-account / per-member breakdowns.
--
-- Money model (see docs/financials.md for the full explanation):
--   * GoWorkora's income is what the platform keeps: the platform fee on each
--     released milestone (payment_transactions.platform_fee_minor on
--     succeeded releases, mirrored by the platform 'fee' ledger credit), any
--     client-side fee recorded on funding, standalone 'fee' transactions, and
--     GoSpark pack sales. Fee reversals and GoSpark refunds reduce income.
--   * Client money in escrow and money paid to freelancers is NOT income. It
--     is reported separately as gross volume (GMV = succeeded escrow funding),
--     released-to-freelancers and refunded-to-clients.
--   * Nothing is converted between currencies: every figure is grouped by its
--     ISO currency code.
--   * Demo accounts (profiles.is_demo / companies.is_demo) are excluded unless
--     the caller explicitly includes them.
--
-- Every browser-callable function is SECURITY DEFINER with an empty
-- search_path and checks the administrator permission before reading data.
-- Internal helpers are not executable by browser roles.
--
-- Re-runnable: create or replace / if not exists throughout.

create index if not exists payment_transactions_finance_report_idx
  on public.payment_transactions (transaction_type, status, processed_at);
create index if not exists gospark_purchases_finance_report_idx
  on public.gospark_purchases (status, completed_at);
create index if not exists contracts_company_idx
  on public.contracts (company_id) where company_id is not null;
create index if not exists contracts_freelancer_status_idx
  on public.contracts (freelancer_user_id, status);
create index if not exists contracts_client_status_idx
  on public.contracts (client_user_id, status);
create index if not exists gospark_ledger_grant_report_idx
  on public.gospark_ledger (entry_type, created_at);

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

-- The platform fee GoWorkora would charge on a released amount, using the
-- same settings and rounding as create_milestone_release_transaction:
-- floor(amount * bps / 10000), at least the minimum fee, never above amount.
create or replace function public.finance_platform_fee_minor(p_amount_minor bigint)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select case when coalesce(p_amount_minor, 0) <= 0 then 0::bigint else
    least(
      p_amount_minor,
      greatest(
        coalesce((public.payment_setting('payments.minimum_platform_fee_minor') #>> '{}')::bigint, 100),
        floor(p_amount_minor * coalesce((public.payment_setting('payments.platform_fee_basis_points') #>> '{}')::integer, 1000) / 10000.0)::bigint
      )
    )
  end
$$;

create or replace function public.finance_fee_basis_points()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((public.payment_setting('payments.platform_fee_basis_points') #>> '{}')::integer, 1000)
$$;

-- One row per money event that matters to the platform's books.
--   kind: funding | release | refund | fee_reversal | other_fee |
--         gospark_sale | gospark_refund | chargeback
--   income_minor: signed effect on GoWorkora income
--   gmv_minor: client money funded into escrow
--   released_minor: money released to freelancers (gross, before the fee)
--   refund_minor: escrow money returned to clients
--   cost_minor: losses borne by the platform (chargebacks after payout)
create or replace function public.finance_money_events(
  p_from timestamptz,
  p_to timestamptz,
  p_include_demo boolean
)
returns table (
  occurred_at timestamptz,
  currency text,
  kind text,
  income_minor bigint,
  gmv_minor bigint,
  released_minor bigint,
  refund_minor bigint,
  cost_minor bigint,
  client_user_id uuid,
  freelancer_user_id uuid,
  company_id uuid,
  contract_id uuid,
  is_demo boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with contract_people as (
    select contract.id, contract.client_user_id, contract.freelancer_user_id, contract.company_id,
      (coalesce(client.is_demo, false) or coalesce(freelancer.is_demo, false) or coalesce(company.is_demo, false)) as is_demo
    from public.contracts contract
    left join public.profiles client on client.id = contract.client_user_id
    left join public.profiles freelancer on freelancer.id = contract.freelancer_user_id
    left join public.companies company on company.id = contract.company_id
  ),
  payment_events as (
    -- Fees and volume, booked when the provider confirmed the transaction.
    select coalesce(tx.processed_at, tx.created_at) as occurred_at, tx.currency,
      case tx.transaction_type when 'fee' then 'other_fee' else tx.transaction_type end as kind,
      case
        when tx.transaction_type in ('funding', 'release') then tx.platform_fee_minor
        when tx.transaction_type = 'fee' then tx.amount_minor
        when tx.transaction_type = 'refund' then -tx.platform_fee_minor
        else 0::bigint
      end as income_minor,
      case when tx.transaction_type = 'funding' then tx.amount_minor else 0::bigint end as gmv_minor,
      case when tx.transaction_type = 'release' then tx.amount_minor else 0::bigint end as released_minor,
      case when tx.transaction_type = 'refund' then tx.amount_minor else 0::bigint end as refund_minor,
      0::bigint as cost_minor,
      tx.contract_id
    from public.payment_transactions tx
    where tx.transaction_type in ('funding', 'release', 'refund', 'fee')
      and (tx.status = 'succeeded' or (tx.status = 'reversed' and tx.processed_at is not null))
    union all
    -- A release or fee that was later reversed gives its fee back.
    select tx.updated_at, tx.currency, 'fee_reversal',
      -(case when tx.transaction_type = 'fee' then tx.amount_minor else tx.platform_fee_minor end),
      0, 0, 0, 0, tx.contract_id
    from public.payment_transactions tx
    where tx.status = 'reversed' and tx.processed_at is not null
      and tx.transaction_type in ('release', 'fee')
      and (case when tx.transaction_type = 'fee' then tx.amount_minor else tx.platform_fee_minor end) > 0
    union all
    -- A charged-back (reversed) escrow funding whose milestone was already
    -- paid out is a loss the platform bears: the freelancer keeps the payout.
    select tx.updated_at, tx.currency, 'chargeback', 0, 0, 0, 0,
      coalesce((
        select sum(release.net_amount_minor)
        from public.payment_transactions release
        where release.milestone_id = tx.milestone_id
          and release.transaction_type = 'release'
          and release.status in ('succeeded', 'reversed')
      ), 0)::bigint,
      tx.contract_id
    from public.payment_transactions tx
    where tx.transaction_type = 'funding' and tx.status = 'reversed' and tx.milestone_id is not null
  )
  select event.occurred_at, event.currency, event.kind, event.income_minor, event.gmv_minor,
    event.released_minor, event.refund_minor, event.cost_minor,
    people.client_user_id, people.freelancer_user_id, people.company_id, event.contract_id,
    coalesce(people.is_demo, false)
  from payment_events event
  left join contract_people people on people.id = event.contract_id
  where event.occurred_at >= p_from and event.occurred_at < p_to
    and (p_include_demo or not coalesce(people.is_demo, false))
  union all
  select coalesce(purchase.completed_at, purchase.created_at), purchase.currency, 'gospark_sale',
    purchase.amount_minor::bigint, 0, 0, 0, 0, null, purchase.user_id, null, null, coalesce(buyer.is_demo, false)
  from public.gospark_purchases purchase
  left join public.profiles buyer on buyer.id = purchase.user_id
  where purchase.status in ('succeeded', 'refunded')
    and coalesce(purchase.completed_at, purchase.created_at) >= p_from
    and coalesce(purchase.completed_at, purchase.created_at) < p_to
    and (p_include_demo or not coalesce(buyer.is_demo, false))
  union all
  select purchase.updated_at, purchase.currency, 'gospark_refund',
    -purchase.amount_minor::bigint, 0, 0, 0, 0, null, purchase.user_id, null, null, coalesce(buyer.is_demo, false)
  from public.gospark_purchases purchase
  left join public.profiles buyer on buyer.id = purchase.user_id
  where purchase.status = 'refunded'
    and purchase.updated_at >= p_from and purchase.updated_at < p_to
    and (p_include_demo or not coalesce(buyer.is_demo, false))
$$;

-- List price of one GoSpark: the per-credit price of the smallest active pack.
create or replace function public.finance_gospark_unit_price()
returns table (currency text, unit_price_minor numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select pack.currency, pack.amount_minor::numeric / pack.credits
  from public.gospark_packs pack
  where pack.is_active
  order by pack.credits asc, pack.amount_minor asc
  limit 1
$$;

-- Costs the system can see on its own, one row per event.
--   kind: promotional_gosparks | account_credits | chargeback | processing_fees
create or replace function public.finance_automatic_cost_events(
  p_from timestamptz,
  p_to timestamptz,
  p_include_demo boolean
)
returns table (
  occurred_at timestamptz,
  currency text,
  kind text,
  amount_minor bigint,
  quantity bigint,
  user_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select entry.created_at, price.currency, 'promotional_gosparks',
    round(entry.delta * price.unit_price_minor)::bigint, entry.delta::bigint, entry.user_id
  from public.gospark_ledger entry
  cross join public.finance_gospark_unit_price() price
  left join public.profiles person on person.id = entry.user_id
  where entry.entry_type in ('welcome_grant', 'admin_adjustment')
    and entry.created_at >= p_from and entry.created_at < p_to
    and (p_include_demo or not coalesce(person.is_demo, false))
  union all
  select entry.created_at, account.currency, 'account_credits',
    case when entry.direction = 'credit' then entry.amount else -entry.amount end, 1::bigint, account.user_id
  from public.credit_ledger_entries entry
  join public.credit_accounts account on account.id = entry.credit_account_id
  left join public.profiles person on person.id = account.user_id
  where account.credit_type <> 'application' and account.currency is not null
    and entry.created_at >= p_from and entry.created_at < p_to
    and (p_include_demo or not coalesce(person.is_demo, false))
  union all
  select event.occurred_at, event.currency, 'chargeback', event.cost_minor, 1::bigint, event.client_user_id
  from public.finance_money_events(p_from, p_to, p_include_demo) event
  where event.kind = 'chargeback' and event.cost_minor <> 0
  union all
  -- Stripe processing fees are only counted when a webhook stored them on the
  -- transaction (provider_data.stripe_fee_minor). Today nothing records them.
  select coalesce(tx.processed_at, tx.created_at), tx.currency, 'processing_fees',
    (tx.provider_data ->> 'stripe_fee_minor')::bigint, 1::bigint, tx.payer_user_id
  from public.payment_transactions tx
  left join public.profiles payer on payer.id = tx.payer_user_id
  where tx.provider_data ? 'stripe_fee_minor'
    and (tx.provider_data ->> 'stripe_fee_minor') ~ '^[0-9]{1,15}$'
    and coalesce(tx.processed_at, tx.created_at) >= p_from
    and coalesce(tx.processed_at, tx.created_at) < p_to
    and (p_include_demo or not coalesce(payer.is_demo, false))
$$;

-- Manual expenses expanded into dated occurrences inside [p_from, p_to].
-- A recurring expense repeats every month on its original day of month
-- (clamped to the last day of shorter months) from expense_date until
-- recurring_end_date, inclusive.
create or replace function public.finance_expense_occurrences(p_from date, p_to date)
returns table (
  expense_id uuid,
  occurred_on date,
  category text,
  vendor text,
  description text,
  amount_minor bigint,
  currency text,
  is_recurring boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select expense.id, expense.expense_date, expense.category, expense.vendor, expense.description,
    expense.amount_minor, expense.currency, false
  from public.finance_expenses expense
  where expense.deleted_at is null and not expense.is_recurring
    and expense.expense_date between p_from and p_to
  union all
  select expense.id, occurrence.occurred_on, expense.category, expense.vendor, expense.description,
    expense.amount_minor, expense.currency, true
  from public.finance_expenses expense
  cross join lateral (
    select least(
      (month_start + (extract(day from expense.expense_date)::integer - 1))::date,
      (month_start + interval '1 month' - interval '1 day')::date
    ) as occurred_on
    from generate_series(
      date_trunc('month', greatest(expense.expense_date, p_from)::timestamp)::date,
      date_trunc('month', least(coalesce(expense.recurring_end_date, p_to), p_to)::timestamp)::date,
      interval '1 month'
    ) as series(month_start_ts)
    cross join lateral (select series.month_start_ts::date as month_start) month_value
  ) occurrence
  where expense.deleted_at is null and expense.is_recurring
    and expense.expense_date <= p_to
    and (expense.recurring_end_date is null or expense.recurring_end_date >= p_from)
    and occurrence.occurred_on between p_from and p_to
    and occurrence.occurred_on >= expense.expense_date
    and (expense.recurring_end_date is null or occurrence.occurred_on <= expense.recurring_end_date)
$$;

-- Normalise report parameters: inclusive dates -> half-open UTC timestamps.
create or replace function public.finance_range_start(p_date date)
returns timestamptz
language sql
immutable
set search_path = ''
as $$ select (p_date::timestamp at time zone 'UTC') $$;

create or replace function public.finance_validate_range(p_from date, p_to date)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Choose a valid date range' using errcode = '22023';
  end if;
  if p_to - p_from > 3700 then
    raise exception 'Choose a date range of ten years or less' using errcode = '22023';
  end if;
end;
$$;

-- Currencies that have any financial activity, plus the configured ones.
create or replace function public.finance_known_currencies()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct code order by code), array['USD'])
  from (
    select currency as code from public.payment_transactions
    union select currency from public.gospark_purchases
    union select currency from public.gospark_packs
    union select currency from public.finance_expenses where deleted_at is null
    union select currency from public.credit_accounts where currency is not null
    union select jsonb_array_elements_text(coalesce(public.payment_setting('payments.supported_currencies'), '[]'::jsonb))
  ) codes
  where code ~ '^[A-Z]{3}$'
$$;

-- Income/volume totals per currency for one window.
create or replace function public.finance_income_totals(
  p_from timestamptz,
  p_to timestamptz,
  p_currency text,
  p_include_demo boolean
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(totals order by totals ->> 'currency'), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'currency', event.currency,
      'payment_fees_client_minor', coalesce(sum(event.income_minor) filter (where event.kind = 'funding'), 0),
      'payment_fees_freelancer_minor', coalesce(sum(event.income_minor) filter (where event.kind = 'release'), 0),
      'gospark_sales_minor', coalesce(sum(event.income_minor) filter (where event.kind = 'gospark_sale'), 0),
      'other_fees_minor', coalesce(sum(event.income_minor) filter (where event.kind = 'other_fee'), 0),
      'fee_reversals_minor', coalesce(sum(event.income_minor) filter (where event.kind in ('fee_reversal', 'refund')), 0),
      'gospark_refunds_minor', coalesce(sum(event.income_minor) filter (where event.kind = 'gospark_refund'), 0),
      'gross_income_minor', coalesce(sum(event.income_minor) filter (where event.income_minor > 0), 0),
      'net_income_minor', coalesce(sum(event.income_minor), 0),
      'gmv_minor', coalesce(sum(event.gmv_minor), 0),
      'released_minor', coalesce(sum(event.released_minor), 0),
      'refunds_minor', coalesce(sum(event.refund_minor), 0),
      'payments_count', count(*) filter (where event.kind in ('funding', 'release')),
      'gospark_purchases_count', count(*) filter (where event.kind = 'gospark_sale')
    ) as totals
    from public.finance_money_events(p_from, p_to, p_include_demo) event
    where p_currency is null or event.currency = p_currency
    group by event.currency
  ) grouped
$$;

-- Automatic + manual expense totals per currency for one window.
create or replace function public.finance_expense_totals(
  p_from date,
  p_to date,
  p_currency text,
  p_include_demo boolean
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with auto as (
    select event.currency, event.kind, sum(event.amount_minor)::bigint as amount_minor, sum(event.quantity)::bigint as quantity
    from public.finance_automatic_cost_events(public.finance_range_start(p_from), public.finance_range_start(p_to + 1), p_include_demo) event
    where p_currency is null or event.currency = p_currency
    group by 1, 2
  ),
  manual as (
    select occurrence.currency, occurrence.category, sum(occurrence.amount_minor)::bigint as amount_minor, count(*)::bigint as quantity
    from public.finance_expense_occurrences(p_from, p_to) occurrence
    where p_currency is null or occurrence.currency = p_currency
    group by 1, 2
  ),
  currencies as (
    select currency from auto union select currency from manual
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'currency', c.currency,
    'automatic', coalesce((select jsonb_object_agg(a.kind, jsonb_build_object('amount_minor', a.amount_minor, 'quantity', a.quantity)) from auto a where a.currency = c.currency), '{}'::jsonb),
    'manual', coalesce((select jsonb_object_agg(m.category, jsonb_build_object('amount_minor', m.amount_minor, 'quantity', m.quantity)) from manual m where m.currency = c.currency), '{}'::jsonb),
    'automatic_minor', coalesce((select sum(a.amount_minor) from auto a where a.currency = c.currency), 0),
    'manual_minor', coalesce((select sum(m.amount_minor) from manual m where m.currency = c.currency), 0),
    'total_minor', coalesce((select sum(a.amount_minor) from auto a where a.currency = c.currency), 0)
      + coalesce((select sum(m.amount_minor) from manual m where m.currency = c.currency), 0)
  ) order by c.currency), '[]'::jsonb)
  from currencies c
$$;

-- ---------------------------------------------------------------------------
-- Browser-callable reports (finance.read)
-- ---------------------------------------------------------------------------

-- Overview / Income tab.
create or replace function public.admin_finance_summary(
  p_from date,
  p_to date,
  p_currency text default null,
  p_include_demo boolean default false,
  p_granularity text default 'day'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  span integer;
  previous_from date;
  previous_to date;
  grain text := coalesce(nullif(p_granularity, ''), 'day');
  currency_filter text := nullif(upper(trim(coalesce(p_currency, ''))), '');
  series jsonb;
begin
  perform public.require_admin_permission('finance.read', false);
  perform public.finance_validate_range(p_from, p_to);
  if grain not in ('day', 'week', 'month') then
    raise exception 'Choose a day, week or month trend' using errcode = '22023';
  end if;
  span := p_to - p_from + 1;
  previous_to := p_from - 1;
  previous_from := p_from - span;

  with buckets as (
    select bucket::date as bucket
    from generate_series(
      date_trunc(grain, p_from::timestamp),
      date_trunc(grain, p_to::timestamp),
      ('1 ' || grain)::interval
    ) bucket
  ),
  events as (
    select date_trunc(grain, event.occurred_at at time zone 'UTC')::date as bucket, event.*
    from public.finance_money_events(public.finance_range_start(p_from), public.finance_range_start(p_to + 1), coalesce(p_include_demo, false)) event
    where currency_filter is null or event.currency = currency_filter
  ),
  currencies as (select distinct currency from events)
  select coalesce(jsonb_agg(jsonb_build_object(
    'bucket', b.bucket,
    'currency', c.currency,
    'payment_fees_minor', coalesce((select sum(e.income_minor) from events e where e.bucket = b.bucket and e.currency = c.currency and e.kind in ('funding', 'release')), 0),
    'gospark_sales_minor', coalesce((select sum(e.income_minor) from events e where e.bucket = b.bucket and e.currency = c.currency and e.kind = 'gospark_sale'), 0),
    'other_minor', coalesce((select sum(e.income_minor) from events e where e.bucket = b.bucket and e.currency = c.currency and e.kind not in ('funding', 'release', 'gospark_sale')), 0),
    'net_income_minor', coalesce((select sum(e.income_minor) from events e where e.bucket = b.bucket and e.currency = c.currency), 0),
    'gmv_minor', coalesce((select sum(e.gmv_minor) from events e where e.bucket = b.bucket and e.currency = c.currency), 0)
  ) order by c.currency, b.bucket), '[]'::jsonb)
  into series
  from buckets b cross join currencies c;

  return jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'days', span),
    'previous_range', jsonb_build_object('from', previous_from, 'to', previous_to),
    'granularity', grain,
    'include_demo', coalesce(p_include_demo, false),
    'currencies', to_jsonb(public.finance_known_currencies()),
    'fee_basis_points', public.finance_fee_basis_points(),
    'totals', public.finance_income_totals(public.finance_range_start(p_from), public.finance_range_start(p_to + 1), currency_filter, coalesce(p_include_demo, false)),
    'previous_totals', public.finance_income_totals(public.finance_range_start(previous_from), public.finance_range_start(previous_to + 1), currency_filter, coalesce(p_include_demo, false)),
    'expenses', public.finance_expense_totals(p_from, p_to, currency_filter, coalesce(p_include_demo, false)),
    'previous_expenses', public.finance_expense_totals(previous_from, previous_to, currency_filter, coalesce(p_include_demo, false)),
    'series', series
  );
end;
$$;

-- Expenses tab: automatic costs, expanded manual occurrences, the editable
-- expense records and profit.
create or replace function public.admin_finance_expenses(
  p_from date,
  p_to date,
  p_currency text default null,
  p_include_demo boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  span integer;
  previous_from date;
  previous_to date;
  currency_filter text := nullif(upper(trim(coalesce(p_currency, ''))), '');
begin
  perform public.require_admin_permission('finance.read', false);
  perform public.finance_validate_range(p_from, p_to);
  span := p_to - p_from + 1;
  previous_to := p_from - 1;
  previous_from := p_from - span;

  return jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'days', span),
    'previous_range', jsonb_build_object('from', previous_from, 'to', previous_to),
    'include_demo', coalesce(p_include_demo, false),
    'currencies', to_jsonb(public.finance_known_currencies()),
    'gospark_unit_price', (select jsonb_build_object('currency', price.currency, 'unit_price_minor', round(price.unit_price_minor, 4)) from public.finance_gospark_unit_price() price),
    'processing_fees_recorded', exists (select 1 from public.payment_transactions tx where tx.provider_data ? 'stripe_fee_minor'),
    'expenses', public.finance_expense_totals(p_from, p_to, currency_filter, coalesce(p_include_demo, false)),
    'previous_expenses', public.finance_expense_totals(previous_from, previous_to, currency_filter, coalesce(p_include_demo, false)),
    'income', public.finance_income_totals(public.finance_range_start(p_from), public.finance_range_start(p_to + 1), currency_filter, coalesce(p_include_demo, false)),
    'previous_income', public.finance_income_totals(public.finance_range_start(previous_from), public.finance_range_start(previous_to + 1), currency_filter, coalesce(p_include_demo, false)),
    'occurrences', coalesce((
      select jsonb_agg(to_jsonb(occurrence) order by occurrence.occurred_on desc, occurrence.vendor)
      from public.finance_expense_occurrences(p_from, p_to) occurrence
      where currency_filter is null or occurrence.currency = currency_filter
    ), '[]'::jsonb),
    'records', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', expense.id, 'expense_date', expense.expense_date, 'category', expense.category,
        'vendor', expense.vendor, 'description', expense.description,
        'amount_minor', expense.amount_minor, 'currency', expense.currency,
        'is_recurring', expense.is_recurring, 'recurring_end_date', expense.recurring_end_date,
        'attachment_reference', expense.attachment_reference,
        'created_by', coalesce(creator.display_name, creator.full_name, creator.email),
        'created_at', expense.created_at, 'updated_at', expense.updated_at
      ) order by expense.expense_date desc, expense.created_at desc)
      from public.finance_expenses expense
      left join public.profiles creator on creator.id = expense.created_by_user_id
      where expense.deleted_at is null
        and (currency_filter is null or expense.currency = currency_filter)
        and expense.expense_date <= p_to
        and (
          expense.expense_date >= p_from
          or (expense.is_recurring and (expense.recurring_end_date is null or expense.recurring_end_date >= p_from))
        )
    ), '[]'::jsonb)
  );
end;
$$;

-- Projected income tab. Each line carries the inputs the UI needs to explain
-- its method in plain English.
create or replace function public.admin_finance_projection(
  p_horizon_days integer default 30,
  p_currency text default null,
  p_include_demo boolean default false,
  p_as_of timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  as_of timestamptz := coalesce(p_as_of, now());
  window_end timestamptz;
  currency_filter text := nullif(upper(trim(coalesce(p_currency, ''))), '');
  include_demo boolean := coalesce(p_include_demo, false);
  bps integer := public.finance_fee_basis_points();
  lines jsonb;
  expenses jsonb;
begin
  perform public.require_admin_permission('finance.read', false);
  if p_horizon_days is null or p_horizon_days not in (30, 90, 180) then
    raise exception 'Choose a 30, 90 or 180 day projection' using errcode = '22023';
  end if;
  window_end := as_of + make_interval(days => p_horizon_days);

  with live_contracts as (
    select contract.*
    from public.contracts contract
    left join public.profiles client on client.id = contract.client_user_id
    left join public.profiles freelancer on freelancer.id = contract.freelancer_user_id
    left join public.companies company on company.id = contract.company_id
    where contract.status = 'active'
      and (include_demo or not (coalesce(client.is_demo, false) or coalesce(freelancer.is_demo, false) or coalesce(company.is_demo, false)))
      and (currency_filter is null or contract.currency = currency_filter)
  ),
  open_milestones as (
    select milestone.*, public.finance_platform_fee_minor(milestone.amount_minor) as fee_minor,
      milestone.status in ('funded', 'in_progress', 'submitted', 'revision_requested', 'approved') as escrowed,
      (milestone.due_at is not null and milestone.due_at < window_end) as due_in_window
    from public.milestones milestone
    join live_contracts contract on contract.id = milestone.contract_id
    where milestone.status in ('draft', 'awaiting_funding', 'funded', 'in_progress', 'submitted', 'revision_requested', 'approved')
  ),
  milestone_lines as (
    select milestone.currency,
      jsonb_build_object(
        'key', 'milestones', 'currency', milestone.currency,
        'low_minor', coalesce(sum(milestone.fee_minor) filter (where milestone.escrowed and (milestone.due_in_window or milestone.due_at is null)), 0),
        'expected_minor', coalesce(sum(milestone.fee_minor) filter (where milestone.status <> 'draft' and (milestone.due_in_window or (milestone.due_at is null and milestone.escrowed))), 0),
        'high_minor', coalesce(sum(milestone.fee_minor), 0),
        'inputs', jsonb_build_object(
          'open_milestones', count(*),
          'escrowed_milestones', count(*) filter (where milestone.escrowed),
          'due_in_window', count(*) filter (where milestone.due_in_window and milestone.status <> 'draft'),
          'undated', count(*) filter (where milestone.due_at is null),
          'open_value_minor', coalesce(sum(milestone.amount_minor), 0),
          'contracts', count(distinct milestone.contract_id)
        )
      ) as line
    from open_milestones milestone
    group by milestone.currency
  ),
  hourly as (
    select contract.id, contract.currency, contract.hourly_rate_minor,
      coalesce(job.weekly_hours, 0)::numeric as limit_hours,
      coalesce((
        select sum(entry.minutes) from public.work_diary_entries entry
        where entry.contract_id = contract.id and entry.billable and entry.status <> 'void'
          and entry.work_date > (as_of at time zone 'UTC')::date - 28
          and entry.work_date <= (as_of at time zone 'UTC')::date
      ), 0)::numeric / 60.0 / 4.0 as average_hours
    from live_contracts contract
    left join public.jobs job on job.id = contract.job_id
    where contract.contract_type = 'hourly' and contract.hourly_rate_minor is not null
  ),
  hourly_lines as (
    select hourly.currency,
      jsonb_build_object(
        'key', 'hourly', 'currency', hourly.currency,
        'low_minor', floor(coalesce(sum(hourly.average_hours * hourly.hourly_rate_minor), 0) * (p_horizon_days / 7.0) * bps / 10000.0 * 0.5)::bigint,
        'expected_minor', floor(coalesce(sum(hourly.average_hours * hourly.hourly_rate_minor), 0) * (p_horizon_days / 7.0) * bps / 10000.0)::bigint,
        'high_minor', floor(coalesce(sum(greatest(hourly.limit_hours, hourly.average_hours) * hourly.hourly_rate_minor), 0) * (p_horizon_days / 7.0) * bps / 10000.0)::bigint,
        'inputs', jsonb_build_object(
          'contracts', count(*),
          'average_weekly_hours', round(coalesce(sum(hourly.average_hours), 0), 1),
          'weekly_limit_hours', round(coalesce(sum(hourly.limit_hours), 0), 1),
          'weeks', round(p_horizon_days / 7.0, 1),
          'fee_basis_points', bps
        )
      ) as line
    from hourly
    group by hourly.currency
  ),
  active_freelancers as (
    select person.id
    from public.profiles person
    where person.role = 'freelancer' and person.account_status = 'active'
      and (include_demo or not person.is_demo)
      and (
        person.last_seen_at >= as_of - interval '90 days'
        or exists (select 1 from public.proposals proposal where proposal.freelancer_user_id = person.id and coalesce(proposal.submitted_at, proposal.updated_at) >= as_of - interval '90 days')
        or exists (select 1 from public.contracts contract where contract.freelancer_user_id = person.id and contract.status = 'active')
        or exists (select 1 from public.gospark_ledger entry where entry.user_id = person.id and entry.created_at >= as_of - interval '90 days')
      )
  ),
  spark_sales as (
    select event.currency, sum(event.income_minor)::numeric as sales_minor, count(distinct event.freelancer_user_id) as buyers
    from public.finance_money_events(as_of - interval '90 days', as_of, include_demo) event
    where event.kind in ('gospark_sale', 'gospark_refund')
      and (currency_filter is null or event.currency = currency_filter)
    group by event.currency
  ),
  spark_currency as (
    select currency from spark_sales
    union select price.currency from public.finance_gospark_unit_price() price
    where currency_filter is null or price.currency = currency_filter
  ),
  spark_lines as (
    select spark.currency,
      jsonb_build_object(
        'key', 'gosparks', 'currency', spark.currency,
        'low_minor', floor(projected.expected * 0.75)::bigint,
        'expected_minor', floor(projected.expected)::bigint,
        'high_minor', floor(projected.expected * 1.25)::bigint,
        'inputs', jsonb_build_object(
          'trailing_90_day_sales_minor', coalesce(sales.sales_minor, 0),
          'buyers', coalesce(sales.buyers, 0),
          'active_freelancers', freelancers.active_count,
          'per_freelancer_daily_minor', case when freelancers.active_count > 0 then round(coalesce(sales.sales_minor, 0) / freelancers.active_count / 90.0, 4) else 0 end
        )
      ) as line
    from spark_currency spark
    left join spark_sales sales on sales.currency = spark.currency
    cross join (select count(*)::numeric as active_count from active_freelancers) freelancers
    cross join lateral (
      select case when freelancers.active_count > 0
        then coalesce(sales.sales_minor, 0) / freelancers.active_count / 90.0 * freelancers.active_count * p_horizon_days
        else 0 end as expected
    ) projected
  )
  select coalesce(jsonb_agg(line order by line ->> 'currency', line ->> 'key'), '[]'::jsonb)
  into lines
  from (
    select line from milestone_lines
    union all select line from hourly_lines
    union all select line from spark_lines
  ) all_lines;

  select coalesce(jsonb_agg(jsonb_build_object('currency', totals.currency, 'amount_minor', totals.amount_minor, 'occurrences', totals.occurrences) order by totals.currency), '[]'::jsonb)
  into expenses
  from (
    select occurrence.currency, sum(occurrence.amount_minor)::bigint as amount_minor, count(*) as occurrences
    from public.finance_expense_occurrences((as_of at time zone 'UTC')::date + 1, (window_end at time zone 'UTC')::date) occurrence
    where occurrence.is_recurring and (currency_filter is null or occurrence.currency = currency_filter)
    group by occurrence.currency
  ) totals;

  return jsonb_build_object(
    'as_of', as_of,
    'horizon_days', p_horizon_days,
    'window_end', window_end,
    'include_demo', include_demo,
    'fee_basis_points', bps,
    'minimum_fee_minor', coalesce((public.payment_setting('payments.minimum_platform_fee_minor') #>> '{}')::bigint, 100),
    'currencies', to_jsonb(public.finance_known_currencies()),
    'lines', lines,
    'recurring_expenses', expenses
  );
end;
$$;

-- Past income tab: month-by-month for up to 24 months, oldest first.
create or replace function public.admin_finance_monthly(
  p_months integer default 12,
  p_currency text default null,
  p_include_demo boolean default false,
  p_as_of date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  month_count integer := coalesce(p_months, 12);
  last_month date := date_trunc('month', coalesce(p_as_of, (now() at time zone 'UTC')::date)::timestamp)::date;
  first_month date;
  currency_filter text := nullif(upper(trim(coalesce(p_currency, ''))), '');
  include_demo boolean := coalesce(p_include_demo, false);
  result_rows jsonb;
begin
  perform public.require_admin_permission('finance.read', false);
  if month_count < 1 or month_count > 24 then
    raise exception 'Choose between 1 and 24 months' using errcode = '22023';
  end if;
  first_month := (last_month - make_interval(months => month_count - 1))::date;

  with month_list as (
    select month_start::date as month_start
    from generate_series(first_month::timestamp, last_month::timestamp, interval '1 month') month_start
  ),
  events as (
    select date_trunc('month', event.occurred_at at time zone 'UTC')::date as month_start, event.*
    from public.finance_money_events(public.finance_range_start(first_month), public.finance_range_start((last_month + interval '1 month')::date), include_demo) event
    where currency_filter is null or event.currency = currency_filter
  ),
  costs as (
    select date_trunc('month', cost.occurred_at at time zone 'UTC')::date as month_start, cost.currency, sum(cost.amount_minor)::bigint as amount_minor
    from public.finance_automatic_cost_events(public.finance_range_start(first_month), public.finance_range_start((last_month + interval '1 month')::date), include_demo) cost
    where currency_filter is null or cost.currency = currency_filter
    group by 1, 2
  ),
  manual as (
    select date_trunc('month', occurrence.occurred_on::timestamp)::date as month_start, occurrence.currency, sum(occurrence.amount_minor)::bigint as amount_minor
    from public.finance_expense_occurrences(first_month, ((last_month + interval '1 month')::date - 1)) occurrence
    where currency_filter is null or occurrence.currency = currency_filter
    group by 1, 2
  ),
  currencies as (
    select currency from events union select currency from costs union select currency from manual
    union select currency_filter where currency_filter is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'month', m.month_start,
    'currency', c.currency,
    'payment_fees_minor', coalesce((select sum(e.income_minor) from events e where e.month_start = m.month_start and e.currency = c.currency and e.kind in ('funding', 'release')), 0),
    'gospark_sales_minor', coalesce((select sum(e.income_minor) from events e where e.month_start = m.month_start and e.currency = c.currency and e.kind = 'gospark_sale'), 0),
    'other_minor', coalesce((select sum(e.income_minor) from events e where e.month_start = m.month_start and e.currency = c.currency and e.kind not in ('funding', 'release', 'gospark_sale')), 0),
    'net_income_minor', coalesce((select sum(e.income_minor) from events e where e.month_start = m.month_start and e.currency = c.currency), 0),
    'gmv_minor', coalesce((select sum(e.gmv_minor) from events e where e.month_start = m.month_start and e.currency = c.currency), 0),
    'refunds_minor', coalesce((select sum(e.refund_minor) from events e where e.month_start = m.month_start and e.currency = c.currency), 0),
    'expenses_minor', coalesce((select cost.amount_minor from costs cost where cost.month_start = m.month_start and cost.currency = c.currency), 0)
      + coalesce((select manual.amount_minor from manual where manual.month_start = m.month_start and manual.currency = c.currency), 0)
  ) order by c.currency, m.month_start), '[]'::jsonb)
  into result_rows
  from month_list m cross join currencies c;

  return jsonb_build_object(
    'months', month_count,
    'first_month', first_month,
    'last_month', last_month,
    'include_demo', include_demo,
    'currencies', to_jsonb(public.finance_known_currencies()),
    'rows', result_rows
  );
end;
$$;

-- Accounts in the financial sense:
--   company     - a client company (companies.id); spend of every member
--   client      - an individual client with no company membership, or the
--                 company-less contracts of any client
--   freelancer  - a freelancer (profiles.id)
create or replace function public.finance_account_directory(p_include_demo boolean)
returns table (
  account_type text,
  account_id uuid,
  name text,
  email text,
  is_demo boolean,
  created_at timestamptz,
  members integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select 'company', company.id, company.name, owner.email,
    (company.is_demo or coalesce(owner.is_demo, false)), company.created_at,
    (select count(*)::integer from public.company_members member where member.company_id = company.id and member.status in ('active', 'invited'))
  from public.companies company
  left join public.profiles owner on owner.id = company.owner_user_id
  where p_include_demo or not (company.is_demo or coalesce(owner.is_demo, false))
  union all
  select 'client', person.id, coalesce(nullif(person.display_name, ''), nullif(person.full_name, ''), person.email), person.email,
    person.is_demo, person.created_at, 1
  from public.profiles person
  where person.role = 'client'
    and (p_include_demo or not person.is_demo)
    and (
      not exists (select 1 from public.company_members member where member.user_id = person.id and member.status = 'active')
      or exists (select 1 from public.contracts contract where contract.client_user_id = person.id and contract.company_id is null)
    )
  union all
  select 'freelancer', person.id, coalesce(nullif(person.display_name, ''), nullif(person.full_name, ''), person.email), person.email,
    person.is_demo, person.created_at, 1
  from public.profiles person
  where person.role = 'freelancer'
    and (p_include_demo or not person.is_demo)
$$;

create or replace function public.admin_finance_accounts(
  p_kind text default 'all',
  p_query text default '',
  p_sort text default 'income',
  p_direction text default 'desc',
  p_limit integer default 25,
  p_offset integer default 0,
  p_from date default null,
  p_to date default null,
  p_currency text default 'USD',
  p_include_demo boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  kind text := coalesce(nullif(p_kind, ''), 'all');
  sort_key text := coalesce(nullif(p_sort, ''), 'income');
  descending boolean := lower(coalesce(p_direction, 'desc')) <> 'asc';
  search text := left(trim(coalesce(p_query, '')), 120);
  page_size integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  page_offset integer := greatest(coalesce(p_offset, 0), 0);
  range_from date := coalesce(p_from, (date_trunc('month', now() at time zone 'UTC'))::date);
  range_to date := coalesce(p_to, (now() at time zone 'UTC')::date);
  currency_code text := coalesce(nullif(upper(trim(coalesce(p_currency, ''))), ''), 'USD');
  include_demo boolean := coalesce(p_include_demo, false);
  result jsonb;
begin
  perform public.require_admin_permission('finance.read', false);
  perform public.finance_validate_range(range_from, range_to);
  if kind not in ('all', 'clients', 'company', 'client', 'freelancer') then
    raise exception 'Choose clients, freelancers or all accounts' using errcode = '22023';
  end if;
  if sort_key not in ('name', 'gmv', 'income', 'refunds', 'active_contracts', 'last_payment_at') then
    raise exception 'Choose a supported sort column' using errcode = '22023';
  end if;

  with directory as (
    select * from public.finance_account_directory(include_demo) account
    where (kind = 'all' or account.account_type = kind or (kind = 'clients' and account.account_type in ('company', 'client')))
      and (search = '' or account.name ilike '%' || search || '%' or coalesce(account.email, '') ilike '%' || search || '%' or account.account_id::text = search)
  ),
  events as (
    select * from public.finance_money_events(public.finance_range_start(range_from), public.finance_range_start(range_to + 1), include_demo) event
    where event.currency = currency_code
  ),
  per_company as (
    select event.company_id as account_id, sum(event.gmv_minor) as gmv, sum(event.income_minor) as income, sum(event.refund_minor) as refunds
    from events event where event.company_id is not null group by 1
  ),
  per_client as (
    select event.client_user_id as account_id, sum(event.gmv_minor) as gmv, sum(event.income_minor) as income, sum(event.refund_minor) as refunds
    from events event where event.company_id is null and event.client_user_id is not null group by 1
  ),
  per_freelancer as (
    select event.freelancer_user_id as account_id, sum(event.released_minor) as gmv, sum(event.income_minor) as income, sum(event.refund_minor) as refunds
    from events event where event.freelancer_user_id is not null group by 1
  ),
  enriched as (
    select directory.*,
      coalesce(case directory.account_type when 'company' then company.gmv when 'client' then client.gmv else freelancer.gmv end, 0)::bigint as gmv_minor,
      coalesce(case directory.account_type when 'company' then company.income when 'client' then client.income else freelancer.income end, 0)::bigint as income_minor,
      coalesce(case directory.account_type when 'company' then company.refunds when 'client' then client.refunds else freelancer.refunds end, 0)::bigint as refunds_minor,
      (select count(*)::integer from public.contracts contract
        where contract.status = 'active' and contract.currency = currency_code
          and case directory.account_type
            when 'company' then contract.company_id = directory.account_id
            when 'client' then contract.client_user_id = directory.account_id and contract.company_id is null
            else contract.freelancer_user_id = directory.account_id end) as active_contracts,
      (select max(coalesce(tx.processed_at, tx.created_at)) from public.payment_transactions tx
        join public.contracts contract on contract.id = tx.contract_id
        where tx.status = 'succeeded' and tx.transaction_type in ('funding', 'release', 'refund')
          and case directory.account_type
            when 'company' then contract.company_id = directory.account_id
            when 'client' then contract.client_user_id = directory.account_id and contract.company_id is null
            else contract.freelancer_user_id = directory.account_id end) as last_payment_at
    from directory
    left join per_company company on directory.account_type = 'company' and company.account_id = directory.account_id
    left join per_client client on directory.account_type = 'client' and client.account_id = directory.account_id
    left join per_freelancer freelancer on directory.account_type = 'freelancer' and freelancer.account_id = directory.account_id
  ),
  ordered as (
    select enriched.*,
      row_number() over (order by
        case when not descending and sort_key = 'name' then lower(enriched.name) end asc,
        case when descending and sort_key = 'name' then lower(enriched.name) end desc,
        case when not descending and sort_key = 'gmv' then enriched.gmv_minor end asc,
        case when descending and sort_key = 'gmv' then enriched.gmv_minor end desc,
        case when not descending and sort_key = 'income' then enriched.income_minor end asc,
        case when descending and sort_key = 'income' then enriched.income_minor end desc,
        case when not descending and sort_key = 'refunds' then enriched.refunds_minor end asc,
        case when descending and sort_key = 'refunds' then enriched.refunds_minor end desc,
        case when not descending and sort_key = 'active_contracts' then enriched.active_contracts end asc,
        case when descending and sort_key = 'active_contracts' then enriched.active_contracts end desc,
        case when not descending and sort_key = 'last_payment_at' then enriched.last_payment_at end asc nulls first,
        case when descending and sort_key = 'last_payment_at' then enriched.last_payment_at end desc nulls last,
        lower(enriched.name), enriched.account_id
      ) as position,
      count(*) over () as total_count
    from enriched
  )
  select jsonb_build_object(
    'total', coalesce(max(ordered.total_count), 0),
    'currency', currency_code,
    'range', jsonb_build_object('from', range_from, 'to', range_to),
    'include_demo', include_demo,
    'currencies', to_jsonb(public.finance_known_currencies()),
    'totals', jsonb_build_object(
      'gmv_minor', coalesce(sum(ordered.gmv_minor) filter (where ordered.account_type <> 'freelancer'), 0),
      'income_minor', coalesce(sum(ordered.income_minor) filter (where ordered.account_type <> 'freelancer'), 0)
    ),
    'rows', coalesce(jsonb_agg(jsonb_build_object(
      'account_type', ordered.account_type, 'account_id', ordered.account_id, 'name', ordered.name,
      'email', ordered.email, 'is_demo', ordered.is_demo, 'members', ordered.members,
      'gmv_minor', ordered.gmv_minor, 'income_minor', ordered.income_minor, 'refunds_minor', ordered.refunds_minor,
      'active_contracts', ordered.active_contracts, 'last_payment_at', ordered.last_payment_at
    ) order by ordered.position) filter (where ordered.position > page_offset and ordered.position <= page_offset + page_size), '[]'::jsonb)
  )
  into result
  from ordered;
  return result;
end;
$$;

-- Account detail: totals, 12-month history and a per-member (per-user)
-- breakdown. The account's own events are always included even when it is a
-- demo account, because the administrator opened it explicitly.
create or replace function public.admin_finance_account_detail(
  p_account_type text,
  p_account_id uuid,
  p_from date default null,
  p_to date default null,
  p_currency text default 'USD'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  range_from date := coalesce(p_from, (date_trunc('month', now() at time zone 'UTC'))::date);
  range_to date := coalesce(p_to, (now() at time zone 'UTC')::date);
  currency_code text := coalesce(nullif(upper(trim(coalesce(p_currency, ''))), ''), 'USD');
  history_from date;
  history_to date;
  account jsonb;
  member_ids uuid[];
  result jsonb;
begin
  perform public.require_admin_permission('finance.read', false);
  perform public.finance_validate_range(range_from, range_to);
  if p_account_type not in ('company', 'client', 'freelancer') or p_account_id is null then
    raise exception 'Choose a company, client or freelancer account' using errcode = '22023';
  end if;
  history_to := ((date_trunc('month', range_to::timestamp) + interval '1 month')::date - 1);
  history_from := (date_trunc('month', range_to::timestamp) - interval '11 months')::date;

  select to_jsonb(directory) into account
  from public.finance_account_directory(true) directory
  where directory.account_type = p_account_type and directory.account_id = p_account_id;
  if account is null then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;

  if p_account_type = 'company' then
    select array_agg(distinct user_id) into member_ids from (
      select member.user_id from public.company_members member where member.company_id = p_account_id and member.status <> 'removed'
      union select contract.client_user_id from public.contracts contract where contract.company_id = p_account_id
      union select job.client_user_id from public.jobs job where job.company_id = p_account_id
    ) ids;
  else
    member_ids := array[p_account_id];
  end if;

  with account_events as (
    select event.*,
      case when p_account_type = 'freelancer' then event.freelancer_user_id else event.client_user_id end as member_id
    from public.finance_money_events(
      public.finance_range_start(least(range_from, history_from)),
      public.finance_range_start(greatest(range_to, history_to) + 1),
      true
    ) event
    where event.currency = currency_code
      and case p_account_type
        when 'company' then event.company_id = p_account_id
        when 'client' then event.client_user_id = p_account_id and event.company_id is null
        else event.freelancer_user_id = p_account_id end
  ),
  in_range as (
    select * from account_events event
    where event.occurred_at >= public.finance_range_start(range_from) and event.occurred_at < public.finance_range_start(range_to + 1)
  ),
  month_list as (
    select month_start::date as month_start
    from generate_series(history_from::timestamp, date_trunc('month', range_to::timestamp), interval '1 month') month_start
  ),
  account_contracts as (
    select contract.* from public.contracts contract
    where case p_account_type
      when 'company' then contract.company_id = p_account_id
      when 'client' then contract.client_user_id = p_account_id and contract.company_id is null
      else contract.freelancer_user_id = p_account_id end
  )
  select jsonb_build_object(
    'account', account,
    'currency', currency_code,
    'range', jsonb_build_object('from', range_from, 'to', range_to),
    'currencies', to_jsonb(public.finance_known_currencies()),
    'totals', jsonb_build_object(
      'gmv_minor', coalesce((select sum(e.gmv_minor) from in_range e), 0),
      'released_minor', coalesce((select sum(e.released_minor) from in_range e), 0),
      'income_minor', coalesce((select sum(e.income_minor) from in_range e), 0),
      'refunds_minor', coalesce((select sum(e.refund_minor) from in_range e), 0),
      'gospark_sales_minor', coalesce((select sum(e.income_minor) from in_range e where e.kind in ('gospark_sale', 'gospark_refund')), 0),
      'contracts', (select count(*) from account_contracts),
      'active_contracts', (select count(*) from account_contracts where status = 'active'),
      'last_payment_at', (select max(e.occurred_at) from account_events e where e.kind in ('funding', 'release', 'refund', 'gospark_sale'))
    ),
    'months', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'month', m.month_start,
        'gmv_minor', coalesce((select sum(e.gmv_minor) from account_events e where date_trunc('month', e.occurred_at at time zone 'UTC')::date = m.month_start), 0),
        'released_minor', coalesce((select sum(e.released_minor) from account_events e where date_trunc('month', e.occurred_at at time zone 'UTC')::date = m.month_start), 0),
        'income_minor', coalesce((select sum(e.income_minor) from account_events e where date_trunc('month', e.occurred_at at time zone 'UTC')::date = m.month_start), 0),
        'refunds_minor', coalesce((select sum(e.refund_minor) from account_events e where date_trunc('month', e.occurred_at at time zone 'UTC')::date = m.month_start), 0)
      ) order by m.month_start), '[]'::jsonb)
      from month_list m
    ),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', person.id,
        'name', coalesce(nullif(person.display_name, ''), nullif(person.full_name, ''), person.email),
        'email', person.email,
        'is_demo', person.is_demo,
        'role', coalesce(
          (select member.role from public.company_members member where member.company_id = p_account_id and member.user_id = person.id),
          case when p_account_type = 'company' then 'former member' else p_account_type end
        ),
        'status', coalesce(
          (select member.status from public.company_members member where member.company_id = p_account_id and member.user_id = person.id),
          person.account_status
        ),
        'jobs_posted', case when p_account_type = 'freelancer' then 0 else (
          select count(*) from public.jobs job
          where job.client_user_id = person.id
            and case when p_account_type = 'company' then job.company_id = p_account_id else job.company_id is null end
            and job.created_at >= public.finance_range_start(range_from) and job.created_at < public.finance_range_start(range_to + 1)
        ) end,
        'contracts', (select count(*) from account_contracts contract
          where (case when p_account_type = 'freelancer' then contract.freelancer_user_id else contract.client_user_id end) = person.id),
        'active_contracts', (select count(*) from account_contracts contract
          where contract.status = 'active'
            and (case when p_account_type = 'freelancer' then contract.freelancer_user_id else contract.client_user_id end) = person.id),
        'spend_minor', coalesce((select sum(case when p_account_type = 'freelancer' then e.released_minor else e.gmv_minor end) from in_range e where e.member_id = person.id), 0),
        'fees_minor', coalesce((select sum(e.income_minor) from in_range e where e.member_id = person.id), 0),
        'refunds_minor', coalesce((select sum(e.refund_minor) from in_range e where e.member_id = person.id), 0),
        'months', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'month', m.month_start,
            'spend_minor', coalesce((select sum(case when p_account_type = 'freelancer' then e.released_minor else e.gmv_minor end) from account_events e where e.member_id = person.id and date_trunc('month', e.occurred_at at time zone 'UTC')::date = m.month_start), 0),
            'fees_minor', coalesce((select sum(e.income_minor) from account_events e where e.member_id = person.id and date_trunc('month', e.occurred_at at time zone 'UTC')::date = m.month_start), 0)
          ) order by m.month_start), '[]'::jsonb)
          from month_list m
        )
      ) order by lower(coalesce(nullif(person.display_name, ''), nullif(person.full_name, ''), person.email))), '[]'::jsonb)
      from public.profiles person
      where person.id = any(member_ids)
    )
  ) into result;
  return result;
end;
$$;

-- CSV export: the same payload as the tab, gated by finance.export and
-- recorded in the audit log.
create or replace function public.admin_finance_export(p_tab text, p_params jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  params jsonb := coalesce(p_params, '{}'::jsonb);
  payload jsonb;
  from_date date := nullif(params ->> 'from', '')::date;
  to_date date := nullif(params ->> 'to', '')::date;
  currency_code text := nullif(params ->> 'currency', '');
  include_demo boolean := coalesce((params ->> 'include_demo')::boolean, false);
begin
  perform public.require_admin_permission('finance.read', false);
  perform public.require_admin_permission('finance.export', false);
  if jsonb_typeof(params) <> 'object' then
    raise exception 'Export parameters must be an object' using errcode = '22023';
  end if;

  payload := case p_tab
    when 'income' then public.admin_finance_summary(from_date, to_date, currency_code, include_demo, coalesce(params ->> 'granularity', 'day'))
    when 'expenses' then public.admin_finance_expenses(from_date, to_date, currency_code, include_demo)
    when 'projection' then public.admin_finance_projection(coalesce((params ->> 'horizon')::integer, 30), currency_code, include_demo, null)
    when 'history' then public.admin_finance_monthly(coalesce((params ->> 'months')::integer, 12), currency_code, include_demo, null)
    when 'accounts' then public.admin_finance_accounts(coalesce(params ->> 'kind', 'all'), coalesce(params ->> 'q', ''), coalesce(params ->> 'sort', 'income'), coalesce(params ->> 'dir', 'desc'), 100, 0, from_date, to_date, coalesce(currency_code, 'USD'), include_demo)
    when 'account' then public.admin_finance_account_detail(params ->> 'account_type', nullif(params ->> 'account_id', '')::uuid, from_date, to_date, coalesce(currency_code, 'USD'))
    else null
  end;
  if payload is null then
    raise exception 'Choose a financial report to export' using errcode = '22023';
  end if;

  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, context)
  values (
    auth.uid(), 'finance.report_exported', 'finance_reports', null,
    jsonb_build_object('tab', p_tab, 'from', from_date, 'to', to_date, 'currency', currency_code, 'include_demo', include_demo)
  );
  return payload;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function public.finance_platform_fee_minor(bigint) from public, anon, authenticated;
revoke all on function public.finance_fee_basis_points() from public, anon, authenticated;
revoke all on function public.finance_money_events(timestamptz, timestamptz, boolean) from public, anon, authenticated;
revoke all on function public.finance_gospark_unit_price() from public, anon, authenticated;
revoke all on function public.finance_automatic_cost_events(timestamptz, timestamptz, boolean) from public, anon, authenticated;
revoke all on function public.finance_expense_occurrences(date, date) from public, anon, authenticated;
revoke all on function public.finance_range_start(date) from public, anon, authenticated;
revoke all on function public.finance_validate_range(date, date) from public, anon, authenticated;
revoke all on function public.finance_known_currencies() from public, anon, authenticated;
revoke all on function public.finance_income_totals(timestamptz, timestamptz, text, boolean) from public, anon, authenticated;
revoke all on function public.finance_expense_totals(date, date, text, boolean) from public, anon, authenticated;
revoke all on function public.finance_account_directory(boolean) from public, anon, authenticated;

revoke all on function public.admin_finance_summary(date, date, text, boolean, text) from public, anon, authenticated;
revoke all on function public.admin_finance_expenses(date, date, text, boolean) from public, anon, authenticated;
revoke all on function public.admin_finance_projection(integer, text, boolean, timestamptz) from public, anon, authenticated;
revoke all on function public.admin_finance_monthly(integer, text, boolean, date) from public, anon, authenticated;
revoke all on function public.admin_finance_accounts(text, text, text, text, integer, integer, date, date, text, boolean) from public, anon, authenticated;
revoke all on function public.admin_finance_account_detail(text, uuid, date, date, text) from public, anon, authenticated;
revoke all on function public.admin_finance_export(text, jsonb) from public, anon, authenticated;

grant execute on function public.admin_finance_summary(date, date, text, boolean, text) to authenticated;
grant execute on function public.admin_finance_expenses(date, date, text, boolean) to authenticated;
grant execute on function public.admin_finance_projection(integer, text, boolean, timestamptz) to authenticated;
grant execute on function public.admin_finance_monthly(integer, text, boolean, date) to authenticated;
grant execute on function public.admin_finance_accounts(text, text, text, text, integer, integer, date, date, text, boolean) to authenticated;
grant execute on function public.admin_finance_account_detail(text, uuid, date, date, text) to authenticated;
grant execute on function public.admin_finance_export(text, jsonb) to authenticated;
