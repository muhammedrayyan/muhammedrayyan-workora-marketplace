-- "View as user": time-limited, read-only access to a client or freelancer
-- account for support and operations administrators.
--
-- How it works
--   1. The admin-view-as Edge Function calls admin_view_as_prepare with the
--      administrator's own token. That checks users.view_as, a recent
--      authenticator code, the reason and the target, and records a pending
--      admin_view_sessions row plus an audit entry.
--   2. The function mints a normal session for the target with the Auth admin
--      API (magic link token verified server-side; no email is sent) and calls
--      admin_view_as_activate (service role only) to store the session_id and
--      cap the auth session with not_after = expires_at (30 minutes).
--   3. Read-only is enforced by the database, not the browser:
--        * an AFTER ROW trigger on EVERY table in public and on
--          storage.objects refuses inserts, updates and deletes while the
--          request's JWT session_id belongs to any admin_view_sessions row
--          (active, ended or expired). SECURITY DEFINER functions that write
--          hit the same triggers.
--        * Edge Functions reject view sessions in authenticatedUser().
--        * the PostgREST pre-request hook refuses every API request (reads
--          too) once the view session has ended or expired.
--        * ending a view deletes the auth session so its refresh token dies;
--          a cron job ends sessions whose browser was closed.
--
-- FUTURE TABLES: every migration that creates a table in public must end with
--   select public.attach_admin_view_session_guards();
-- supabase/tests/admin_view_as.sql fails if any public table lacks the guard.
--
-- Re-runnable: every statement is idempotent.

create table if not exists public.admin_view_sessions (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references auth.users(id) on delete cascade,
  target_user_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (length(trim(reason)) between 10 and 1000),
  auth_session_id uuid unique,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  end_reason text check (end_reason is null or end_reason in ('exit', 'expired', 'failed', 'superseded', 'revoked')),
  target_previous_last_sign_in_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > started_at),
  check (expires_at <= started_at + interval '30 minutes 5 seconds'),
  check (admin_user_id <> target_user_id)
);

create index if not exists admin_view_sessions_admin_idx on public.admin_view_sessions (admin_user_id, started_at desc);
create index if not exists admin_view_sessions_target_idx on public.admin_view_sessions (target_user_id, started_at desc);
create index if not exists admin_view_sessions_open_idx on public.admin_view_sessions (expires_at) where ended_at is null;

alter table public.admin_view_sessions enable row level security;
alter table public.admin_view_sessions force row level security;
revoke all on public.admin_view_sessions from anon, authenticated;
grant select on public.admin_view_sessions to authenticated;
grant all on public.admin_view_sessions to service_role;

drop policy if exists admin_view_sessions_admin_read on public.admin_view_sessions;
create policy admin_view_sessions_admin_read on public.admin_view_sessions
  for select to authenticated
  using (
    (admin_user_id = auth.uid() and public.admin_has_permission('users.view_as'))
    or public.admin_has_permission('audit.read')
  );

-- 1. Is the current request a view session? ---------------------------------

