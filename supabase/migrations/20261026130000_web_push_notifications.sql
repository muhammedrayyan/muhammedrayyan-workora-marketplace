-- Deliver notification rows to opted-in browsers through the Web Push API.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://'),
  p256dh text not null,
  auth text not null,
  user_agent text not null default '' check (length(user_agent) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id);

create table if not exists public.notification_push_queue (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notifications(id) on delete cascade,
  subscription_id uuid not null references public.push_subscriptions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'delivered', 'failed', 'suppressed')),
  available_at timestamptz not null default now(),
  attempts smallint not null default 0 check (attempts between 0 and 20),
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (notification_id, subscription_id)
);

create index if not exists notification_push_queue_pending_idx
  on public.notification_push_queue (status, available_at, created_at)
  where status in ('pending', 'failed');

alter table public.push_subscriptions enable row level security;
alter table public.notification_push_queue enable row level security;

drop policy if exists push_subscriptions_owner_all on public.push_subscriptions;
create policy push_subscriptions_owner_all on public.push_subscriptions
for all to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

revoke all on public.push_subscriptions, public.notification_push_queue from public, anon;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;
grant select, insert, update, delete on public.notification_push_queue to service_role;

create or replace function public.queue_notification_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  safe_action_url text;
begin
  safe_action_url := case
    when new.action_url is not null and new.action_url ~ '^#[A-Za-z0-9_/?=&.-]+$' then new.action_url
    else '#notifications'
  end;

  insert into public.notification_push_queue (
    notification_id, subscription_id, user_id, payload
  )
  select
    new.id,
    subscription.id,
    new.user_id,
    jsonb_build_object(
      'title', left(regexp_replace(coalesce(new.title, 'GoWorkora update'), '[\r\n]+', ' ', 'g'), 120),
      'body', left(regexp_replace(coalesce(new.body, 'There is a new update in your GoWorkora account.'), '[\r\n]+', ' ', 'g'), 240),
      'action_url', safe_action_url,
      'notification_id', new.id
    )
  from public.push_subscriptions subscription
  where subscription.user_id = new.user_id
  on conflict (notification_id, subscription_id) do nothing;

  return new;
end;
$$;

drop trigger if exists notifications_queue_push on public.notifications;
create trigger notifications_queue_push
after insert on public.notifications
for each row execute function public.queue_notification_push();

create or replace function public.claim_notification_push_queue(p_limit integer default 50)
returns setof public.notification_push_queue
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with claimed as (
    select queue.id
    from public.notification_push_queue queue
    where queue.status in ('pending', 'failed')
      and queue.available_at <= now()
      and queue.attempts < 5
    order by queue.available_at, queue.created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 50), 200))
  )
  update public.notification_push_queue queue
  set status = 'processing', attempts = queue.attempts + 1, updated_at = now()
  from claimed
  where queue.id = claimed.id
  returning queue.*;
end;
$$;

revoke all on function public.claim_notification_push_queue(integer) from public, anon, authenticated;
grant execute on function public.claim_notification_push_queue(integer) to service_role;

comment on table public.push_subscriptions is 'Opted-in browser Web Push endpoints owned by each GoWorkora account.';
comment on table public.notification_push_queue is 'Service-only transactional queue for background browser push delivery.';
