-- Push notifications for the native GoWorkora apps (iOS + Android).
--
-- The website delivers notification rows to opted-in browsers through
-- push_subscriptions + notification_push_queue (20261026130000). The apps do
-- the same with Expo push tokens: a phone registers its token after sign-in
-- (register_mobile_push_token), every new notification row is queued for the
-- member's registered phones, and the existing notification-push-worker Edge
-- Function (already scheduled every minute) drains this queue through the Expo
-- push service after the browser queue. Additive only.
--
-- Preferences: notification_preferences only held email choices; browser push
-- is opt-in per browser. Phones are opt-in per device too (registering the
-- token after the member allows notifications), and push_enabled is an
-- account-wide switch ("Push notifications on my phones") that the queue
-- respects for every phone.

-- Account-wide switch ----------------------------------------------------------------
alter table public.notification_preferences
  add column if not exists push_enabled boolean not null default true;

comment on column public.notification_preferences.push_enabled is
  'When false, no notification is pushed to any of the member''s phones (the in-app list still updates).';

-- Registered phones --------------------------------------------------------------------
create table if not exists public.mobile_push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  expo_push_token text not null unique
    check (expo_push_token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$'),
  platform text not null check (platform in ('ios', 'android')),
  device_name text not null default '' check (length(device_name) <= 120),
  app_version text not null default '' check (length(app_version) <= 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  -- Set by the worker when Expo reports the device is no longer registered.
  disabled_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 300)
);

create index if not exists mobile_push_tokens_user_idx
  on public.mobile_push_tokens (user_id)
  where disabled_at is null;

alter table public.mobile_push_tokens enable row level security;
alter table public.mobile_push_tokens force row level security;

-- Members can see and remove their own phones; registering goes through the
-- RPC so the token format, ownership hand-over and account checks are enforced.
drop policy if exists mobile_push_tokens_owner_select on public.mobile_push_tokens;
create policy mobile_push_tokens_owner_select on public.mobile_push_tokens
for select to authenticated
using (user_id = auth.uid());

drop policy if exists mobile_push_tokens_owner_delete on public.mobile_push_tokens;
create policy mobile_push_tokens_owner_delete on public.mobile_push_tokens
for delete to authenticated
using (user_id = auth.uid());

revoke all on public.mobile_push_tokens from public, anon, authenticated;
grant select, delete on public.mobile_push_tokens to authenticated;
grant select, insert, update, delete on public.mobile_push_tokens to service_role;

-- Delivery queue (service only) ----------------------------------------------------------
create table if not exists public.notification_mobile_push_queue (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notifications(id) on delete cascade,
  token_id uuid not null references public.mobile_push_tokens(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'delivered', 'failed', 'suppressed')),
  available_at timestamptz not null default now(),
  attempts smallint not null default 0 check (attempts between 0 and 20),
  last_error text,
  expo_ticket_id text,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (notification_id, token_id)
);

create index if not exists notification_mobile_push_queue_pending_idx
  on public.notification_mobile_push_queue (status, available_at, created_at)
  where status in ('pending', 'failed');

alter table public.notification_mobile_push_queue enable row level security;
alter table public.notification_mobile_push_queue force row level security;
revoke all on public.notification_mobile_push_queue from public, anon, authenticated;
grant select, insert, update, delete on public.notification_mobile_push_queue to service_role;

-- Queue every new notification for the member's active phones ------------------------
create or replace function public.queue_notification_mobile_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  route_data jsonb;
begin
  if exists (
    select 1 from public.notification_preferences preference
    where preference.user_id = new.user_id and preference.push_enabled = false
  ) then
    return new;
  end if;
  if not public.is_active_workora_user(new.user_id) then
    return new;
  end if;

  -- Only the identifiers the app needs to open the right screen.
  select coalesce(jsonb_object_agg(item.key, item.value), '{}'::jsonb)
  into route_data
  from jsonb_each(coalesce(new.data, '{}'::jsonb)) item
  where item.key in (
      'conversation_id', 'contract_id', 'proposal_id', 'job_id', 'milestone_id', 'dispute_id',
      'support_request_id', 'interview_id', 'offer_id', 'company_id', 'report_id'
    )
    and jsonb_typeof(item.value) = 'string'
    and length(item.value #>> '{}') <= 64;

  insert into public.notification_mobile_push_queue (notification_id, token_id, user_id, payload)
  select
    new.id,
    token.id,
    new.user_id,
    jsonb_build_object(
      'title', left(regexp_replace(coalesce(nullif(new.title, ''), 'GoWorkora update'), '[\r\n]+', ' ', 'g'), 120),
      'body', left(regexp_replace(coalesce(nullif(new.body, ''), 'There is a new update in your GoWorkora account.'), '[\r\n]+', ' ', 'g'), 240),
      'data', jsonb_build_object(
        'notification_id', new.id,
        'type', left(coalesce(new.notification_type, ''), 80),
        'action_url', case
          when new.action_url is not null and length(new.action_url) <= 300 and new.action_url ~ '^#[A-Za-z0-9_/?=&.%+-]+$' then new.action_url
          else '#notifications'
        end
      ) || route_data
    )
  from public.mobile_push_tokens token
  where token.user_id = new.user_id
    and token.disabled_at is null
  on conflict (notification_id, token_id) do nothing;

  return new;
end;
$$;

revoke all on function public.queue_notification_mobile_push() from public, anon, authenticated;

drop trigger if exists notifications_queue_mobile_push on public.notifications;
create trigger notifications_queue_mobile_push
after insert on public.notifications
for each row execute function public.queue_notification_mobile_push();

create or replace function public.claim_notification_mobile_push_queue(p_limit integer default 100)
returns table (
  id uuid,
  notification_id uuid,
  token_id uuid,
  expo_push_token text,
  payload jsonb,
  attempts smallint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with claimed as (
    select queue.id
    from public.notification_mobile_push_queue queue
    where queue.status in ('pending', 'failed')
      and queue.available_at <= now()
      and queue.attempts < 5
    order by queue.available_at, queue.created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 100), 500))
  ),
  updated as (
    update public.notification_mobile_push_queue queue
    set status = 'processing', attempts = queue.attempts + 1, updated_at = now()
    from claimed
    where queue.id = claimed.id
    returning queue.id, queue.notification_id, queue.token_id, queue.payload, queue.attempts
  )
  select updated.id, updated.notification_id, updated.token_id, token.expo_push_token, updated.payload, updated.attempts
  from updated
  join public.mobile_push_tokens token on token.id = updated.token_id;
