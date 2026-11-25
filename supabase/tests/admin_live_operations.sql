begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(49);

create or replace function pg_temp.as_admin(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal2',
    'session_id', gen_random_uuid()::text,
    'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint))
  )::text, true);
end;
$$;

create or replace function pg_temp.as_member(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal1', 'iat', extract(epoch from now())::bigint,
    'session_id', gen_random_uuid()::text)::text, true);
end;
$$;

create or replace function pg_temp.as_postgres()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
  crypt('local-test-only', gen_salt('bf')), now(), now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('role', role, 'full_name', name), now(), now(), '', '', '', ''
from (values
  ('0f100000-0000-4000-8000-000000000001'::uuid, 'live-super@test.invalid', 'client', 'Live Super'),
  ('0f200000-0000-4000-8000-000000000001'::uuid, 'live-support@test.invalid', 'client', 'Live Support'),
  ('0f300000-0000-4000-8000-000000000001'::uuid, 'live-finance@test.invalid', 'client', 'Live Finance'),
  ('0f400000-0000-4000-8000-000000000001'::uuid, 'live-client@test.invalid', 'client', 'Live Client'),
  ('0f500000-0000-4000-8000-000000000001'::uuid, 'live-freelancer@test.invalid', 'freelancer', 'Live Freelancer')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set role = 'admin', account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_visibility = 'private'
where id in ('0f100000-0000-4000-8000-000000000001', '0f200000-0000-4000-8000-000000000001', '0f300000-0000-4000-8000-000000000001');
update public.profiles set account_status = 'active', email_verified_at = now(), profile_review_status = 'approved'
where id in ('0f400000-0000-4000-8000-000000000001', '0f500000-0000-4000-8000-000000000001');
select set_config('workora.allow_admin_moderation', 'off', true);
insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('0f100000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool'),
       ('0f200000-0000-4000-8000-000000000001', 'support_admin', 'active', 'trusted_tool'),
       ('0f300000-0000-4000-8000-000000000001', 'finance_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;

-- Schema ------------------------------------------------------------------------------

select ok((select bool_and(relrowsecurity and relforcerowsecurity) from pg_class
  where oid in ('public.admin_live_events'::regclass, 'public.support_request_replies'::regclass)),
  'row level security is forced on the new tables');
select ok(has_table_privilege('authenticated', 'public.admin_live_events', 'select')
  and not has_table_privilege('authenticated', 'public.admin_live_events', 'insert')
  and not has_table_privilege('anon', 'public.admin_live_events', 'select')
  and not has_table_privilege('authenticated', 'public.support_request_replies', 'select'),
  'administrators may only read live signals; replies are RPC-only');
select is((select count(*)::int from pg_trigger where tgname = 'zz_guard_admin_view_session'
  and tgrelid in ('public.admin_live_events'::regclass, 'public.support_request_replies'::regclass)), 2,
  'both new tables carry the view-as write guard');
select ok(exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'admin_live_events'),
  'live signals are published to realtime');
select ok((select bool_and(prosecdef and proconfig @> array['search_path=""']) from pg_proc
  where pronamespace = 'public'::regnamespace and proname in ('admin_notify_admins', 'notify_member_safely', 'admin_queue_notify',
    'admin_account_requests', 'admin_decide_account_request', 'admin_reply_support_request', 'admin_support_replies',
    'admin_live_signal', 'admin_triage_summary')),
  'every new function is security definer with an empty search_path');
select ok(not has_function_privilege('authenticated', 'public.admin_notify_admins(text, text, text, text, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.notify_member_safely(uuid, text, text, text, text, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.admin_decide_account_request(uuid, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_reply_support_request(uuid, text, text)', 'execute'),
  'internal helpers are not callable and admin RPCs are closed to visitors');
select ok((select count(*)::int from pg_trigger where tgname = 'admin_live_signal') >= 19, 'at least nineteen tables send live signals');
select is(public.admin_live_area_permission('support'), 'support.read', 'support signals need support.read');
select is(public.admin_live_area_permission('payments'), 'finance.read', 'payment signals need finance.read');

-- Member actions notify admins and signal live pages ---------------------------------------

select pg_temp.as_member('0f400000-0000-4000-8000-000000000001');
set local role authenticated;
insert into public.support_requests (id, user_id, category, subject, description)
values ('0f600000-0000-4000-8000-000000000001', '0f400000-0000-4000-8000-000000000001', 'payment', 'Live card declined', 'My card was declined when funding the milestone.');
select ok(public.request_account_change('deactivation', 'Moving on, please deactivate.') is not null, 'the member asks to deactivate');
insert into public.user_reports (reporter_user_id, reported_user_id, category, description)
values ('0f400000-0000-4000-8000-000000000001', '0f500000-0000-4000-8000-000000000001', 'spam', 'Sends unsolicited links.');
select is((select count(*)::int from public.admin_live_events), 0, 'members see no live signals');
reset role;

select pg_temp.as_postgres();
select ok(exists (select 1 from public.notifications where user_id = '0f200000-0000-4000-8000-000000000001' and notification_type = 'admin_support_request'),
  'support administrators are told about the new request');
select ok(not exists (select 1 from public.notifications where user_id = '0f300000-0000-4000-8000-000000000001' and notification_type = 'admin_support_request'),
  'finance administrators are not');
select ok(exists (select 1 from public.notifications where user_id = '0f100000-0000-4000-8000-000000000001' and notification_type = 'admin_account_request'),
  'administrators who can restrict accounts are told about account requests');
select ok(exists (select 1 from public.notifications where user_id = '0f100000-0000-4000-8000-000000000001' and notification_type = 'admin_safety_report'),
  'trust administrators are told about safety reports');
select ok(exists (select 1 from public.admin_live_events where area = 'support' and entity_id = '0f600000-0000-4000-8000-000000000001'),
  'the support request sent a live signal with only its id');
select ok(exists (select 1 from public.admin_live_events where area = 'account-requests') and exists (select 1 from public.admin_live_events where area = 'reports'),
  'account requests and reports send live signals');
select is((select array_agg(column_name::text order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = 'admin_live_events'),
  array['id', 'area', 'entity_id', 'created_at'], 'signals carry no member data');

-- Who can read which signals -----------------------------------------------------------------

select pg_temp.as_admin('0f300000-0000-4000-8000-000000000001');
set local role authenticated;
select is((select count(*)::int from public.admin_live_events where area = 'support'), 0, 'finance cannot read support signals');
reset role;
select pg_temp.as_admin('0f200000-0000-4000-8000-000000000001');
set local role authenticated;
select ok((select count(*) from public.admin_live_events where area = 'support') >= 1, 'support can read support signals');
select is((select count(*)::int from public.admin_live_events where area = 'reports'), 0, 'support cannot read trust signals');
reset role;

-- Today ---------------------------------------------------------------------------------------

select pg_temp.as_admin('0f100000-0000-4000-8000-000000000001');
set local role authenticated;
select ok((select (queue ->> 'count')::int >= 1 from jsonb_array_elements(public.admin_triage_summary() -> 'queues') queue where queue ->> 'key' = 'account-requests'),
  'Today counts open account requests');
select ok((select bool_and(key = any(array['approvals', 'support', 'disputes', 'reports', 'messages', 'talent-requests', 'contracts', 'payments',
    'account-requests', 'restrictions', 'companies', 'delivery', 'admin-team', 'credits', 'enquiries']))
  from (select queue ->> 'key' as key from jsonb_array_elements(public.admin_triage_summary() -> 'queues') queue) keys),
  'Today only returns known queues');
select ok((select count(*) from jsonb_array_elements(public.admin_triage_summary() -> 'queues') queue
  where queue ->> 'key' in ('companies', 'delivery', 'admin-team', 'restrictions')) = 4, 'a super administrator sees the new queues');
reset role;
select pg_temp.as_admin('0f200000-0000-4000-8000-000000000001');
set local role authenticated;
select ok(not exists (select 1 from jsonb_array_elements(public.admin_triage_summary() -> 'queues') queue where queue ->> 'key' in ('account-requests', 'delivery')),
  'support administrators do not see account or delivery queues');
reset role;

-- Account requests ------------------------------------------------------------------------------

select pg_temp.as_admin('0f200000-0000-4000-8000-000000000001');
set local role authenticated;
select ok((public.admin_account_requests('open', 10, 0) ->> 'total')::int >= 1, 'support can see the account request queue');
select throws_ok($$select public.admin_decide_account_request((select id from public.account_requests where user_id = '0f400000-0000-4000-8000-000000000001' limit 1), 'review', null, 'Support trying to review')$$,
  '42501', null, 'but cannot decide on it');
reset role;

select pg_temp.as_admin('0f100000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.admin_decide_account_request((select id from public.account_requests where user_id = '0f400000-0000-4000-8000-000000000001' limit 1), 'review', null, 'short')$$,
  '22023', 'Enter a reason of at least 10 characters.', 'a reason is required');
select is(public.admin_decide_account_request((select id from public.account_requests where user_id = '0f400000-0000-4000-8000-000000000001' limit 1), 'review', null, 'Looking at the deactivation request') ->> 'status',
  'under_review', 'the request moves to review');
select is(public.admin_decide_account_request((select id from public.account_requests where user_id = '0f400000-0000-4000-8000-000000000001' limit 1), 'complete', 'All the best.', 'Member confirmed by email') ->> 'status',
  'completed', 'completing it deactivates the account');
select throws_ok($$select public.admin_decide_account_request((select id from public.account_requests where user_id = '0f400000-0000-4000-8000-000000000001' limit 1), 'decline', null, 'Too late to decline now')$$,
  '23514', 'This request is already closed.', 'a closed request cannot change');
reset role;

select pg_temp.as_postgres();
select is((select account_status from public.profiles where id = '0f400000-0000-4000-8000-000000000001'), 'deactivated', 'the account is deactivated');
select ok((select body like '%All the best.' from public.notifications where user_id = '0f400000-0000-4000-8000-000000000001' and notification_type = 'account_request_completed'),
  'the member is told, with the optional message');
select ok(exists (select 1 from public.notifications where user_id = '0f400000-0000-4000-8000-000000000001' and notification_type = 'account_request_under_review'),
  'the member was told the request is under review');
select is((select count(*)::int from public.admin_actions where action_type like 'account_request.%' and target_user_id = '0f400000-0000-4000-8000-000000000001'), 2,
  'both decisions are audited');

-- Support replies -------------------------------------------------------------------------------

select pg_temp.as_admin('0f200000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.admin_reply_support_request('0f600000-0000-4000-8000-000000000001', 'Please try another card; we have flagged it.', 'waiting_for_user') ->> 'status',
  'waiting_for_user', 'support replies and moves the request');
select is(jsonb_array_length(public.admin_support_replies('0f600000-0000-4000-8000-000000000001')), 1, 'the reply is kept');
select throws_ok($$select public.admin_reply_support_request('0f600000-0000-4000-8000-000000000001', ' ', null)$$,
  '22023', 'Write a reply between 2 and 4,000 characters.', 'an empty reply is refused');
reset role;
select pg_temp.as_postgres();
select is((select body from public.notifications where user_id = '0f400000-0000-4000-8000-000000000001' and notification_type = 'support_request_reply'),
  'Please try another card; we have flagged it.', 'the member receives the reply');
select is((select count(*)::int from public.notifications where user_id = '0f400000-0000-4000-8000-000000000001' and notification_type = 'support_request_updated'), 0,
  'a reply that changes the status sends one notice, not two');

select pg_temp.as_admin('0f200000-0000-4000-8000-000000000001');
set local role authenticated;
select ok((public.admin_resource_action('support', '0f600000-0000-4000-8000-000000000001', 'resolved', 'Card issue fixed by the bank') ->> 'status') = 'resolved',
  'support resolves the request');
reset role;
select pg_temp.as_postgres();
select ok(exists (select 1 from public.notifications where user_id = '0f400000-0000-4000-8000-000000000001' and notification_type = 'support_request_updated'
  and title like '%resolved'), 'the member is told the request is resolved');

-- Company verification and job moderation tell the member ----------------------------------------

insert into public.companies (id, owner_user_id, name, slug) values ('0f700000-0000-4000-8000-000000000001', '0f400000-0000-4000-8000-000000000001', 'Live Check Ltd', 'live-check-ltd');
select ok(exists (select 1 from public.notifications where user_id = '0f100000-0000-4000-8000-000000000001' and notification_type = 'admin_company_created'),
  'a new company tells the company administrators');
select pg_temp.as_admin('0f100000-0000-4000-8000-000000000001');
set local role authenticated;
select ok((public.admin_resource_action('company', '0f700000-0000-4000-8000-000000000001', 'verify', 'Registry entry matches the website') ->> 'verification_status') = 'verified',
  'the company is verified');
reset role;
select pg_temp.as_postgres();
select ok(exists (select 1 from public.notifications where user_id = '0f400000-0000-4000-8000-000000000001' and notification_type = 'company_verification_verified'),
  'the owner is told the company is verified');

-- Scheduled housekeeping releases expired restrictions ------------------------------------------

insert into public.account_restrictions (user_id, scope, reason_code, administrator_reason, created_by_user_id, starts_at, expires_at)
values ('0f500000-0000-4000-8000-000000000001', 'messaging', 'policy_review', 'Temporary messaging hold for testing', '0f100000-0000-4000-8000-000000000001',
  now() - interval '2 days', now() - interval '1 hour');
select ok((public.run_scheduled_admin_housekeeping() ->> 'expired_restrictions')::int >= 1, 'housekeeping releases a restriction past its end');
select is((select status from public.account_restrictions where user_id = '0f500000-0000-4000-8000-000000000001' and scope = 'messaging'), 'expired',
  'the restriction is marked expired');
select ok(exists (select 1 from cron.job where jobname = 'goworkora-admin-housekeeping') or not exists (select 1 from pg_extension where extname = 'pg_cron'),
  'housekeeping is scheduled');
select pg_temp.as_admin('0f100000-0000-4000-8000-000000000001');
select throws_ok($$select public.run_scheduled_admin_housekeeping()$$, '42501', null, 'housekeeping refuses to run inside a user session');

select * from finish();
rollback;
