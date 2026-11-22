-- Manual business expenses for the administrator Financials area.
--
-- GoWorkora's own running costs (hosting, software, salaries, marketing, ...)
-- are not visible anywhere else in the database, so finance administrators
-- record them here. Rows are never hard-deleted: a delete sets deleted_at so
-- reports and the audit history stay explainable. Browser roles can only read
-- (with finance.read); every write goes through the SECURITY DEFINER RPCs
-- below, which require finance.adjust plus a recent authenticator step-up and
-- write an append-only administrator audit record.
--
-- Re-runnable: every statement is idempotent.

create table if not exists public.finance_expenses (
  id uuid primary key default gen_random_uuid(),
  expense_date date not null,
  category text not null,
  vendor text not null,
  description text not null default '',
  amount_minor bigint not null,
  currency text not null,
  is_recurring boolean not null default false,
  recurring_end_date date,
  attachment_reference text,
  created_by_user_id uuid references auth.users(id) on delete set null,
  updated_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by_user_id uuid references auth.users(id) on delete set null,
  constraint finance_expenses_category_check check (category in (
    'hosting', 'software', 'salaries', 'marketing', 'legal', 'payment_fees', 'other'
  )),
  constraint finance_expenses_vendor_check check (length(trim(vendor)) between 1 and 120),
  constraint finance_expenses_description_check check (length(description) <= 1000),
  constraint finance_expenses_amount_check check (amount_minor > 0 and amount_minor <= 100000000000),
  constraint finance_expenses_currency_check check (currency ~ '^[A-Z]{3}$'),
  constraint finance_expenses_recurring_end_check check (
    recurring_end_date is null or (is_recurring and recurring_end_date >= expense_date)
  ),
  constraint finance_expenses_attachment_check check (
    attachment_reference is null or length(trim(attachment_reference)) between 1 and 500
  )
);

comment on table public.finance_expenses is
  'Manual GoWorkora operating expenses. Amounts are minor units in the stated currency. Recurring rows repeat monthly on the same day (clamped to month end) from expense_date until recurring_end_date (inclusive) or indefinitely.';

create index if not exists finance_expenses_active_date_idx
  on public.finance_expenses (expense_date)
  where deleted_at is null;
create index if not exists finance_expenses_active_recurring_idx
  on public.finance_expenses (is_recurring, recurring_end_date)
  where deleted_at is null and is_recurring;

drop trigger if exists set_finance_expenses_updated_at on public.finance_expenses;
create trigger set_finance_expenses_updated_at
  before update on public.finance_expenses
  for each row execute function public.set_updated_at();

alter table public.finance_expenses enable row level security;
alter table public.finance_expenses force row level security;

revoke all on table public.finance_expenses from public, anon, authenticated;
grant select on table public.finance_expenses to authenticated;

drop policy if exists finance_expenses_admin_read on public.finance_expenses;
create policy finance_expenses_admin_read on public.finance_expenses
  for select to authenticated
  using (public.admin_has_permission('finance.read'));

-- Create or update one manual expense. p_expense_id null creates a new row.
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
    where id = p_expense_id and deleted_at is null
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
    where id = p_expense_id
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

-- Soft-delete one manual expense. The row stays for the audit history.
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
  where id = p_expense_id and deleted_at is null
  for update;
  if not found then
    raise exception 'Expense not found' using errcode = 'P0002';
  end if;

  update public.finance_expenses
  set deleted_at = now(), deleted_by_user_id = auth.uid(), updated_by_user_id = auth.uid()
  where id = p_expense_id
  returning * into saved_row;

  perform public.append_admin_action(
    'finance.expense_deleted', 'finance_expenses', saved_row.id, null,
    coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Removed a manual business expense'),
    to_jsonb(before_row), to_jsonb(saved_row), jsonb_build_object('category', saved_row.category)
  );
  return saved_row;
end;
$$;

revoke all on function public.admin_finance_save_expense(uuid, date, text, text, text, bigint, text, boolean, date, text, text)
  from public, anon, authenticated;
revoke all on function public.admin_finance_delete_expense(uuid, text)
  from public, anon, authenticated;
grant execute on function public.admin_finance_save_expense(uuid, date, text, text, text, bigint, text, boolean, date, text, text)
  to authenticated;
grant execute on function public.admin_finance_delete_expense(uuid, text)
  to authenticated;

-- New public tables must carry the read-only view-as write guard.
select public.attach_admin_view_session_guards();
