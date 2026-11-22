begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(30);

create or replace function pg_temp.claims(p_user_id uuid, p_session uuid, p_aal text default 'aal1', p_recent boolean default true)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user_id::text, 'role', 'authenticated', 'aal', p_aal, 'session_id', p_session::text,
    'amr', jsonb_build_array(jsonb_build_object('method', case when p_aal = 'aal2' then 'totp' else 'otp' end,
      'timestamp', extract(epoch from now() - case when p_recent then interval '0' else interval '1 hour' end)::bigint))
  )::text, true);
end;
$$;

create or replace function pg_temp.service()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
end;
$$;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
  crypt('local-test-only', gen_salt('bf')), confirmed, now() - interval '40 days',
  '{"provider":"email","providers":["email"]}', jsonb_build_object('role', role_value, 'full_name', 'View Test'), now(), now(), '', '', '', ''
from (values
  ('b1000000-0000-4000-8000-000000000001'::uuid, 'view-admin@test.invalid', 'client', now()),
  ('b2000000-0000-4000-8000-000000000001'::uuid, 'view-freelancer@test.invalid', 'freelancer', now()),
  ('b3000000-0000-4000-8000-000000000001'::uuid, 'view-unverified@test.invalid', 'client', null::timestamptz),
  ('b4000000-0000-4000-8000-000000000001'::uuid, 'view-auditor@test.invalid', 'client', now()),
  ('b5000000-0000-4000-8000-000000000001'::uuid, 'view-content@test.invalid', 'client', now())
) as people(id, email, role_value, confirmed);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set role = 'admin', account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_visibility = 'private'
where id in ('b1000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000001', 'b5000000-0000-4000-8000-000000000001');
update public.profiles set account_status = 'active', email_verified_at = now(), onboarding_completed = true
where id = 'b2000000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);
insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('b1000000-0000-4000-8000-000000000001', 'support_admin', 'active', 'trusted_tool'),
       ('b4000000-0000-4000-8000-000000000001', 'auditor', 'active', 'trusted_tool'),
       ('b5000000-0000-4000-8000-000000000001', 'content_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;

-- Every table is guarded ---------------------------------------------------------------
-- New tables must call public.attach_admin_view_session_guards(); this fails otherwise.
select is(
  (select coalesce(array_agg(class.relname::text order by class.relname), '{}')
   from pg_class class join pg_namespace namespace on namespace.oid = class.relnamespace
   where namespace.nspname = 'public' and class.relkind in ('r', 'p') and not class.relispartition
     and not exists (select 1 from pg_trigger t where t.tgrelid = class.oid and t.tgname = 'zz_guard_admin_view_session')),
  '{}'::text[], 'every public table has the read-only view guard');
select ok(exists (select 1 from pg_trigger where tgrelid = 'storage.objects'::regclass and tgname = 'zz_guard_admin_view_session'),
  'storage.objects has the read-only view guard');
select ok(exists (select 1 from pg_roles where rolname = 'authenticator'
  and 'pgrst.db_pre_request=public.workora_pre_request' = any(rolconfig)), 'the PostgREST pre-request hook is configured');

-- Directory -------------------------------------------------------------------------------
select pg_temp.claims('b1000000-0000-4000-8000-000000000001', gen_random_uuid(), 'aal2');
set local role authenticated;
select ok((public.admin_view_as_directory('freelancer', 'inactive', 'view-freelancer', 10, 0) -> 'rows') @> '[{"email":"view-freelancer@test.invalid"}]',
  'a freelancer with no sign-in for 30 days is listed as inactive');
select ok((public.admin_view_as_directory('freelancer', 'inactive', 'view-freelancer', 10, 0) -> 'rows' -> 0 -> 'inactive_reasons') ? 'no_recent_activity',
  'the inactive reason is shown');
select is(jsonb_array_length(public.admin_view_as_directory('client', 'active', 'view-admin', 10, 0) -> 'rows')
  + jsonb_array_length(public.admin_view_as_directory('client', 'inactive', 'view-admin', 10, 0) -> 'rows'),
  0, 'administrator accounts are never listed');
reset role;
select pg_temp.claims('b5000000-0000-4000-8000-000000000001', gen_random_uuid(), 'aal2');
set local role authenticated;
select throws_ok($$select public.admin_view_as_directory('client', 'active', '', 10, 0)$$, '42501', null,
  'a role without users.view_as cannot list accounts');
select throws_ok($$select public.admin_view_as_prepare('b2000000-0000-4000-8000-000000000001', 'Content admin trying to view')$$, '42501', null,
  'a role without users.view_as cannot start a view');

-- Start rules -------------------------------------------------------------------------------
reset role;
select pg_temp.claims('b1000000-0000-4000-8000-000000000001', gen_random_uuid(), 'aal2', false);
set local role authenticated;
select throws_ok($$select public.admin_view_as_prepare('b2000000-0000-4000-8000-000000000001', 'Checking the freelancer dashboard')$$,
  '42501', 'Recent administrator MFA verification is required', 'starting a view needs a recent authenticator code');
reset role;
select pg_temp.claims('b1000000-0000-4000-8000-000000000001', gen_random_uuid(), 'aal2');
set local role authenticated;
select throws_ok($$select public.admin_view_as_prepare('b2000000-0000-4000-8000-000000000001', 'too short')$$,
  '22023', 'Explain why you need to view this account (at least 10 characters)', 'a written reason is required');
select throws_ok($$select public.admin_view_as_prepare('b4000000-0000-4000-8000-000000000001', 'Trying to view another administrator')$$,
  '42501', 'Administrator accounts can never be viewed as a user', 'administrator accounts can never be viewed');
select throws_ok($$select public.admin_view_as_prepare('b3000000-0000-4000-8000-000000000001', 'Viewing an unverified client account')$$,
  '22023', 'This account never verified its email, so there is nothing to view yet', 'unverified accounts cannot be viewed');

create temp table view_start as
select public.admin_view_as_prepare('b2000000-0000-4000-8000-000000000001', 'Support ticket about the dashboard') as result;
select ok((select (result ->> 'view_id') is not null from view_start), 'an eligible view is prepared');
select ok(exists (select 1 from public.admin_actions where action_type = 'admin.view_as_started'
  and target_user_id = 'b2000000-0000-4000-8000-000000000001'), 'starting a view is audited');
select throws_ok(format('select public.admin_view_as_activate(%L, gen_random_uuid())', (select result ->> 'view_id' from view_start)),
  '42501', null, 'only the service role activates a view');

-- Activate with a real auth session row for the target.
reset role;
insert into auth.sessions (id, user_id, created_at, updated_at, aal)
values ('c1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', now(), now(), 'aal1');
select pg_temp.service();
select lives_ok(format('select public.admin_view_as_activate(%L, %L)', (select result ->> 'view_id' from view_start), 'c1000000-0000-4000-8000-000000000001'),
  'the service role activates the view with the minted session');
reset role;
select ok((select not_after is not null and not_after <= now() + interval '30 minutes 5 seconds'
  from auth.sessions where id = 'c1000000-0000-4000-8000-000000000001'), 'the auth session is capped at 30 minutes');
select ok((select last_sign_in_at < now() - interval '2 days' from auth.users where id = 'b2000000-0000-4000-8000-000000000001'),
  'viewing does not make the account look recently active');

-- Writes are blocked for the view session --------------------------------------------------
insert into public.notifications (user_id, notification_type, title)
values ('b2000000-0000-4000-8000-000000000001', 'test', 'Unread test notification');
select pg_temp.claims('b2000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001');
set local role authenticated;
select ok(public.is_admin_view_session(), 'the view session is recognised');
select ok((select count(*) from public.profiles where id = 'b2000000-0000-4000-8000-000000000001') = 1, 'the view session can read the account');
select throws_ok($$update public.profiles set headline = 'changed by view' where id = 'b2000000-0000-4000-8000-000000000001'$$,
  '42501', 'This is a read-only view of the account. Changes are disabled while an administrator is viewing it.',
  'a table write from the view session is refused');
select lives_ok($$update public.profiles set headline = 'x' where id = 'b2000000-0000-4000-8000-000000000001' and false$$,
  'a write that changes nothing still works, so read functions keep working');
select throws_ok($$select public.mark_all_notifications_read()$$, '42501', null,
  'a SECURITY DEFINER function that writes is refused too');
select lives_ok($$select public.workora_pre_request()$$, 'an active view passes the pre-request check');
reset role;

-- A normal session of the same member is not affected.
select pg_temp.claims('b2000000-0000-4000-8000-000000000001', gen_random_uuid());
set local role authenticated;
select ok(not public.is_admin_view_session(), 'the member''s own session is not a view session');
reset role;

-- Expiry ------------------------------------------------------------------------------------
update public.admin_view_sessions set started_at = now() - interval '31 minutes', expires_at = now() - interval '1 minute'
where id = (select (result ->> 'view_id')::uuid from view_start);
select pg_temp.claims('b2000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.workora_pre_request()$$, '42501', 'This read-only account view has ended.',
  'an expired view loses all API access');
select throws_ok($$update public.profiles set headline = 'after expiry' where id = 'b2000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'an expired view still cannot write');
reset role;
-- The cron job runs without any API token.
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', '', true);
select ok(public.admin_view_as_expire_stale() >= 1, 'the cron job ends the expired view');
select ok(not exists (select 1 from auth.sessions where id = 'c1000000-0000-4000-8000-000000000001'),
  'the expired view''s auth session (and refresh token) is deleted');
select ok(exists (select 1 from public.admin_actions where action_type = 'admin.view_as_ended'
  and target_user_id = 'b2000000-0000-4000-8000-000000000001'), 'ending a view is audited');

select * from finish();
rollback;
