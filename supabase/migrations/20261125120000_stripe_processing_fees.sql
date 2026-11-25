-- Stripe card-processing fees as real, automatic Financials costs.
--
-- What it does
--   * The stripe-webhook Edge Function retrieves the Stripe balance
--     transaction behind each succeeded charge (and each refund / dispute
--     balance movement) and calls record_stripe_processing_fee (service role
--     only).
--   * The fee, net amount, settlement currency and balance transaction id are
--     stored on the payment record (payment_transactions for milestone
--     funding and refunds, gospark_purchases for GoSpark packs).
--   * One automatic finance_expenses row is written per balance transaction
--     (category payment_processing, vendor Stripe). The balance transaction id
--     is UNIQUE, so webhook retries and the several events Stripe sends for
--     one payment (payment_intent.succeeded, checkout.session.completed,
--     charge.succeeded, charge.updated) never double count.
--   * Refunds: Stripe usually keeps its fee when a charge is refunded (refund
--     balance transaction fee = 0, nothing is recorded). When Stripe does
--     return part of the fee, the refund balance transaction carries a
--     negative fee and is recorded as a negative (credit) row, reducing
--     costs on the refund date. Dispute balance transactions are handled the
--     same way: the dispute fee is a cost, a reinstated fee is a credit.
--   * The fee is in the currency Stripe settled in (balance transaction
--     currency), which can differ from the payment currency. Reports never
--     add across currencies.
--   * Reporting: automatic rows (source <> 'manual') feed the
--     "Payment processing fees" automatic cost line only. They are excluded
--     from manual expense occurrences, the editable expense records and the
--     manual save/delete RPCs, so nothing is counted twice and nobody can
--     edit a provider-recorded fee.
--
-- Re-runnable: every statement is idempotent.

-- ---------------------------------------------------------------------------
-- Payment records: fee, net, settlement currency, balance transaction id
-- ---------------------------------------------------------------------------
alter table public.payment_transactions
  add column if not exists stripe_balance_transaction_id text,
  add column if not exists stripe_fee_minor bigint,
  add column if not exists stripe_net_minor bigint,
  add column if not exists stripe_fee_currency text,
  add column if not exists stripe_fee_recorded_at timestamptz;

alter table public.gospark_purchases
  add column if not exists stripe_balance_transaction_id text,
  add column if not exists stripe_fee_minor bigint,
  add column if not exists stripe_net_minor bigint,
  add column if not exists stripe_fee_currency text,
  add column if not exists stripe_fee_recorded_at timestamptz;

alter table public.payment_transactions drop constraint if exists payment_transactions_stripe_fee_shape_check;
alter table public.payment_transactions add constraint payment_transactions_stripe_fee_shape_check check (
  (stripe_balance_transaction_id is null and stripe_fee_minor is null and stripe_net_minor is null and stripe_fee_currency is null)
  or (
    stripe_balance_transaction_id ~ '^txn_[A-Za-z0-9]{1,250}$'
    and stripe_fee_minor is not null and abs(stripe_fee_minor) <= 100000000000
    and stripe_net_minor is not null
    and stripe_fee_currency ~ '^[A-Z]{3}$'
  )
);
alter table public.gospark_purchases drop constraint if exists gospark_purchases_stripe_fee_shape_check;
alter table public.gospark_purchases add constraint gospark_purchases_stripe_fee_shape_check check (
  (stripe_balance_transaction_id is null and stripe_fee_minor is null and stripe_net_minor is null and stripe_fee_currency is null)
  or (
    stripe_balance_transaction_id ~ '^txn_[A-Za-z0-9]{1,250}$'
    and stripe_fee_minor is not null and abs(stripe_fee_minor) <= 100000000000
    and stripe_net_minor is not null
    and stripe_fee_currency ~ '^[A-Z]{3}$'
  )
);

create unique index if not exists payment_transactions_balance_transaction_unique
  on public.payment_transactions (stripe_balance_transaction_id)
  where stripe_balance_transaction_id is not null;
create unique index if not exists gospark_purchases_balance_transaction_unique
  on public.gospark_purchases (stripe_balance_transaction_id)
  where stripe_balance_transaction_id is not null;
-- Lookups the fee recorder uses.
create index if not exists payment_transactions_charge_idx
  on public.payment_transactions (stripe_charge_id)
  where stripe_charge_id is not null;
