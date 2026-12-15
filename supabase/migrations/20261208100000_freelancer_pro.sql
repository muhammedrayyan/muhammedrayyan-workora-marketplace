-- Ora for freelancers on a paid plan (decided 2026-12-08): Freelancer Pro,
-- $19/month or $190/year, with the same 14-day trial clients get. A
-- freelancer's trial starts when their freelancer profile was created (or
-- when AI went premium, whichever is later). Admin overrides in
-- client_ai_access work for freelancers too. Stripe test mode only.

alter table public.subscription_plans drop constraint if exists subscription_plans_plan_code_check;
alter table public.subscription_plans add constraint subscription_plans_plan_code_check check (plan_code = any (array['free', 'pro', 'team', 'freelancer_pro']));

insert into public.subscription_plans (plan_code, name, monthly_price_minor, yearly_price_minor, seats, ora_monthly_messages, ai_enabled, sort_order)
values ('freelancer_pro', 'Freelancer Pro', 1900, 19000, 1, 1000, true, 4)
on conflict (plan_code) do update set name = excluded.name, monthly_price_minor = excluded.monthly_price_minor, yearly_price_minor = excluded.yearly_price_minor,
  seats = excluded.seats, ora_monthly_messages = excluded.ora_monthly_messages, ai_enabled = excluded.ai_enabled, sort_order = excluded.sort_order, updated_at = now();

alter table public.client_subscriptions drop constraint if exists client_subscriptions_plan_code_check;
alter table public.client_subscriptions add constraint client_subscriptions_plan_code_check check (plan_code = any (array['pro', 'team', 'freelancer_pro']));

