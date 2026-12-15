-- Client plans: Free / Pro / Team, a 14-day Pro trial, per-client admin
-- overrides for AI, and the model Ask Ora uses.
--
-- Free clients do everything by hand, end to end. Pro and Team add every AI
-- feature: Ask Ora, AI task drafting, AI applicant ranking, AI delivery
-- checks and AI contract plans (dispute summaries and scope checks stay
-- available to everyone: they protect both sides). New clients get Pro free
-- for 14 days, counted from their sign-up or from this launch, whichever is
-- later, so existing clients get a fair trial too.
--
-- client_ai_entitlement(user) is the one answer to "may this client use AI
-- right now?". Every AI function asks it on the server; the web app reads
-- my_ai_entitlement() only to show the right screen. Precedence:
--   1. enforcement off (ai_premium flag disabled)  -> allowed for everyone
--   2. not a client (freelancer, admin)            -> allowed (not on a plan)
--   3. admin override 'off'                        -> blocked
--   4. admin override 'on'                         -> allowed
--   5. an active or trialing Pro subscription      -> allowed
--   6. a seat on an active Team subscription        -> allowed (5 seats)
--   7. inside the free trial                        -> allowed
--   8. otherwise                                    -> blocked (Free plan)
-- Stripe subscriptions are written only by the stripe-webhook function
-- (service role) through process_subscription_webhook_event.

-- ---------------------------------------------------------------------------
-- Plans (prices in USD cents).
-- ---------------------------------------------------------------------------
create table if not exists public.subscription_plans (
  plan_code text primary key check (plan_code in ('free', 'pro', 'team')),
  name text not null,
  monthly_price_minor integer not null check (monthly_price_minor >= 0),
  yearly_price_minor integer not null check (yearly_price_minor >= 0),
  seats integer not null check (seats between 1 and 100),
  ora_monthly_messages integer not null check (ora_monthly_messages >= 0),
  ai_enabled boolean not null,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);

insert into public.subscription_plans (plan_code, name, monthly_price_minor, yearly_price_minor, seats, ora_monthly_messages, ai_enabled, sort_order) values
  ('free', 'Free', 0, 0, 1, 0, false, 1),
  ('pro', 'Pro', 2900, 29000, 1, 1000, true, 2),
  ('team', 'Team', 7900, 79000, 5, 1000, true, 3)
on conflict (plan_code) do update set name = excluded.name, monthly_price_minor = excluded.monthly_price_minor,
  yearly_price_minor = excluded.yearly_price_minor, seats = excluded.seats, ora_monthly_messages = excluded.ora_monthly_messages,
  ai_enabled = excluded.ai_enabled, sort_order = excluded.sort_order, updated_at = now();

alter table public.subscription_plans enable row level security;
revoke all on public.subscription_plans from public, anon, authenticated;
grant select on public.subscription_plans to anon, authenticated;
grant all on public.subscription_plans to service_role;
drop policy if exists subscription_plans_read on public.subscription_plans;
create policy subscription_plans_read on public.subscription_plans for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- Settings: enforcement switch, trial length, launch date, Ora's model.
-- Kept on the ai_premium feature flag so the existing flag screen can turn
-- the paywall off in one click (everyone gets AI) if something goes wrong.
-- ---------------------------------------------------------------------------
insert into public.feature_flags (flag_key, description, enabled, configuration, client_visible)
values ('ai_premium', 'AI features need a Pro or Team plan (or the free trial). Off: AI is free for every client.', true,
  jsonb_build_object('trial_days', 14, 'launched_at', now(), 'ora_model', 'claude-sonnet-5-5'), false)
on conflict (flag_key) do nothing;

-- ---------------------------------------------------------------------------
-- Stripe customers and subscriptions.
-- ---------------------------------------------------------------------------
create table if not exists public.billing_customers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  stripe_customer_id text not null unique check (stripe_customer_id ~ '^cus_[A-Za-z0-9]+$'),
  created_at timestamptz not null default now()
);

