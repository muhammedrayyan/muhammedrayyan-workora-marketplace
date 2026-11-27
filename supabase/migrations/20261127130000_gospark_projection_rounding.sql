-- The 90-day GoSpark forecast divided trailing sales by the active-freelancer
-- count and multiplied by it again. Numeric division rounds, so the result
-- drifted by a cent depending on how many freelancers were active (1400 became
-- 1399). The count cancels out: expected = trailing 90-day sales scaled to
-- the horizon. The per-freelancer figure is still reported in the inputs.
--
-- Only that expression changes; the rest is the current definition.

CREATE OR REPLACE FUNCTION public.admin_finance_projection(p_horizon_days integer DEFAULT 30, p_currency text DEFAULT NULL::text, p_include_demo boolean DEFAULT false, p_as_of timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        then coalesce(sales.sales_minor, 0) * p_horizon_days / 90.0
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
$function$

;