CREATE OR REPLACE FUNCTION public.client_ai_entitlement(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  flag record;
  settings jsonb;
  role_name text;
  joined timestamptz;
  company uuid;
  access record;
  own record;
  team record;
  seat_rank integer;
  trial_end timestamptz;
  plan_name text := 'free';
  source text;
  allowed boolean := false;
  limit_messages integer := 0;
  used integer;
  month_start timestamptz := date_trunc('month', now() at time zone 'utc') at time zone 'utc';
begin
  select enabled, configuration into flag from public.feature_flags where flag_key = 'ai_premium';
  settings := coalesce(flag.configuration, '{}'::jsonb);
  select profile.role into role_name from public.profiles profile where profile.id = p_user_id;
  if role_name = 'freelancer' then
    select freelancer.created_at into joined from public.freelancer_profiles freelancer where freelancer.user_id = p_user_id;
  else
    select client.created_at, client.company_id into joined, company from public.client_profiles client where client.user_id = p_user_id;
  end if;
  select * into access from public.client_ai_access where user_id = p_user_id;

  trial_end := coalesce(access.trial_ends_at,
    greatest(coalesce(joined, now()), coalesce((settings ->> 'launched_at')::timestamptz, now()))
      + make_interval(days => coalesce((settings ->> 'trial_days')::integer, 14)));

  select * into own from public.client_subscriptions sub
  where sub.owner_user_id = p_user_id and sub.status in ('active', 'trialing', 'past_due')
  order by (sub.plan_code = 'team') desc, sub.updated_at desc limit 1;

  -- Always run, so the record has a shape even for clients without a company.
  select sub.*, plan.seats into team from public.client_subscriptions sub
  join public.subscription_plans plan on plan.plan_code = sub.plan_code
  where company is not null and sub.company_id = company and sub.plan_code = 'team' and sub.status in ('active', 'trialing', 'past_due')
  order by sub.updated_at desc limit 1;
  if company is not null then
    if team.id is not null then
      -- Seats go to the payer first, then active members by join date.
      select ranked.position into seat_rank from (
        select member.user_id, row_number() over (order by (member.user_id = team.owner_user_id) desc, member.created_at, member.user_id) as position
        from public.company_members member
        where member.company_id = company and member.status = 'active'
      ) ranked where ranked.user_id = p_user_id;
    end if;
  end if;

  if flag.enabled is distinct from true then
    allowed := true; source := 'not_enforced';
  elsif role_name is distinct from 'client' and role_name is distinct from 'freelancer' then
    allowed := true; source := 'not_client';
  elsif access.override = 'off' then
    allowed := false; source := 'admin_off';
  elsif access.override = 'on' then
    allowed := true; source := 'admin_on';
  elsif own.id is not null then
    allowed := true; source := 'subscription'; plan_name := own.plan_code;
  elsif team.id is not null and seat_rank is not null and seat_rank <= coalesce(team.seats, 5) then
    allowed := true; source := 'team_seat'; plan_name := 'team';
  elsif now() < trial_end then
    allowed := true; source := 'trial'; plan_name := case when role_name = 'freelancer' then 'freelancer_pro' else 'pro' end;
  else
    allowed := false; source := 'free';
  end if;

  if team.id is not null and seat_rank is not null and seat_rank > coalesce(team.seats, 5) and not allowed then
    source := 'team_full';
  end if;

  select ora_monthly_messages into limit_messages from public.subscription_plans where subscription_plans.plan_code =
    case when plan_name = 'free' and allowed then case when role_name = 'freelancer' then 'freelancer_pro' else 'pro' end else plan_name end;
  select count(*) into used from public.ora_messages message
  where message.user_id = p_user_id and message.role = 'user' and message.created_at >= month_start;

  return jsonb_build_object(
    'allowed', allowed,
    'source', source,
    'plan', plan_name,
    'trial_ends_at', trial_end,
    'trial_days_left', greatest(0, ceil(extract(epoch from (trial_end - now())) / 86400))::integer,
    'subscription', case when coalesce(own.id, team.id) is null then null else jsonb_build_object(
      'plan', coalesce(own.plan_code, team.plan_code), 'status', coalesce(own.status, team.status),
      'interval', coalesce(own.billing_interval, team.billing_interval),
      'current_period_end', coalesce(own.current_period_end, team.current_period_end),
      'cancel_at_period_end', coalesce(own.cancel_at_period_end, team.cancel_at_period_end),
      'payer', coalesce(own.owner_user_id, team.owner_user_id) = p_user_id,
      'past_due', coalesce(own.status, team.status) = 'past_due') end,
    'ora_monthly_limit', coalesce(limit_messages, 0),
    'ora_used_this_month', used,
    'ora_model', coalesce(nullif(settings ->> 'ora_model', ''), 'claude-sonnet-5-5'),
    'override', access.override
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.process_subscription_webhook_event(p_provider_event_id text, p_event_type text, p_object_id text, p_livemode boolean, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  sub jsonb := coalesce(p_payload -> 'subscription', '{}'::jsonb);
  meta jsonb := coalesce(p_payload -> 'metadata', '{}'::jsonb);
  owner uuid;
  company uuid;
  plan text;
  billing text;
  subscription_id text := sub ->> 'id';
  customer text := sub ->> 'customer';
begin
  if p_provider_event_id is null or p_event_type is null then
    raise exception 'Event id and type are required' using errcode = '22023';
  end if;
  insert into public.subscription_webhook_events (provider_event_id, event_type, object_id, livemode)
  values (p_provider_event_id, p_event_type, p_object_id, coalesce(p_livemode, false))
  on conflict (provider_event_id) do nothing;
  if not found then
    return jsonb_build_object('processed', false, 'duplicate', true, 'status', 'duplicate');
  end if;
  if subscription_id is null or subscription_id !~ '^sub_[A-Za-z0-9]+$' then
    update public.subscription_webhook_events set status = 'ignored' where provider_event_id = p_provider_event_id;
    return jsonb_build_object('processed', false, 'duplicate', false, 'status', 'ignored');
  end if;

  owner := nullif(meta ->> 'goworkora_user_id', '')::uuid;
  company := nullif(meta ->> 'goworkora_company_id', '')::uuid;
  plan := meta ->> 'goworkora_plan';
  billing := coalesce(sub ->> 'interval', meta ->> 'goworkora_interval', 'month');
  -- Later events for a known subscription may carry less metadata. (Only when
  -- the row exists: a SELECT INTO that finds nothing would blank these out.)
  if exists (select 1 from public.client_subscriptions where stripe_subscription_id = subscription_id) then
    select coalesce(owner, existing.owner_user_id), coalesce(company, existing.company_id), coalesce(plan, existing.plan_code)
    into owner, company, plan
    from public.client_subscriptions existing where existing.stripe_subscription_id = subscription_id;
  end if;
  if owner is null or plan not in ('pro', 'team', 'freelancer_pro') then
    update public.subscription_webhook_events set status = 'ignored' where provider_event_id = p_provider_event_id;
    return jsonb_build_object('processed', false, 'duplicate', false, 'status', 'ignored');
  end if;
  -- Freelancer Pro belongs to a freelancer; Pro and Team to a client.
  if not exists (select 1 from public.profiles where id = owner and role = case when plan = 'freelancer_pro' then 'freelancer' else 'client' end) then
    raise exception 'Subscription owner does not match the plan' using errcode = '22023';
  end if;
  if plan = 'team' and (company is null or not exists (
    select 1 from public.company_members where company_id = company and user_id = owner and status = 'active' and role in ('owner', 'admin', 'billing'))) then
    raise exception 'Team plans belong to a company the payer manages' using errcode = '22023';
  end if;

  if customer ~ '^cus_[A-Za-z0-9]+$' then
    insert into public.billing_customers (user_id, stripe_customer_id) values (owner, customer)
    on conflict (user_id) do update set stripe_customer_id = excluded.stripe_customer_id;
  end if;

  insert into public.client_subscriptions (owner_user_id, company_id, plan_code, billing_interval, status, stripe_subscription_id, stripe_customer_id, current_period_end, cancel_at_period_end, canceled_at)
  values (owner, case when plan = 'team' then company end, plan, case when billing = 'year' then 'year' else 'month' end,
    coalesce(nullif(sub ->> 'status', ''), 'incomplete'), subscription_id, coalesce(customer, ''),
    to_timestamp(nullif(sub ->> 'current_period_end', '')::double precision),
    coalesce((sub ->> 'cancel_at_period_end')::boolean, false),
    to_timestamp(nullif(sub ->> 'canceled_at', '')::double precision))
  on conflict (stripe_subscription_id) do update set
    status = excluded.status,
    billing_interval = excluded.billing_interval,
    current_period_end = coalesce(excluded.current_period_end, public.client_subscriptions.current_period_end),
    cancel_at_period_end = excluded.cancel_at_period_end,
    canceled_at = coalesce(excluded.canceled_at, public.client_subscriptions.canceled_at),
    updated_at = now();
  return jsonb_build_object('processed', true, 'duplicate', false, 'status', 'processed');
end;
$function$;