create table if not exists public.client_subscriptions (
  id uuid primary key default gen_random_uuid(),
  -- Who pays; for Team, the company the seats belong to.
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  company_id uuid references public.companies (id) on delete set null,
  plan_code text not null references public.subscription_plans (plan_code) check (plan_code in ('pro', 'team')),
  billing_interval text not null check (billing_interval in ('month', 'year')),
  status text not null check (status in ('incomplete', 'trialing', 'active', 'past_due', 'unpaid', 'canceled', 'incomplete_expired', 'paused')),
  stripe_subscription_id text not null unique check (stripe_subscription_id ~ '^sub_[A-Za-z0-9]+$'),
  stripe_customer_id text not null,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (plan_code <> 'team' or company_id is not null)
);
create index if not exists client_subscriptions_owner_idx on public.client_subscriptions (owner_user_id, status);
create index if not exists client_subscriptions_company_idx on public.client_subscriptions (company_id, status) where company_id is not null;

create table if not exists public.subscription_webhook_events (
  provider_event_id text primary key,
  event_type text not null,
  object_id text,
  livemode boolean not null default false,
  status text not null default 'processed',
  received_at timestamptz not null default now()
);

-- Admin overrides and trial extensions, one row per client.
create table if not exists public.client_ai_access (
  user_id uuid primary key references auth.users (id) on delete cascade,
  override text check (override in ('on', 'off')),
  trial_ends_at timestamptz,
  reason text check (char_length(reason) <= 500),
  updated_by_user_id uuid references auth.users (id),
  updated_at timestamptz not null default now()
);

