begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(65);

create or replace function pg_temp.as_admin(p_user_id uuid, p_recent boolean default true)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal2',
    'session_id', gen_random_uuid()::text,
    'amr', jsonb_build_array(jsonb_build_object('method', 'totp',
      'timestamp', extract(epoch from now() - case when p_recent then interval '0' else interval '1 hour' end)::bigint))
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
    'sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal1', 'session_id', gen_random_uuid()::text)::text, true);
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

-- Local-only identities: super, support, finance and trust & safety
-- administrators, a pending freelancer and an approved client with a company.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
  crypt('local-test-only', gen_salt('bf')), now(), now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('role', role, 'full_name', name), now(), now(), '', '', '', ''
from (values
  ('0c100000-0000-4000-8000-000000000001'::uuid, 'ops-super@test.invalid', 'client', 'Ops Super'),
  ('0c200000-0000-4000-8000-000000000001'::uuid, 'ops-support@test.invalid', 'client', 'Ops Support'),
  ('0c300000-0000-4000-8000-000000000001'::uuid, 'ops-finance@test.invalid', 'client', 'Ops Finance'),
  ('0c400000-0000-4000-8000-000000000001'::uuid, 'ops-trust@test.invalid', 'client', 'Ops Trust'),
  ('0c500000-0000-4000-8000-000000000001'::uuid, 'ops-freelancer@test.invalid', 'freelancer', 'Pending Freelancer'),
  ('0c600000-0000-4000-8000-000000000001'::uuid, 'ops-client@test.invalid', 'client', 'Approved Client')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set role = 'admin', account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_visibility = 'private'
where id in ('0c100000-0000-4000-8000-000000000001', '0c200000-0000-4000-8000-000000000001',
             '0c300000-0000-4000-8000-000000000001', '0c400000-0000-4000-8000-000000000001');
update public.profiles set account_status = 'active', email_verified_at = now()
where id in ('0c500000-0000-4000-8000-000000000001', '0c600000-0000-4000-8000-000000000001');
select set_config('workora.allow_admin_moderation', 'off', true);
update public.profiles set profile_review_status = 'pending', profile_review_submitted_at = now() - interval '10 days',
  full_name = 'Pending Freelancer'
where id = '0c500000-0000-4000-8000-000000000001';
update public.profiles set profile_review_status = 'approved', full_name = 'Approved Client'
where id = '0c600000-0000-4000-8000-000000000001';
insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('0c100000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool'),
       ('0c200000-0000-4000-8000-000000000001', 'support_admin', 'active', 'trusted_tool'),
       ('0c300000-0000-4000-8000-000000000001', 'finance_admin', 'active', 'trusted_tool'),
       ('0c400000-0000-4000-8000-000000000001', 'trust_safety_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;

insert into public.companies (id, owner_user_id, name, slug)
values ('0c700000-0000-4000-8000-000000000001', '0c600000-0000-4000-8000-000000000001', 'Zebracorn Logistics Ops', 'zebracorn-logistics-ops');
insert into public.client_profiles (user_id, company_id) values ('0c600000-0000-4000-8000-000000000001', '0c700000-0000-4000-8000-000000000001')
on conflict (user_id) do update set company_id = excluded.company_id;
insert into public.support_requests (id, user_id, category, subject, description, priority)
values ('0c800000-0000-4000-8000-000000000001', '0c600000-0000-4000-8000-000000000001', 'payment',
  'Cannot fund milestone', 'My card keeps getting declined when I fund the first milestone.', 'high');

-- Schema and privileges ------------------------------------------------------------

select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.admin_notes'::regclass),
  'row level security is on and forced for admin notes');
select ok(not has_table_privilege('authenticated', 'public.admin_notes', 'select')
  and not has_table_privilege('authenticated', 'public.admin_notes', 'insert')
  and not has_table_privilege('anon', 'public.admin_notes', 'select'),
  'members and visitors have no direct access to admin notes');
select is((select count(*)::int from pg_trigger where tgname = 'zz_guard_admin_view_session' and tgrelid = 'public.admin_notes'::regclass),
  1, 'admin notes carry the view-as write guard');
select ok(not has_function_privilege('anon', 'public.admin_triage_summary()', 'execute')
  and not has_function_privilege('anon', 'public.admin_user_360(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.admin_add_note(text, uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_set_account_access(uuid, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_notify_user(uuid, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_activity_feed(text, text, uuid, integer, integer)', 'execute'),
  'visitors cannot call the operations functions');
select ok(not has_function_privilege('authenticated', 'public.admin_display_name(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.admin_working_days_between(timestamptz, timestamptz)', 'execute'),
  'internal helpers are not callable from the browser');
select ok((select bool_and(prosecdef and proconfig @> array['search_path=""']) from pg_proc
  where pronamespace = 'public'::regnamespace and proname in ('admin_triage_summary', 'admin_user_360', 'admin_add_note',
    'admin_notes_list', 'admin_set_account_access', 'admin_notify_user', 'admin_review_queue_stats', 'admin_activity_feed',
    'admin_support_request_context')),
  'every operations RPC is security definer with an empty search_path');
select is((select array_agg(role_key order by role_key) from public.admin_role_permissions where permission_key = 'users.notes'),
  array['operations_admin', 'super_admin', 'support_admin', 'trust_safety_admin'], 'users.notes defaults to the operational roles');
select is((select array_agg(role_key order by role_key) from public.admin_role_permissions where permission_key = 'users.notify'),
  array['operations_admin', 'super_admin', 'support_admin', 'trust_safety_admin'], 'users.notify defaults to the operational roles');
select is((select count(*)::int from public.admin_permissions where permission_key in ('users.notes', 'users.notify') and area = 'Users' and label is not null),
  2, 'the new permissions have an area and a plain-English label');
select is(public.admin_working_days_between('2026-11-23 09:00+00', '2026-11-25 08:00+00'), 2, 'Monday to Wednesday is two working days');
select is(public.admin_working_days_between('2026-11-27 09:00+00', '2026-11-30 09:00+00'), 1, 'Friday to Monday is one working day');

-- Today -----------------------------------------------------------------------------

select pg_temp.as_member('0c600000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.admin_triage_summary()$$, '42501', null, 'a member cannot open the triage board');
reset role;

select pg_temp.as_admin('0c100000-0000-4000-8000-000000000001', false);
set local role authenticated;
select ok((select bool_or(queue ->> 'key' = 'approvals') and bool_or(queue ->> 'key' = 'support') and bool_or(queue ->> 'key' = 'payments')
  from jsonb_array_elements(public.admin_triage_summary() -> 'queues') queue),
  'a super administrator sees every queue without a fresh code');
select ok((select (queue ->> 'overdue')::int >= 1 and queue -> 'items' @> jsonb_build_array(jsonb_build_object('id', '0c500000-0000-4000-8000-000000000001', 'overdue', true))
  from jsonb_array_elements(public.admin_triage_summary() -> 'queues') queue where queue ->> 'key' = 'approvals'),
  'a profile waiting 10 days is listed as overdue');
select ok((select (queue ->> 'count')::int >= 1 and (queue ->> 'unanswered')::int >= 1
  from jsonb_array_elements(public.admin_triage_summary() -> 'queues') queue where queue ->> 'key' = 'support'),
  'an untouched support request counts as not picked up');
select ok((public.admin_review_queue_stats() ->> 'overdue')::int >= 1, 'the approvals stats count overdue profiles');
reset role;

select pg_temp.as_admin('0c300000-0000-4000-8000-000000000001', false);
set local role authenticated;
select is((select array_agg(queue ->> 'key' order by queue ->> 'key') from jsonb_array_elements(public.admin_triage_summary() -> 'queues') queue),
  array['contracts', 'credits', 'payments'], 'a finance administrator sees only contract, payment and credit queues');
select throws_ok($$select public.admin_review_queue_stats()$$, '42501', null, 'finance cannot read approvals stats');
reset role;

-- User 360 ---------------------------------------------------------------------------

select pg_temp.as_admin('0c300000-0000-4000-8000-000000000001', false);
set local role authenticated;
select is(public.admin_user_360('0c600000-0000-4000-8000-000000000001') #>> '{company,name}', 'Zebracorn Logistics Ops',
  'the 360 shows the client company');
select ok(jsonb_typeof(public.admin_user_360('0c600000-0000-4000-8000-000000000001') -> 'payments') = 'array'
  and jsonb_typeof(public.admin_user_360('0c600000-0000-4000-8000-000000000001') -> 'support') = 'null',
  'finance sees payments but not support requests');
select is(public.admin_user_360('0c600000-0000-4000-8000-000000000001') #>> '{capabilities,notes}', 'false',
  'finance cannot write notes');
select is(public.admin_user_360(gen_random_uuid()), null, 'an unknown account returns nothing');
reset role;

select pg_temp.as_admin('0c100000-0000-4000-8000-000000000001', false);
set local role authenticated;
select ok((public.admin_user_360('0c600000-0000-4000-8000-000000000001') ->> 'audit_locked')::boolean
  and public.admin_user_360('0c600000-0000-4000-8000-000000000001') -> 'audit' = 'null'::jsonb,
  'the audit trail stays locked without a recent code');
reset role;

select pg_temp.as_member('0c600000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.admin_user_360('0c600000-0000-4000-8000-000000000001')$$, '42501', null, 'a member cannot open a 360');
reset role;

-- User search by company -------------------------------------------------------------

select pg_temp.as_admin('0c200000-0000-4000-8000-000000000001', false);
set local role authenticated;
select is((select array_agg(user_id) from public.admin_user_directory('zebracorn logistics', null, null, 10, 0)),
  array['0c600000-0000-4000-8000-000000000001'::uuid], 'the user directory finds a client by company name');
select ok(exists (select 1 from public.admin_user_directory('ops-freelancer@test', null, null, 10, 0)), 'email search still works');

-- Internal notes -----------------------------------------------------------------------

select throws_ok($$select public.admin_add_note('user', '0c500000-0000-4000-8000-000000000001', 'Without a fresh code')$$,
  '42501', null, 'adding a note needs a recent authenticator code');
reset role;

select pg_temp.as_admin('0c200000-0000-4000-8000-000000000001', true);
set local role authenticated;
select ok((public.admin_add_note('user', '0c500000-0000-4000-8000-000000000001', E'Called the member.\nPortfolio link fixed.') ->> 'id') is not null,
  'a support administrator adds a note to an account');
select is(jsonb_array_length(public.admin_notes_list('user', '0c500000-0000-4000-8000-000000000001', 10)), 1, 'the note is listed');
select is(public.admin_notes_list('user', '0c500000-0000-4000-8000-000000000001', 10) -> 0 ->> 'author_name', 'Ops Support',
  'notes show who wrote them');
select ok((public.admin_add_note('support_request', '0c800000-0000-4000-8000-000000000001', 'Asked for the card issuer name.') ->> 'id') is not null,
  'a note can be added to a support request');
select is((public.admin_support_request_context('0c800000-0000-4000-8000-000000000001') ->> 'description'),
  'My card keeps getting declined when I fund the first milestone.', 'support sees what the member wrote');
select is(jsonb_array_length(public.admin_support_request_context('0c800000-0000-4000-8000-000000000001') -> 'notes'), 1,
  'the support context carries its notes');
select throws_ok($$select public.admin_add_note('user', '0c500000-0000-4000-8000-000000000001', ' ')$$,
  '22023', 'Write a note before saving.', 'an empty note is refused');
select throws_ok($$select public.admin_add_note('job', '0c500000-0000-4000-8000-000000000001', 'Note text')$$,
  '22023', 'Choose a valid note subject', 'unknown note subjects are refused');
select throws_ok($$insert into public.admin_notes (subject_type, subject_id, body, author_user_id) values ('user', gen_random_uuid(), 'direct', auth.uid())$$,
  '42501', null, 'notes cannot be inserted directly');
reset role;

select pg_temp.as_postgres();
select ok(exists (select 1 from public.admin_actions where action_type = 'note.added'
  and target_user_id = '0c500000-0000-4000-8000-000000000001' and admin_user_id = '0c200000-0000-4000-8000-000000000001'),
  'adding a note is audited');
select is((select user_id from public.admin_notes where subject_type = 'support_request' and subject_id = '0c800000-0000-4000-8000-000000000001'),
  '0c600000-0000-4000-8000-000000000001'::uuid, 'a support note is linked to the member who asked');
select throws_ok($$update public.admin_notes set body = 'rewritten' where subject_type = 'user'$$, '42501', null, 'notes cannot be edited');
select throws_ok($$delete from public.admin_notes$$, '42501', null, 'notes cannot be deleted');

select pg_temp.as_admin('0c300000-0000-4000-8000-000000000001', true);
set local role authenticated;
select throws_ok($$select public.admin_add_note('user', '0c500000-0000-4000-8000-000000000001', 'Finance note')$$,
  '42501', null, 'finance cannot write notes');
select throws_ok($$select public.admin_support_request_context('0c800000-0000-4000-8000-000000000001')$$,
  '42501', null, 'finance cannot read support requests');
reset role;

-- Suspend and reinstate ------------------------------------------------------------------

select pg_temp.as_admin('0c200000-0000-4000-8000-000000000001', true);
set local role authenticated;
select throws_ok($$select public.admin_set_account_access('0c600000-0000-4000-8000-000000000001', 'suspended', 'Support trying to suspend')$$,
  '42501', null, 'support administrators cannot suspend accounts');
reset role;

select pg_temp.as_admin('0c400000-0000-4000-8000-000000000001', false);
set local role authenticated;
select throws_ok($$select public.admin_set_account_access('0c600000-0000-4000-8000-000000000001', 'suspended', 'Suspending without code')$$,
  '42501', null, 'suspending needs a recent authenticator code');
reset role;

select pg_temp.as_admin('0c400000-0000-4000-8000-000000000001', true);
set local role authenticated;
select throws_ok($$select public.admin_set_account_access('0c600000-0000-4000-8000-000000000001', 'suspended', 'short')$$,
  '22023', 'Enter a reason of at least 10 characters.', 'a reason is required');
select throws_ok($$select public.admin_set_account_access('0c100000-0000-4000-8000-000000000001', 'suspended', 'Suspending another admin')$$,
  '23514', 'Administrator access is managed from the Admin team page.', 'administrators cannot be suspended here');
select throws_ok($$select public.admin_set_account_access('0c600000-0000-4000-8000-000000000001', 'active', 'Reinstating an active account')$$,
  '23514', 'Only a suspended or deactivated account can be reinstated.', 'only suspended or deactivated accounts can be reinstated');
select is(public.admin_set_account_access('0c600000-0000-4000-8000-000000000001', 'suspended', 'Repeated off-platform payment requests') ->> 'account_status',
  'suspended', 'trust & safety suspends an account');
select throws_ok($$select public.admin_set_account_access('0c600000-0000-4000-8000-000000000001', 'suspended', 'Suspending it a second time')$$,
  '23514', 'This account is already suspended.', 'a suspended account cannot be suspended again');
select is(public.admin_set_account_access('0c600000-0000-4000-8000-000000000001', 'active', 'Member confirmed identity by email') ->> 'account_status',
  'active', 'trust & safety reinstates the account');
reset role;

select pg_temp.as_postgres();
select is((select array_agg(action_type order by action_type) from public.admin_actions
  where target_user_id = '0c600000-0000-4000-8000-000000000001' and action_type like 'user.%'),
  array['user.active', 'user.suspended'], 'suspension and reinstatement are audited');
select is((select account_status from public.profiles where id = '0c600000-0000-4000-8000-000000000001'), 'active', 'the account is active again');

-- Notices -------------------------------------------------------------------------------

select pg_temp.as_admin('0c300000-0000-4000-8000-000000000001', true);
set local role authenticated;
select throws_ok($$select public.admin_notify_user('0c500000-0000-4000-8000-000000000001', 'Hello there', 'A message from finance team', 'Finance sending a notice')$$,
  '42501', null, 'finance cannot send notices');
reset role;

select pg_temp.as_admin('0c200000-0000-4000-8000-000000000001', true);
set local role authenticated;
select ok((public.admin_notify_user('0c500000-0000-4000-8000-000000000001', 'About your profile photo',
  'Please upload a clear photo of your face so we can approve your profile.', 'Profile review follow-up for the member') ->> 'notification_id') is not null,
  'support sends a notice');
select throws_ok($$select public.admin_notify_user('0c100000-0000-4000-8000-000000000001', 'Hello admin', 'A message to an administrator', 'Testing admin target refusal')$$,
  '23514', 'Notices can only be sent to client and freelancer accounts.', 'notices go to members only');
select throws_ok($$select public.admin_notify_user('0c500000-0000-4000-8000-000000000001', 'Hi', 'A message that is long enough', 'Valid reason text here')$$,
  '22023', 'Write a title between 3 and 120 characters.', 'a title is required');
reset role;

select pg_temp.as_postgres();
select ok(exists (select 1 from public.notifications where user_id = '0c500000-0000-4000-8000-000000000001'
  and notification_type = 'admin_notice' and body like 'Please upload a clear photo%'), 'the member receives the notice');
select ok(exists (select 1 from public.admin_actions where action_type = 'user.notice_sent'
  and target_user_id = '0c500000-0000-4000-8000-000000000001'), 'sending a notice is audited');

-- Activity feed ---------------------------------------------------------------------------

select pg_temp.as_admin('0c100000-0000-4000-8000-000000000001', false);
set local role authenticated;
select throws_ok($$select public.admin_activity_feed(null, null, null, 10, 0)$$, '42501', null,
  'the activity feed needs a recent authenticator code');
reset role;

select pg_temp.as_admin('0c200000-0000-4000-8000-000000000001', true);
set local role authenticated;
select throws_ok($$select public.admin_activity_feed(null, null, null, 10, 0)$$, '42501', null,
  'roles without audit.read cannot open the activity feed');
reset role;

select pg_temp.as_admin('0c100000-0000-4000-8000-000000000001', true);
set local role authenticated;
select is((public.admin_activity_feed(null, 'user', '0c600000-0000-4000-8000-000000000001', 10, 0) ->> 'total')::int, 2,
  'the feed filters by account and area');
select is(public.admin_activity_feed(null, 'user', '0c600000-0000-4000-8000-000000000001', 10, 0) #>> '{rows,0,target_name}', 'Approved Client',
  'the feed shows names instead of ids');
select is(public.admin_activity_feed('off-platform', null, null, 10, 0) #>> '{rows,0,actor_name}', 'Ops Trust',
  'the feed searches reasons and names the administrator');
select ok(jsonb_typeof(public.admin_user_360('0c600000-0000-4000-8000-000000000001') -> 'audit') = 'array'
  and jsonb_array_length(public.admin_user_360('0c600000-0000-4000-8000-000000000001') -> 'audit') = 3,
  'with a recent code the 360 shows the account''s audit trail (suspension, reinstatement, support note)');
reset role;

-- The relaxed guard still stops members changing their own account status.
select pg_temp.as_member('0c500000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$update public.profiles set account_status = 'suspended' where id = '0c500000-0000-4000-8000-000000000001'$$,
  '42501', null, 'a member still cannot change their own account status');
reset role;

select * from finish();
rollback;