end;
$$;

revoke all on function public.claim_notification_mobile_push_queue(integer) from public, anon, authenticated;
grant execute on function public.claim_notification_mobile_push_queue(integer) to service_role;

-- Member RPCs --------------------------------------------------------------------------
create or replace function public.register_mobile_push_token(
  p_token text,
  p_platform text,
  p_device_name text default '',
  p_app_version text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  safe_token text := btrim(coalesce(p_token, ''));
  safe_platform text := lower(btrim(coalesce(p_platform, '')));
  safe_device text := left(regexp_replace(btrim(coalesce(p_device_name, '')), '[[:cntrl:]]+', ' ', 'g'), 120);
  safe_version text := left(regexp_replace(btrim(coalesce(p_app_version, '')), '[^0-9A-Za-z.+_-]+', '', 'g'), 40);
  token_id uuid;
begin
  if caller is null then
    raise exception 'Sign in to turn on notifications.' using errcode = '42501';
  end if;
  if not public.is_active_workora_user(caller) then
    raise exception 'Your account action is currently restricted.' using errcode = '42501';
  end if;
  if safe_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$' then
    raise exception 'This device returned an invalid notification token.' using errcode = '22023';
  end if;
  if safe_platform not in ('ios', 'android') then
    raise exception 'Choose iOS or Android.' using errcode = '22023';
  end if;

  -- A phone keeps its token when a different member signs in on it: the
  -- token moves to whoever is signed in now, so pushes follow the account.
  insert into public.mobile_push_tokens as token (user_id, expo_push_token, platform, device_name, app_version)
  values (caller, safe_token, safe_platform, safe_device, safe_version)
  on conflict (expo_push_token) do update
  set user_id = excluded.user_id,
      platform = excluded.platform,
      device_name = excluded.device_name,
      app_version = excluded.app_version,
      updated_at = now(),
      last_seen_at = now(),
      disabled_at = null,
      last_error = null
  returning token.id into token_id;

  -- Keep at most 10 phones per account; the least recently seen go first.
  delete from public.mobile_push_tokens old_token
  where old_token.user_id = caller
    and old_token.id in (
      select ranked.id from public.mobile_push_tokens ranked
      where ranked.user_id = caller
      order by ranked.last_seen_at desc
      offset 10
    );

  return token_id;
end;
$$;

create or replace function public.unregister_mobile_push_token(p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  removed integer;
begin
  if caller is null then
    raise exception 'Sign in to change notifications.' using errcode = '42501';
  end if;
  -- Works for any account state, so a restricted member can still sign out cleanly.
  delete from public.mobile_push_tokens token
  where token.user_id = caller
    and token.expo_push_token = btrim(coalesce(p_token, ''));
  get diagnostics removed = row_count;
  return removed > 0;
end;
$$;

revoke all on function public.register_mobile_push_token(text, text, text, text) from public, anon;
revoke all on function public.unregister_mobile_push_token(text) from public, anon;
grant execute on function public.register_mobile_push_token(text, text, text, text) to authenticated;
grant execute on function public.unregister_mobile_push_token(text) to authenticated;

comment on table public.mobile_push_tokens is 'Expo push tokens of the phones each GoWorkora member has allowed to receive notifications.';
comment on table public.notification_mobile_push_queue is 'Service-only queue for phone push delivery through the Expo push service.';
comment on function public.register_mobile_push_token(text, text, text, text) is 'Registers (or moves) this phone''s Expo push token to the signed-in member.';
comment on function public.unregister_mobile_push_token(text) is 'Removes this phone''s Expo push token from the signed-in member (sign out, notifications turned off).';

-- Read-only admin "view as" sessions cannot register or remove phones.
select public.attach_admin_view_session_guards();