alter table public.billing_customers enable row level security;
alter table public.client_subscriptions enable row level security;
alter table public.subscription_webhook_events enable row level security;
alter table public.client_ai_access enable row level security;
revoke all on public.billing_customers, public.client_subscriptions, public.subscription_webhook_events, public.client_ai_access from public, anon, authenticated;
grant all on public.billing_customers, public.client_subscriptions, public.subscription_webhook_events, public.client_ai_access to service_role;
-- Clients read their own subscription (and their company's Team plan) through my_ai_entitlement(); no direct table access.

-- Cache usage, so admins see what AI really costs with prompt caching.
alter table public.ai_requests add column if not exists cache_read_tokens integer not null default 0;
alter table public.ai_requests add column if not exists cache_write_tokens integer not null default 0;
create index if not exists ai_requests_created_idx on public.ai_requests (created_at);

-- ---------------------------------------------------------------------------
-- The entitlement.
-- ---------------------------------------------------------------------------
create or replace function public.client_ai_entitlement(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
  select client.created_at, client.company_id into joined, company from public.client_profiles client where client.user_id = p_user_id;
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
  elsif role_name is distinct from 'client' then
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
    allowed := true; source := 'trial'; plan_name := 'pro';
  else
    allowed := false; source := 'free';
  end if;

  if team.id is not null and seat_rank is not null and seat_rank > coalesce(team.seats, 5) and not allowed then
    source := 'team_full';
  end if;

  select ora_monthly_messages into limit_messages from public.subscription_plans where subscription_plans.plan_code =
    case when plan_name = 'free' and allowed then 'pro' else plan_name end;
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
$$;

revoke all on function public.client_ai_entitlement(uuid) from public, anon, authenticated;
grant execute on function public.client_ai_entitlement(uuid) to service_role;

-- The signed-in client's own entitlement, for the web app's screens.
create or replace function public.my_ai_entitlement()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or (select public.current_active_user()) is null then
    raise exception 'Sign in to see your plan' using errcode = '42501';
  end if;
  return public.client_ai_entitlement(auth.uid()) - 'ora_model';
end;
$$;

revoke all on function public.my_ai_entitlement() from public, anon;
grant execute on function public.my_ai_entitlement() to authenticated;

-- ---------------------------------------------------------------------------
-- Admin: per-client access, Ora's model, and what AI costs.
-- ---------------------------------------------------------------------------
create or replace function public.admin_client_ai_status(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  usage jsonb;
begin
  if not (public.admin_has_permission('users.read') or public.admin_has_permission('finance.read')) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'requests_30d', count(*),
    'input_tokens_30d', coalesce(sum(input_tokens), 0),
    'output_tokens_30d', coalesce(sum(output_tokens), 0),
    'cache_read_tokens_30d', coalesce(sum(cache_read_tokens), 0),
    'cost_usd_30d', round(coalesce(sum(public.ai_request_cost_usd(model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)), 0), 2))
  into usage from public.ai_requests where user_id = p_user_id and created_at >= now() - interval '30 days';
  return public.client_ai_entitlement(p_user_id) || jsonb_build_object('usage', usage,
    'access_reason', (select reason from public.client_ai_access where user_id = p_user_id));
end;
$$;

-- Published per-million-token rates (USD), so admins see cost without leaving the app.
create or replace function public.ai_request_cost_usd(p_model text, p_input integer, p_output integer, p_cache_read integer, p_cache_write integer)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select (case
      when p_model like 'claude-opus-5-5%' then (p_input * 4 + p_output * 20 + p_cache_read * 0.20 + p_cache_write * 5)
      when p_model like 'claude-sonnet-5-5%' then (p_input * 2 + p_output * 10 + p_cache_read * 0.10 + p_cache_write * 2.5)
      when p_model like 'claude-haiku-5-5%' then (p_input * 0.10 + p_output * 0.50 + p_cache_read * 0.01 + p_cache_write * 0.125)
      when p_model like 'claude-opus-5%' then (p_input * 5 + p_output * 25 + p_cache_read * 0.50 + p_cache_write * 6.25)
      else (p_input * 4 + p_output * 20 + p_cache_read * 0.20 + p_cache_write * 5)
    end) / 1000000.0
$$;

create or replace function public.admin_set_client_ai_access(p_user_id uuid, p_mode text, p_trial_ends_at timestamptz, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_value jsonb;
begin
  perform public.require_admin_permission('finance.adjust', true);
  perform public.require_admin_step_up('high', 'change a client''s AI access');
  if p_mode not in ('on', 'off', 'plan') then
    raise exception 'Choose on, off or plan' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Give a reason of at least 5 characters' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id and role = 'client') then
    raise exception 'Only client accounts have plans' using errcode = '22023';
  end if;
  if p_trial_ends_at is not null and p_trial_ends_at > now() + interval '366 days' then
    raise exception 'A trial can be extended by a year at most' using errcode = '22023';
  end if;
  select to_jsonb(access) into before_value from public.client_ai_access access where user_id = p_user_id;
  insert into public.client_ai_access (user_id, override, trial_ends_at, reason, updated_by_user_id, updated_at)
  values (p_user_id, nullif(p_mode, 'plan'), p_trial_ends_at, left(btrim(p_reason), 500), auth.uid(), now())
  on conflict (user_id) do update set override = excluded.override,
    trial_ends_at = coalesce(excluded.trial_ends_at, public.client_ai_access.trial_ends_at),
    reason = excluded.reason, updated_by_user_id = excluded.updated_by_user_id, updated_at = now();
  perform public.append_admin_action('client.ai_access_updated', 'client_ai_access', null, p_user_id, p_reason, before_value,
    (select to_jsonb(access) from public.client_ai_access access where user_id = p_user_id),
    jsonb_build_object('mode', p_mode, 'trial_ends_at', p_trial_ends_at));
  return public.client_ai_entitlement(p_user_id);
end;
$$;

create or replace function public.admin_set_ai_settings(p_ora_model text, p_trial_days integer, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_value jsonb;
begin
  perform public.require_admin_permission('settings.manage', true);
  if p_ora_model not in ('claude-sonnet-5-5', 'claude-opus-5-5') then
    raise exception 'Choose Claude Sonnet 5.5 or Claude Opus 5.5' using errcode = '22023';
  end if;
  if p_trial_days is null or p_trial_days not between 0 and 90 then
    raise exception 'The trial must be 0 to 90 days' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Give a reason of at least 5 characters' using errcode = '22023';
  end if;
  select configuration into before_value from public.feature_flags where flag_key = 'ai_premium';
  update public.feature_flags set configuration = coalesce(configuration, '{}'::jsonb)
      || jsonb_build_object('ora_model', p_ora_model, 'trial_days', p_trial_days),
    updated_by_user_id = auth.uid(), updated_at = now()
  where flag_key = 'ai_premium';
  perform public.append_admin_action('ai_settings.updated', 'feature_flags', null, null, p_reason, before_value,
    (select configuration from public.feature_flags where flag_key = 'ai_premium'), jsonb_build_object('flag_key', 'ai_premium'));
  return (select configuration || jsonb_build_object('enabled', enabled) from public.feature_flags where flag_key = 'ai_premium');
end;
$$;

-- What AI costs, per client, over the last N days (most expensive first).
create or replace function public.admin_ai_usage_overview(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  days integer := least(greatest(coalesce(p_days, 30), 1), 365);
begin
  perform public.require_admin_permission('finance.read', false);
  return jsonb_build_object(
    'days', days,
    'settings', (select configuration || jsonb_build_object('enabled', enabled) from public.feature_flags where flag_key = 'ai_premium'),
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('plan', plan_code, 'active', total) order by plan_code), '[]'::jsonb)
      from (select plan_code, count(*) as total from public.client_subscriptions where status in ('active', 'trialing', 'past_due') group by plan_code) counts),
    'total_cost_usd', (select round(coalesce(sum(public.ai_request_cost_usd(model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)), 0), 2)
      from public.ai_requests where created_at >= now() - make_interval(days => days)),
    'by_feature', (select coalesce(jsonb_agg(row_to_json(feature_rows) order by feature_rows.cost_usd desc), '[]'::jsonb) from (
      select feature, count(*) as requests, round(sum(public.ai_request_cost_usd(model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)), 2) as cost_usd
      from public.ai_requests where created_at >= now() - make_interval(days => days) group by feature) feature_rows),
    'clients', (select coalesce(jsonb_agg(row_to_json(client_rows) order by client_rows.cost_usd desc), '[]'::jsonb) from (
      select request.user_id, profile.display_name, count(*) as requests,
        round(sum(public.ai_request_cost_usd(request.model, request.input_tokens, request.output_tokens, request.cache_read_tokens, request.cache_write_tokens)), 2) as cost_usd,
        public.client_ai_entitlement(request.user_id) ->> 'plan' as plan,
        public.client_ai_entitlement(request.user_id) ->> 'source' as source
      from public.ai_requests request left join public.profiles profile on profile.id = request.user_id
      where request.created_at >= now() - make_interval(days => days)
      group by request.user_id, profile.display_name order by 4 desc limit 50) client_rows)
  );
end;
$$;

revoke all on function public.admin_client_ai_status(uuid), public.admin_set_client_ai_access(uuid, text, timestamptz, text),
  public.admin_set_ai_settings(text, integer, text), public.admin_ai_usage_overview(integer) from public, anon;
grant execute on function public.admin_client_ai_status(uuid), public.admin_set_client_ai_access(uuid, text, timestamptz, text),
  public.admin_set_ai_settings(text, integer, text), public.admin_ai_usage_overview(integer) to authenticated;
revoke all on function public.ai_request_cost_usd(text, integer, integer, integer, integer) from public, anon;
grant execute on function public.ai_request_cost_usd(text, integer, integer, integer, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Stripe subscription events (service role only, idempotent per event).
-- ---------------------------------------------------------------------------
create or replace function public.process_subscription_webhook_event(p_provider_event_id text, p_event_type text, p_object_id text, p_livemode boolean, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  if owner is null or plan not in ('pro', 'team') then
    update public.subscription_webhook_events set status = 'ignored' where provider_event_id = p_provider_event_id;
    return jsonb_build_object('processed', false, 'duplicate', false, 'status', 'ignored');
  end if;
  if not exists (select 1 from public.profiles where id = owner and role = 'client') then
    raise exception 'Subscription owner is not a client' using errcode = '22023';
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
$$;

revoke all on function public.process_subscription_webhook_event(text, text, text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.process_subscription_webhook_event(text, text, text, boolean, jsonb) to service_role;

-- The Stripe customer to bill for a client, if any.
create or replace function public.billing_customer_for(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select stripe_customer_id from public.billing_customers where user_id = p_user_id
$$;
revoke all on function public.billing_customer_for(uuid) from public, anon, authenticated;
grant execute on function public.billing_customer_for(uuid) to service_role;
