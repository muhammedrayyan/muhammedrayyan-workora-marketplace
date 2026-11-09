-- First-party, privacy-preserving product analytics.
--
-- Records anonymous page views and a small allow-list of funnel events.
-- Deliberately stores NO IP address, user id, email, full URL, query string,
-- user agent or cookie. Routes are stored as route patterns (for example
-- /app/contracts/:contractId), never as concrete identifiers. The browser keeps
-- the session id in memory only, so nothing is written to the visitor's device.
-- Visitors may append events through record_analytics_event(); only
-- administrators can read aggregates through admin_analytics_summary().

create table if not exists public.analytics_events (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  event_name text not null
    check (event_name in ('page_view', 'auth_code_requested', 'auth_completed')),
  route text not null
    check (length(route) between 1 and 120 and (route = '(not-found)' or route ~ '^/[A-Za-z0-9/:_-]*$')),
  referrer_host text
    check (referrer_host is null or (length(referrer_host) <= 253 and referrer_host ~ '^[a-z0-9.-]+$')),
  utm_source text check (utm_source is null or length(utm_source) <= 100),
  utm_medium text check (utm_medium is null or length(utm_medium) <= 100),
  utm_campaign text check (utm_campaign is null or length(utm_campaign) <= 100),
  device text not null check (device in ('mobile', 'tablet', 'desktop')),
  signed_in boolean not null default false,
  session_id uuid not null
);

create index if not exists analytics_events_occurred_idx
  on public.analytics_events (occurred_at desc);
create index if not exists analytics_events_session_idx
  on public.analytics_events (session_id, occurred_at desc);

alter table public.analytics_events enable row level security;
-- No policies: the table is reachable only through the functions below.
revoke all on public.analytics_events from public, anon, authenticated;

create or replace function public.record_analytics_event(
  p_event_name text,
  p_route text,
  p_session_id uuid,
  p_device text,
  p_signed_in boolean default false,
  p_referrer_host text default null,
  p_utm_source text default null,
  p_utm_medium text default null,
  p_utm_campaign text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_referrer text := nullif(lower(trim(coalesce(p_referrer_host, ''))), '');
  recent_count integer;
begin
  -- Analytics must never break the site: invalid input is ignored, not raised.
  if p_session_id is null
    or p_event_name is null or p_event_name not in ('page_view', 'auth_code_requested', 'auth_completed')
    or p_device is null or p_device not in ('mobile', 'tablet', 'desktop')
    or p_route is null or length(p_route) not between 1 and 120
    or not (p_route = '(not-found)' or p_route ~ '^/[A-Za-z0-9/:_-]*$') then
    return;
  end if;
  if clean_referrer is not null and (length(clean_referrer) > 253 or clean_referrer !~ '^[a-z0-9.-]+$') then
    clean_referrer := null;
  end if;

  -- Per-session flood guard: at most 300 events per session per hour.
  select count(*) into recent_count
  from public.analytics_events event
  where event.session_id = p_session_id
    and event.occurred_at > now() - interval '1 hour';
  if recent_count >= 300 then
    return;
  end if;

  insert into public.analytics_events (
    event_name, route, referrer_host, utm_source, utm_medium, utm_campaign,
    device, signed_in, session_id
  ) values (
    p_event_name, p_route, clean_referrer,
    nullif(left(trim(coalesce(p_utm_source, '')), 100), ''),
    nullif(left(trim(coalesce(p_utm_medium, '')), 100), ''),
    nullif(left(trim(coalesce(p_utm_campaign, '')), 100), ''),
    p_device, coalesce(p_signed_in, false), p_session_id
  );
end;
$$;

revoke all on function public.record_analytics_event(text, text, uuid, text, boolean, text, text, text, text) from public;
grant execute on function public.record_analytics_event(text, text, uuid, text, boolean, text, text, text, text) to anon, authenticated;

create or replace function public.admin_analytics_summary(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  since timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 400)));
  summary jsonb;
begin
  if not public.is_admin() then
    raise exception 'Administrator access is required' using errcode = '42501';
  end if;

  with events as (
    select * from public.analytics_events where occurred_at >= since
  )
  select jsonb_build_object(
    'since', since,
    'totals', (select jsonb_build_object(
      'page_views', count(*) filter (where event_name = 'page_view'),
      'sessions', count(distinct session_id),
      'signed_in_sessions', count(distinct session_id) filter (where signed_in)
    ) from events),
    'daily', coalesce((select jsonb_agg(day order by day->>'date') from (
      select jsonb_build_object(
        'date', occurred_at::date,
        'page_views', count(*) filter (where event_name = 'page_view'),
        'sessions', count(distinct session_id)
      ) as day
      from events group by occurred_at::date
    ) days), '[]'::jsonb),
    'top_routes', coalesce((select jsonb_agg(jsonb_build_object('route', route, 'views', views) order by views desc) from (
      select route, count(*) as views from events where event_name = 'page_view'
      group by route order by views desc limit 25
    ) routes), '[]'::jsonb),
    'top_referrers', coalesce((select jsonb_agg(jsonb_build_object('host', referrer_host, 'sessions', sessions) order by sessions desc) from (
      select referrer_host, count(distinct session_id) as sessions from events
      where referrer_host is not null group by referrer_host order by sessions desc limit 15
    ) referrers), '[]'::jsonb),
    'campaigns', coalesce((select jsonb_agg(jsonb_build_object('source', utm_source, 'medium', utm_medium, 'campaign', utm_campaign, 'sessions', sessions) order by sessions desc) from (
      select utm_source, utm_medium, utm_campaign, count(distinct session_id) as sessions from events
      where utm_source is not null group by 1, 2, 3 order by sessions desc limit 15
    ) campaigns), '[]'::jsonb),
    'devices', coalesce((select jsonb_object_agg(device, sessions) from (
      select device, count(distinct session_id) as sessions from events group by device
    ) devices), '{}'::jsonb),
    'signup_funnel', (select jsonb_build_object(
      'visited_site', count(distinct session_id),
      'viewed_signup', count(distinct session_id) filter (where event_name = 'page_view' and route like '/signup%'),
      'requested_code', count(distinct session_id) filter (where event_name = 'auth_code_requested'),
      'completed_auth', count(distinct session_id) filter (where event_name = 'auth_completed')
    ) from events)
  ) into summary;

  return summary;
end;
$$;

revoke all on function public.admin_analytics_summary(integer) from public, anon;
grant execute on function public.admin_analytics_summary(integer) to authenticated;

comment on table public.analytics_events is 'Anonymous first-party analytics: route patterns and funnel events only; no IPs, user ids, emails, URLs or cookies.';
comment on function public.record_analytics_event(text, text, uuid, text, boolean, text, text, text, text) is 'Public, validated, rate-limited append of one anonymous analytics event. Invalid input is ignored.';
comment on function public.admin_analytics_summary(integer) is 'Administrator-only aggregate analytics for the last p_days days.';