create index if not exists gospark_purchases_payment_intent_idx
  on public.gospark_purchases (stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

-- ---------------------------------------------------------------------------
-- finance_expenses: automatic provider rows next to manual expenses
-- ---------------------------------------------------------------------------
alter table public.finance_expenses
  add column if not exists source text not null default 'manual',
  add column if not exists stripe_balance_transaction_id text,
  add column if not exists payment_transaction_id uuid references public.payment_transactions(id) on delete set null,
  add column if not exists gospark_purchase_id uuid references public.gospark_purchases(id) on delete set null,
  add column if not exists related_user_id uuid references auth.users(id) on delete set null,
  add column if not exists occurred_at timestamptz,
  add column if not exists provider_data jsonb not null default '{}'::jsonb;

alter table public.finance_expenses drop constraint if exists finance_expenses_category_check;
alter table public.finance_expenses add constraint finance_expenses_category_check check (category in (
  'hosting', 'software', 'salaries', 'marketing', 'legal', 'payment_fees', 'other', 'payment_processing'
));

alter table public.finance_expenses drop constraint if exists finance_expenses_source_check;
alter table public.finance_expenses add constraint finance_expenses_source_check check (
  source in ('manual', 'stripe_charge', 'stripe_refund', 'stripe_dispute')
);

-- Manual rows stay exactly as before; automatic rows are always a Stripe
-- balance transaction, never recurring, and use their own category.
alter table public.finance_expenses drop constraint if exists finance_expenses_source_shape_check;
alter table public.finance_expenses add constraint finance_expenses_source_shape_check check (
  (source = 'manual' and stripe_balance_transaction_id is null and category <> 'payment_processing')
  or (
    source <> 'manual'
    and stripe_balance_transaction_id ~ '^txn_[A-Za-z0-9]{1,250}$'
    and category = 'payment_processing'
    and not is_recurring
    and occurred_at is not null
  )
);

-- Manual amounts must be positive. A refund or dispute can return a Stripe
-- fee, which is recorded as a negative (credit) automatic row.
alter table public.finance_expenses drop constraint if exists finance_expenses_amount_check;
alter table public.finance_expenses add constraint finance_expenses_amount_check check (
  amount_minor <> 0
  and abs(amount_minor) <= 100000000000
  and (amount_minor > 0 or source in ('stripe_refund', 'stripe_dispute'))
);

alter table public.finance_expenses drop constraint if exists finance_expenses_provider_data_check;
alter table public.finance_expenses add constraint finance_expenses_provider_data_check check (
  jsonb_typeof(provider_data) = 'object'
);

-- One expense per Stripe balance transaction: retries can never double count.
create unique index if not exists finance_expenses_stripe_balance_transaction_key
  on public.finance_expenses (stripe_balance_transaction_id);
create index if not exists finance_expenses_automatic_occurred_idx
  on public.finance_expenses (occurred_at)
  where source <> 'manual' and deleted_at is null;

comment on column public.finance_expenses.source is
  'manual = entered by a finance administrator; stripe_* = recorded automatically from a Stripe balance transaction by the payment webhook (read-only).';
comment on column public.finance_expenses.stripe_balance_transaction_id is
  'Stripe balance transaction (txn_...) an automatic row was recorded from. Unique, so webhook retries never double count.';

-- ---------------------------------------------------------------------------
-- Service-role recorder called by the stripe-webhook Edge Function
-- ---------------------------------------------------------------------------
-- p_record keys (all from Stripe, normalised by _shared/stripe-fees.ts):
--   source                    charge | refund | dispute
--   balance_transaction_id    txn_...
--   fee_minor, net_minor, amount_minor   balance transaction values (signed)
--   currency                  balance transaction (settlement) currency
--   occurred_at               balance transaction created time (ISO)
--   payment_intent_id, charge_id, refund_id, dispute_id   (optional)
--   workora_transaction_id, gospark_purchase_id           (optional metadata)
--   fee_details               array of {type, amount, currency, description}
--   exchange_rate             (optional)
create or replace function public.record_stripe_processing_fee(p_record jsonb, p_livemode boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  fee_source text := coalesce(p_record ->> 'source', '');
  balance_id text := coalesce(p_record ->> 'balance_transaction_id', '');
  fee_minor bigint;
  net_minor bigint;
  gross_minor bigint;
  fee_currency text := upper(coalesce(p_record ->> 'currency', ''));
  event_time timestamptz;
  payment_intent text := nullif(p_record ->> 'payment_intent_id', '');
  charge_ref text := nullif(p_record ->> 'charge_id', '');
  refund_ref text := nullif(p_record ->> 'refund_id', '');
  dispute_ref text := nullif(p_record ->> 'dispute_id', '');
  metadata_transaction_id uuid;
  metadata_purchase_id uuid;
  transaction_record public.payment_transactions%rowtype;
  purchase_record public.gospark_purchases%rowtype;
  linked_transaction_id uuid;
  linked_purchase_id uuid;
  linked_user_id uuid;
  payment_updated boolean := false;
  inserted_id uuid;
  label text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the payment service can record Stripe fees' using errcode = '42501';
  end if;
  perform public.payment_require_test_mode();
  if p_livemode is true then
    raise exception 'Live Stripe events are disabled' using errcode = '42501';
  end if;
  if p_record is null or jsonb_typeof(p_record) <> 'object' then
    raise exception 'Fee record must be a JSON object' using errcode = '22023';
  end if;
  if fee_source not in ('charge', 'refund', 'dispute') then
    raise exception 'Unknown Stripe fee source' using errcode = '22023';
  end if;
  if balance_id !~ '^txn_[A-Za-z0-9]{1,250}$' then
    raise exception 'Invalid Stripe balance transaction identifier' using errcode = '22023';
  end if;
  if coalesce(p_record ->> 'fee_minor', '') !~ '^-?[0-9]{1,12}$'
    or coalesce(p_record ->> 'net_minor', '') !~ '^-?[0-9]{1,15}$'
    or coalesce(p_record ->> 'amount_minor', '') !~ '^-?[0-9]{1,15}$' then
    raise exception 'Stripe fee amounts must be integer minor units' using errcode = '22023';
  end if;
  fee_minor := (p_record ->> 'fee_minor')::bigint;
  net_minor := (p_record ->> 'net_minor')::bigint;
  gross_minor := (p_record ->> 'amount_minor')::bigint;
  if abs(fee_minor) > 100000000000 then
    raise exception 'Stripe fee is out of range' using errcode = '22023';
  end if;
  if fee_source = 'charge' and fee_minor < 0 then
    raise exception 'A charge fee cannot be negative' using errcode = '22023';
  end if;
  if fee_currency !~ '^[A-Z]{3}$' then
    raise exception 'Invalid Stripe fee currency' using errcode = '22023';
  end if;
  begin
    event_time := coalesce(nullif(p_record ->> 'occurred_at', '')::timestamptz, now());
  exception when others then
    raise exception 'Invalid Stripe balance transaction time' using errcode = '22023';
  end;
  begin
    metadata_transaction_id := nullif(p_record ->> 'workora_transaction_id', '')::uuid;
    metadata_purchase_id := nullif(p_record ->> 'gospark_purchase_id', '')::uuid;
  exception when others then
    raise exception 'Invalid GoWorkora payment reference' using errcode = '22023';
  end;

  -- Find the GoWorkora payment this balance transaction belongs to. Stripe
  -- identifiers win; metadata ids are only trusted when they do not point at
  -- a different Stripe payment.
  if fee_source = 'refund' and refund_ref is not null then
    select * into transaction_record from public.payment_transactions
    where stripe_refund_id = refund_ref and transaction_type = 'refund' for update;
  end if;
  if transaction_record.id is null and payment_intent is not null then
    select * into transaction_record from public.payment_transactions
    where stripe_payment_intent_id = payment_intent and transaction_type = 'funding' for update;
  end if;
  if transaction_record.id is null and charge_ref is not null then
    select * into transaction_record from public.payment_transactions
    where stripe_charge_id = charge_ref and transaction_type = 'funding' for update;
  end if;
  if transaction_record.id is null and metadata_transaction_id is not null and fee_source = 'charge' then
    select * into transaction_record from public.payment_transactions
    where id = metadata_transaction_id and transaction_type = 'funding'
      and (stripe_payment_intent_id is null or stripe_payment_intent_id = payment_intent)
    for update;
  end if;

  if transaction_record.id is null then
    if payment_intent is not null then
      select * into purchase_record from public.gospark_purchases
      where stripe_payment_intent_id = payment_intent for update;
    end if;
    if purchase_record.id is null and metadata_purchase_id is not null then
      select * into purchase_record from public.gospark_purchases
      where id = metadata_purchase_id
        and (stripe_payment_intent_id is null or stripe_payment_intent_id = payment_intent)
      for update;
    end if;
  end if;

  if transaction_record.id is null and purchase_record.id is null then
    -- Not a GoWorkora payment (or not known yet). Record nothing; a later
    -- event for the same charge will fill it in.
    return jsonb_build_object('recorded', false, 'reason', 'payment_not_found');
  end if;

  if transaction_record.id is not null then
    linked_transaction_id := transaction_record.id;
    linked_user_id := case when transaction_record.transaction_type = 'refund'
      then transaction_record.payee_user_id else transaction_record.payer_user_id end;
    -- Store the fee on the record the balance transaction describes: the
    -- funding charge, or the refund. Never overwrite a different balance
    -- transaction (disputes only produce an expense row).
    if (fee_source = 'charge' and transaction_record.transaction_type = 'funding')
      or (fee_source = 'refund' and transaction_record.transaction_type = 'refund') then
      update public.payment_transactions
      set stripe_balance_transaction_id = balance_id,
          stripe_fee_minor = fee_minor,
          stripe_net_minor = net_minor,
          stripe_fee_currency = fee_currency,
          stripe_fee_recorded_at = coalesce(stripe_fee_recorded_at, now()),
          stripe_charge_id = coalesce(stripe_charge_id, charge_ref)
      where id = transaction_record.id
        and (stripe_balance_transaction_id is null or stripe_balance_transaction_id = balance_id);
      payment_updated := found;
    end if;
    label := case transaction_record.transaction_type when 'refund' then 'milestone refund' else 'milestone funding' end;
  else
    linked_purchase_id := purchase_record.id;
    linked_user_id := purchase_record.user_id;
    if fee_source = 'charge' then
      update public.gospark_purchases
      set stripe_balance_transaction_id = balance_id,
          stripe_fee_minor = fee_minor,
          stripe_net_minor = net_minor,
          stripe_fee_currency = fee_currency,
          stripe_fee_recorded_at = coalesce(stripe_fee_recorded_at, now())
      where id = purchase_record.id
        and (stripe_balance_transaction_id is null or stripe_balance_transaction_id = balance_id);
      payment_updated := found;
    end if;
    label := 'GoSpark purchase';
  end if;

  if fee_minor = 0 then
    return jsonb_build_object('recorded', false, 'reason', 'no_fee', 'payment_updated', payment_updated);
  end if;

  insert into public.finance_expenses (
    expense_date, category, vendor, description, amount_minor, currency,
    is_recurring, source, stripe_balance_transaction_id, payment_transaction_id,
    gospark_purchase_id, related_user_id, occurred_at, provider_data
  ) values (
    (event_time at time zone 'UTC')::date,
    'payment_processing',
    'Stripe',
    case fee_source
      when 'charge' then 'Card processing fee on ' || label
      when 'refund' then case when fee_minor < 0 then 'Stripe fee returned on ' else 'Stripe fee on ' end || label
      else case when fee_minor < 0 then 'Dispute fee returned on ' else 'Dispute fee on ' end || label
    end,
    fee_minor,
    fee_currency,
    false,
    'stripe_' || fee_source,
    balance_id,
    linked_transaction_id,
    linked_purchase_id,
    linked_user_id,
    event_time,
    jsonb_strip_nulls(jsonb_build_object(
      'net_minor', net_minor,
      'amount_minor', gross_minor,
      'payment_intent_id', payment_intent,
      'charge_id', charge_ref,
      'refund_id', refund_ref,
      'dispute_id', dispute_ref,
      'exchange_rate', p_record -> 'exchange_rate',
      'fee_details', case when jsonb_typeof(p_record -> 'fee_details') = 'array' then p_record -> 'fee_details' end
    ))
  )
  on conflict (stripe_balance_transaction_id) do nothing
  returning id into inserted_id;

  return jsonb_build_object(
    'recorded', inserted_id is not null,
    'duplicate', inserted_id is null,
    'expense_id', inserted_id,
    'payment_updated', payment_updated
  );
end;
$$;

revoke all on function public.record_stripe_processing_fee(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.record_stripe_processing_fee(jsonb, boolean) to service_role;

comment on function public.record_stripe_processing_fee(jsonb, boolean) is
  'Service role only. Stores a Stripe balance transaction fee on the GoWorkora payment record and records one automatic payment_processing expense per balance transaction (idempotent).';

-- ---------------------------------------------------------------------------
-- Reporting: automatic fees come from finance_expenses automatic rows only
-- ---------------------------------------------------------------------------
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
  -- Stripe processing fees recorded by the payment webhook, one row per
  -- Stripe balance transaction, in the currency Stripe settled in. Fees
  -- returned on refunds/disputes are negative rows. quantity counts charges.
  select expense.occurred_at, expense.currency, 'processing_fees', expense.amount_minor,
    case when expense.source = 'stripe_charge' then 1 else 0 end::bigint, expense.related_user_id
  from public.finance_expenses expense
  left join public.profiles person on person.id = expense.related_user_id
  where expense.source <> 'manual' and expense.deleted_at is null
    and expense.occurred_at >= p_from and expense.occurred_at < p_to
    and (p_include_demo or not coalesce(person.is_demo, false))
$$;

-- Manual expenses only (automatic Stripe rows are reported above).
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
  where expense.deleted_at is null and expense.source = 'manual' and not expense.is_recurring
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
  where expense.deleted_at is null and expense.source = 'manual' and expense.is_recurring
    and expense.expense_date <= p_to
    and (expense.recurring_end_date is null or expense.recurring_end_date >= p_from)
    and occurrence.occurred_on between p_from and p_to
    and occurrence.occurred_on >= expense.expense_date
    and (expense.recurring_end_date is null or occurrence.occurred_on <= expense.recurring_end_date)
$$;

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
    'processing_fees_recorded', exists (select 1 from public.finance_expenses expense where expense.source <> 'manual' and expense.deleted_at is null),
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
      where expense.deleted_at is null and expense.source = 'manual'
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

-- Manual expense edits can never touch an automatic Stripe row.
create or replace function public.admin_finance_save_expense(
  p_expense_id uuid,
  p_expense_date date,
  p_category text,
  p_vendor text,
  p_description text,
  p_amount_minor bigint,
  p_currency text,
  p_is_recurring boolean,
  p_recurring_end_date date,
  p_attachment_reference text,
  p_reason text
)
returns public.finance_expenses
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row public.finance_expenses%rowtype;
  saved_row public.finance_expenses%rowtype;
  clean_currency text := upper(trim(coalesce(p_currency, '')));
  clean_vendor text := trim(coalesce(p_vendor, ''));
  clean_description text := trim(coalesce(p_description, ''));
  clean_attachment text := nullif(trim(coalesce(p_attachment_reference, '')), '');
  recurring boolean := coalesce(p_is_recurring, false);
begin
  perform public.require_admin_permission('finance.adjust', false);
  perform public.require_recent_admin_verification('finance expense change');

  if p_expense_date is null then
    raise exception 'Choose the date the expense was incurred' using errcode = '22023';
  end if;
  if p_expense_date > (current_date + interval '5 years')::date or p_expense_date < date '2000-01-01' then
    raise exception 'Choose an expense date within a sensible range' using errcode = '22023';
  end if;
  if p_category is null or p_category not in ('hosting', 'software', 'salaries', 'marketing', 'legal', 'payment_fees', 'other') then
    raise exception 'Choose an expense category' using errcode = '22023';
  end if;
  if length(clean_vendor) < 1 or length(clean_vendor) > 120 then
    raise exception 'Enter a vendor name of up to 120 characters' using errcode = '22023';
  end if;
  if length(clean_description) > 1000 then
    raise exception 'Keep the description under 1000 characters' using errcode = '22023';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 or p_amount_minor > 100000000000 then
    raise exception 'Enter an amount greater than zero' using errcode = '22023';
  end if;
  if clean_currency !~ '^[A-Z]{3}$' then
    raise exception 'Enter a three-letter currency code' using errcode = '22023';
  end if;
  if not recurring and p_recurring_end_date is not null then
    raise exception 'Only recurring expenses can have an end date' using errcode = '22023';
  end if;
  if recurring and p_recurring_end_date is not null and p_recurring_end_date < p_expense_date then
    raise exception 'The recurring end date must be on or after the first payment' using errcode = '22023';
  end if;
  if clean_attachment is not null and length(clean_attachment) > 500 then
    raise exception 'Keep the receipt reference under 500 characters' using errcode = '22023';
  end if;

  if p_expense_id is null then
    insert into public.finance_expenses (
      expense_date, category, vendor, description, amount_minor, currency,
      is_recurring, recurring_end_date, attachment_reference,
      created_by_user_id, updated_by_user_id
    ) values (
      p_expense_date, p_category, clean_vendor, clean_description, p_amount_minor, clean_currency,
      recurring, case when recurring then p_recurring_end_date end, clean_attachment,
      auth.uid(), auth.uid()
    ) returning * into saved_row;

    perform public.append_admin_action(
      'finance.expense_created', 'finance_expenses', saved_row.id, null,
      coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Recorded a manual business expense'),
      null, to_jsonb(saved_row), jsonb_build_object('category', saved_row.category, 'currency', saved_row.currency)
    );
  else
    select * into before_row from public.finance_expenses
    where id = p_expense_id and deleted_at is null and source = 'manual'
    for update;
    if not found then
      raise exception 'Expense not found' using errcode = 'P0002';
    end if;

    update public.finance_expenses
    set expense_date = p_expense_date,
        category = p_category,
        vendor = clean_vendor,
        description = clean_description,
        amount_minor = p_amount_minor,
        currency = clean_currency,
        is_recurring = recurring,
        recurring_end_date = case when recurring then p_recurring_end_date end,
        attachment_reference = clean_attachment,
        updated_by_user_id = auth.uid()
    where id = p_expense_id and source = 'manual'
    returning * into saved_row;

    perform public.append_admin_action(
      'finance.expense_updated', 'finance_expenses', saved_row.id, null,
      coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Updated a manual business expense'),
      to_jsonb(before_row), to_jsonb(saved_row), jsonb_build_object('category', saved_row.category, 'currency', saved_row.currency)
    );
  end if;

  return saved_row;
end;
$$;

create or replace function public.admin_finance_delete_expense(
  p_expense_id uuid,
  p_reason text
)
returns public.finance_expenses
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row public.finance_expenses%rowtype;
  saved_row public.finance_expenses%rowtype;
begin
  perform public.require_admin_permission('finance.adjust', false);
  perform public.require_recent_admin_verification('finance expense change');

  select * into before_row from public.finance_expenses
  where id = p_expense_id and deleted_at is null and source = 'manual'
  for update;
  if not found then
    raise exception 'Expense not found' using errcode = 'P0002';
  end if;

  update public.finance_expenses
  set deleted_at = now(), deleted_by_user_id = auth.uid(), updated_by_user_id = auth.uid()
  where id = p_expense_id and source = 'manual'
  returning * into saved_row;

  perform public.append_admin_action(
    'finance.expense_deleted', 'finance_expenses', saved_row.id, null,
    coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Removed a manual business expense'),
    to_jsonb(before_row), to_jsonb(saved_row), jsonb_build_object('category', saved_row.category)
  );
  return saved_row;
end;
$$;

-- create or replace keeps grants, but restate them so the migration stands alone.
revoke all on function public.finance_automatic_cost_events(timestamptz, timestamptz, boolean) from public, anon, authenticated;
revoke all on function public.finance_expense_occurrences(date, date) from public, anon, authenticated;
revoke all on function public.admin_finance_expenses(date, date, text, boolean) from public, anon, authenticated;
revoke all on function public.admin_finance_save_expense(uuid, date, text, text, text, bigint, text, boolean, date, text, text) from public, anon, authenticated;
revoke all on function public.admin_finance_delete_expense(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_finance_expenses(date, date, text, boolean) to authenticated;
grant execute on function public.admin_finance_save_expense(uuid, date, text, text, text, bigint, text, boolean, date, text, text) to authenticated;
grant execute on function public.admin_finance_delete_expense(uuid, text) to authenticated;

-- No new public table is created here, but keep the view-as write guard
-- complete (idempotent).
select public.attach_admin_view_session_guards();