create or replace function public.current_jwt_session_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select case
    when coalesce(auth.jwt() ->> 'session_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (auth.jwt() ->> 'session_id')::uuid
    else null
  end
$$;

create or replace function public.is_admin_view_session()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_jwt_session_id() is not null and exists (
    select 1 from public.admin_view_sessions view_session
    where view_session.auth_session_id = public.current_jwt_session_id()
  )
$$;

revoke all on function public.current_jwt_session_id() from public, anon;
revoke all on function public.is_admin_view_session() from public, anon;
grant execute on function public.current_jwt_session_id() to authenticated, service_role;
grant execute on function public.is_admin_view_session() to authenticated, service_role;

-- 2. Write guard on every table ------------------------------------------------

create or replace function public.guard_admin_view_session_writes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Fast path: only API requests whose token carries a session id can be a
  -- view session; cron jobs, migrations and service-role writes skip the lookup.
  if position('session_id' in coalesce(current_setting('request.jwt.claims', true), '')) > 0
    and public.is_admin_view_session() then
    raise exception 'This is a read-only view of the account. Changes are disabled while an administrator is viewing it.'
      using errcode = '42501', hint = 'workora_view_only';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function public.guard_admin_view_session_writes() from public, anon, authenticated;

create or replace function public.attach_admin_view_session_guards()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  target record;
  attached integer := 0;
begin
  -- AFTER ROW, so writes that change nothing (an "expire anything overdue"
  -- update inside a read function, insert ... on conflict do nothing) still
  -- work for a view session, while any real change is refused and rolled back.
  for target in
    select namespace.nspname as schema_name, class.relname as table_name,
      exists (
        select 1 from pg_trigger trigger_row
        where trigger_row.tgrelid = class.oid and trigger_row.tgname = 'zz_guard_admin_view_session'
      ) as has_trigger
    from pg_class class
    join pg_namespace namespace on namespace.oid = class.relnamespace
    where (namespace.nspname = 'public' or (namespace.nspname = 'storage' and class.relname = 'objects'))
      and class.relkind in ('r', 'p')
      and not class.relispartition
      and not exists (
        select 1 from pg_trigger trigger_row
        where trigger_row.tgrelid = class.oid and trigger_row.tgname = 'zz_guard_admin_view_session'
          and (trigger_row.tgtype & 1) = 1   -- row level
          and (trigger_row.tgtype & 2) = 0   -- AFTER
      )
  loop
    if target.has_trigger then
      execute format('drop trigger zz_guard_admin_view_session on %I.%I', target.schema_name, target.table_name);
    end if;
    execute format(
      'create trigger zz_guard_admin_view_session after insert or update or delete on %I.%I '
      'for each row execute function public.guard_admin_view_session_writes()',
      target.schema_name, target.table_name
    );
    attached := attached + 1;
  end loop;
  return attached;
end;
$$;

revoke all on function public.attach_admin_view_session_guards() from public, anon, authenticated, service_role;

select public.attach_admin_view_session_guards();

-- 3. Ended or expired view sessions lose all API access ------------------------
-- PostgREST runs this before every request. It is a single indexed lookup and
-- only matters for tokens whose session_id is a recorded view session.

create or replace function public.workora_pre_request()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare session_value uuid := public.current_jwt_session_id();
begin
  if session_value is not null and exists (
    select 1 from public.admin_view_sessions view_session
    where view_session.auth_session_id = session_value
      and (view_session.ended_at is not null or view_session.expires_at <= now())
  ) then
    raise exception 'This read-only account view has ended.'
      using errcode = '42501', hint = 'workora_view_ended';
  end if;
end;
$$;

revoke all on function public.workora_pre_request() from public;
grant execute on function public.workora_pre_request() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request = 'public.workora_pre_request';
notify pgrst, 'reload config';

-- 4. Directory of accounts that can be viewed ------------------------------------
-- Inactive = suspended, restricted (any active restriction), onboarding not
-- finished, or no sign-in/activity for 30+ days. Accounts whose email was
-- never verified are listed as inactive but cannot be opened.

create or replace function public.admin_view_as_directory(
  p_role text,
  p_state text,
  p_query text,
  p_limit integer,
  p_offset integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  role_value text := case when p_role in ('client', 'freelancer') then p_role else 'freelancer' end;
  state_value text := case when p_state = 'inactive' then 'inactive' else 'active' end;
  query_value text := left(trim(coalesce(p_query, '')), 120);
  take integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  skip integer := greatest(coalesce(p_offset, 0), 0);
  result jsonb;
begin
  perform public.require_admin_permission('users.view_as', false);
  with people as (
    select profile.id, profile.email, profile.role, profile.account_status,
      profile.profile_review_status, profile.onboarding_completed, profile.created_at, profile.is_demo,
      coalesce(nullif(trim(profile.first_name || ' ' || profile.last_name), ''), nullif(profile.display_name, ''), nullif(profile.full_name, ''), split_part(profile.email, '@', 1)) as display_name,
      nullif(greatest(coalesce(profile.last_seen_at, '-infinity'::timestamptz), coalesce(auth_user.last_sign_in_at, '-infinity'::timestamptz)), '-infinity'::timestamptz) as last_seen_at,
      auth_user.email_confirmed_at is not null and profile.email_verified_at is not null as email_verified,
      array_remove(array[
        case when profile.account_status = 'suspended' then 'suspended' end,
        case when exists (
          select 1 from public.account_restrictions restriction
          where restriction.user_id = profile.id and restriction.status = 'active'
            and restriction.starts_at <= now() and (restriction.expires_at is null or restriction.expires_at > now())
        ) then 'restricted' end,
        case when profile.account_status = 'pending' or auth_user.email_confirmed_at is null then 'email_not_verified' end,
        case when not profile.onboarding_completed then 'not_onboarded' end,
        case when greatest(coalesce(profile.last_seen_at, '-infinity'::timestamptz), coalesce(auth_user.last_sign_in_at, '-infinity'::timestamptz)) < now() - interval '30 days'
          then 'no_recent_activity' end
      ], null) as inactive_reasons
    from public.profiles profile
    join auth.users auth_user on auth_user.id = profile.id
    where profile.role = role_value
      and not exists (select 1 from public.admin_memberships membership where membership.user_id = profile.id)
      and (query_value = ''
        or profile.email ilike '%' || query_value || '%'
        or profile.display_name ilike '%' || query_value || '%'
        or profile.full_name ilike '%' || query_value || '%'
        or (profile.first_name || ' ' || profile.last_name) ilike '%' || query_value || '%')
  ), counted as (
    select people.*, cardinality(inactive_reasons) = 0 as is_active from people
  ), filtered as (
    select * from counted where is_active = (state_value = 'active')
  )
  select jsonb_build_object(
    'role', role_value,
    'state', state_value,
    'total', (select count(*) from filtered),
    'counts', jsonb_build_object(
      'active', (select count(*) from counted where is_active),
      'inactive', (select count(*) from counted where not is_active)
    ),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', page.id, 'display_name', page.display_name, 'email', page.email, 'role', page.role,
        'account_status', page.account_status, 'profile_review_status', page.profile_review_status,
        'created_at', page.created_at, 'last_seen_at', page.last_seen_at, 'is_demo', page.is_demo,
        'inactive_reasons', to_jsonb(page.inactive_reasons),
        'can_view', page.email_verified
      ) order by page.display_name, page.id)
      from (select * from filtered order by display_name, id limit take offset skip) page
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

-- 5. Start (step 1, administrator token) ------------------------------------------

create or replace function public.admin_view_as_prepare(p_target_user_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_reason text := regexp_replace(trim(coalesce(p_reason, '')), '\s+', ' ', 'g');
  target public.profiles%rowtype;
  target_auth auth.users%rowtype;
  stale record;
  view_id uuid;
  expires_value timestamptz := now() + interval '30 minutes';
begin
  if public.is_admin_view_session() then
    raise exception 'A read-only view cannot start another view' using errcode = '42501';
  end if;
  perform public.require_admin_permission('users.view_as', true);
  if length(clean_reason) < 10 or length(clean_reason) > 1000 then
    raise exception 'Explain why you need to view this account (at least 10 characters)' using errcode = '22023';
  end if;
  if p_target_user_id is null or p_target_user_id = auth.uid() then
    raise exception 'Choose a client or freelancer account to view' using errcode = '22023';
  end if;
  select * into target from public.profiles where id = p_target_user_id;
  if not found then raise exception 'Account not found' using errcode = 'P0002'; end if;
  if target.role not in ('client', 'freelancer')
    or exists (select 1 from public.admin_memberships where user_id = p_target_user_id) then
    raise exception 'Administrator accounts can never be viewed as a user' using errcode = '42501';
  end if;
  select * into target_auth from auth.users where id = p_target_user_id;
  if target_auth.email_confirmed_at is null or target.email_verified_at is null then
    raise exception 'This account never verified its email, so there is nothing to view yet' using errcode = '22023';
  end if;
  if target_auth.banned_until is not null and target_auth.banned_until > now() then
    raise exception 'This account is banned at sign-in level and cannot be viewed' using errcode = '22023';
  end if;
  if (select count(*) from public.admin_view_sessions
      where admin_user_id = auth.uid() and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many account views in the last hour. Try again later.' using errcode = '22023';
  end if;

  -- One open view per administrator: end any earlier one.
  for stale in
    select id, auth_session_id from public.admin_view_sessions
    where admin_user_id = auth.uid() and ended_at is null
  loop
    update public.admin_view_sessions set ended_at = now(), end_reason = 'superseded' where id = stale.id;
    if stale.auth_session_id is not null then delete from auth.sessions where id = stale.auth_session_id; end if;
  end loop;

  insert into public.admin_view_sessions (
    admin_user_id, target_user_id, reason, expires_at, target_previous_last_sign_in_at
  ) values (auth.uid(), p_target_user_id, clean_reason, expires_value, target_auth.last_sign_in_at)
  returning id into view_id;

  perform public.append_admin_action('admin.view_as_started', 'admin_view_sessions', view_id,
    p_target_user_id, clean_reason, null,
    jsonb_build_object('view_id', view_id, 'target_user_id', p_target_user_id, 'expires_at', expires_value),
    jsonb_build_object('read_only', true, 'minutes', 30));

  return jsonb_build_object(
    'view_id', view_id,
    'target_user_id', p_target_user_id,
    'target_email', target.email,
    'target_role', target.role,
    'target_name', coalesce(nullif(trim(target.first_name || ' ' || target.last_name), ''), nullif(target.display_name, ''), nullif(target.full_name, ''), split_part(target.email, '@', 1)),
    'expires_at', expires_value
  );
end;
$$;

-- 6. Activate (step 2, service role only) --------------------------------------------

create or replace function public.admin_view_as_activate(p_view_id uuid, p_auth_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  view_row public.admin_view_sessions%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Trusted service execution is required' using errcode = '42501';
  end if;
  select * into view_row from public.admin_view_sessions where id = p_view_id for update;
  if not found or view_row.ended_at is not null or view_row.auth_session_id is not null then
    raise exception 'This view request is no longer valid' using errcode = '22023';
  end if;
  if view_row.created_at < now() - interval '2 minutes' then
    raise exception 'This view request took too long to start' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.sessions where id = p_auth_session_id and user_id = view_row.target_user_id) then
    raise exception 'The minted session does not belong to the target account' using errcode = '22023';
  end if;

  update public.admin_view_sessions
  set auth_session_id = p_auth_session_id, started_at = now(), expires_at = now() + interval '30 minutes'
  where id = p_view_id
  returning * into view_row;

  -- The refresh token stops working at expiry even if the browser is closed.
  update auth.sessions set not_after = view_row.expires_at where id = p_auth_session_id;
  -- Viewing an account must not make it look recently active.
  update auth.users set last_sign_in_at = view_row.target_previous_last_sign_in_at
  where id = view_row.target_user_id;

  return jsonb_build_object('view_id', view_row.id, 'expires_at', view_row.expires_at);
end;
$$;

-- 7. End (service role on behalf of the admin or the view session) --------------------

create or replace function public.record_admin_view_end(p_view public.admin_view_sessions, p_end_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare action_id uuid;
begin
  -- Ending a view reduces access, so it never needs a fresh authenticator
  -- code; it is written straight to the audit tables (like trusted tooling).
  insert into public.admin_actions (
    admin_user_id, action_type, target_table, target_record_id, target_user_id, reason, metadata,
    before_values, after_values
  ) values (
    p_view.admin_user_id, 'admin.view_as_ended', 'admin_view_sessions', p_view.id, p_view.target_user_id,
    'Read-only account view ended (' || p_end_reason || ')',
    jsonb_build_object('end_reason', p_end_reason, 'view_id', p_view.id),
    null, jsonb_build_object('ended_at', p_view.ended_at, 'end_reason', p_end_reason)
  ) returning id into action_id;
  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, new_values, context)
  values (
    p_view.admin_user_id, 'admin.view_as_ended', 'admin_view_sessions', p_view.id,
    jsonb_build_object('ended_at', p_view.ended_at, 'end_reason', p_end_reason),
    jsonb_build_object('admin_action_id', action_id, 'target_user_id', p_view.target_user_id)
  );
end;
$$;

create or replace function public.admin_view_as_close(
  p_view_id uuid,
  p_caller_user_id uuid,
  p_caller_session_id uuid,
  p_end_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  view_row public.admin_view_sessions%rowtype;
  reason_value text := case when p_end_reason in ('exit', 'expired', 'failed') then p_end_reason else 'exit' end;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Trusted service execution is required' using errcode = '42501';
  end if;
  select * into view_row from public.admin_view_sessions where id = p_view_id for update;
  if not found then raise exception 'View not found' using errcode = 'P0002'; end if;
  if p_caller_user_id is distinct from view_row.admin_user_id
    and (p_caller_session_id is null or p_caller_session_id is distinct from view_row.auth_session_id)
    and reason_value <> 'failed' then
    raise exception 'Only the administrator who started this view can end it' using errcode = '42501';
  end if;
  if view_row.auth_session_id is not null then
    delete from auth.sessions where id = view_row.auth_session_id;
  end if;
  if view_row.ended_at is null then
    update public.admin_view_sessions
    set ended_at = now(),
        end_reason = case when expires_at <= now() then 'expired' else reason_value end
    where id = p_view_id
    returning * into view_row;
    perform public.record_admin_view_end(view_row, view_row.end_reason);
  end if;
  return jsonb_build_object('view_id', view_row.id, 'ended_at', view_row.ended_at, 'end_reason', view_row.end_reason);
end;
$$;

-- Ends views whose browser was closed. Runs every five minutes.
create or replace function public.admin_view_as_expire_stale()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  view_row public.admin_view_sessions%rowtype;
  ended integer := 0;
begin
  for view_row in
    update public.admin_view_sessions
    set ended_at = now(), end_reason = case when auth_session_id is null then 'failed' else 'expired' end
    where ended_at is null and (expires_at <= now() or (auth_session_id is null and created_at < now() - interval '5 minutes'))
    returning *
  loop
    if view_row.auth_session_id is not null then delete from auth.sessions where id = view_row.auth_session_id; end if;
    perform public.record_admin_view_end(view_row, view_row.end_reason);
    ended := ended + 1;
  end loop;
  return ended;
end;
$$;

-- 8. Status for the browser bar and history ----------------------------------------------

create or replace function public.admin_view_as_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'view_id', view_row.id,
    'expires_at', view_row.expires_at,
    'ended_at', view_row.ended_at,
    'active', view_row.ended_at is null and view_row.expires_at > now()
  )
  from public.admin_view_sessions view_row
  where public.current_jwt_session_id() is not null
    and view_row.auth_session_id = public.current_jwt_session_id()
$$;

create or replace function public.admin_view_as_history(p_limit integer, p_offset integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  take integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  skip integer := greatest(coalesce(p_offset, 0), 0);
  see_all boolean;
begin
  perform public.require_admin_permission('users.view_as', false);
  see_all := public.admin_has_permission('audit.read');
  return coalesce((
    select jsonb_agg(row_value order by row_value.started_at desc)
    from (
      select view_row.id, view_row.started_at, view_row.expires_at, view_row.ended_at, view_row.end_reason,
        view_row.reason, view_row.target_user_id,
        coalesce(nullif(admin_profile.display_name, ''), admin_profile.email) as admin_name,
        coalesce(nullif(trim(target_profile.first_name || ' ' || target_profile.last_name), ''), nullif(target_profile.display_name, ''), target_profile.email) as target_name,
        target_profile.role as target_role,
        view_row.ended_at is null and view_row.expires_at > now() and view_row.auth_session_id is not null as is_open
      from public.admin_view_sessions view_row
      left join public.profiles admin_profile on admin_profile.id = view_row.admin_user_id
      left join public.profiles target_profile on target_profile.id = view_row.target_user_id
      where see_all or view_row.admin_user_id = auth.uid()
      order by view_row.started_at desc
      limit take offset skip
    ) row_value
  ), '[]'::jsonb);
end;
$$;

-- 9. Privileges and schedule --------------------------------------------------------------

revoke all on function public.admin_view_as_directory(text, text, text, integer, integer) from public, anon;
revoke all on function public.admin_view_as_prepare(uuid, text) from public, anon;
revoke all on function public.admin_view_as_status() from public, anon;
revoke all on function public.admin_view_as_history(integer, integer) from public, anon;
grant execute on function public.admin_view_as_directory(text, text, text, integer, integer) to authenticated;
grant execute on function public.admin_view_as_prepare(uuid, text) to authenticated;
grant execute on function public.admin_view_as_status() to authenticated;
grant execute on function public.admin_view_as_history(integer, integer) to authenticated;

revoke all on function public.admin_view_as_activate(uuid, uuid) from public, anon, authenticated;
revoke all on function public.admin_view_as_close(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.record_admin_view_end(public.admin_view_sessions, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_view_as_expire_stale() from public, anon, authenticated;
grant execute on function public.admin_view_as_activate(uuid, uuid) to service_role;
grant execute on function public.admin_view_as_close(uuid, uuid, uuid, text) to service_role;
grant execute on function public.admin_view_as_expire_stale() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'goworkora-admin-view-as-expiry') then
      perform cron.unschedule('goworkora-admin-view-as-expiry');
    end if;
    perform cron.schedule('goworkora-admin-view-as-expiry', '*/5 * * * *', 'select public.admin_view_as_expire_stale()');
  end if;
end;
$$;
