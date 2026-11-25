begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(52);

-- p_minutes_ago: how long ago the authenticator code was entered.
create or replace function pg_temp.as_admin(p_user_id uuid, p_minutes_ago integer default 0)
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
      'timestamp', extract(epoch from now() - make_interval(mins => p_minutes_ago))::bigint))
  )::text, true);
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
  ('0d100000-0000-4000-8000-000000000001'::uuid, 'r2-super@test.invalid', 'client', 'Round Super'),
  ('0d200000-0000-4000-8000-000000000001'::uuid, 'r2-support@test.invalid', 'client', 'Round Support'),
  ('0d300000-0000-4000-8000-000000000001'::uuid, 'r2-content@test.invalid', 'client', 'Round Content'),
  ('0d400000-0000-4000-8000-000000000001'::uuid, 'r2-freelancer@test.invalid', 'freelancer', 'Round Freelancer'),
  ('0d500000-0000-4000-8000-000000000001'::uuid, 'r2-client@test.invalid', 'client', 'Round Client')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set role = 'admin', account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_visibility = 'private'
where id in ('0d100000-0000-4000-8000-000000000001', '0d200000-0000-4000-8000-000000000001', '0d300000-0000-4000-8000-000000000001');
update public.profiles set account_status = 'active', email_verified_at = now()
where id in ('0d400000-0000-4000-8000-000000000001', '0d500000-0000-4000-8000-000000000001');
select set_config('workora.allow_admin_moderation', 'off', true);
update public.profiles set profile_review_status = 'pending', profile_review_submitted_at = now() - interval '1 day',
  full_name = 'Round Freelancer', first_name = 'Round', last_name = 'Freelancer'
where id = '0d400000-0000-4000-8000-000000000001';
insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('0d100000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool'),
       ('0d200000-0000-4000-8000-000000000001', 'support_admin', 'active', 'trusted_tool'),
       ('0d300000-0000-4000-8000-000000000001', 'content_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;

insert into public.freelancer_profiles (user_id, professional_title, profile_slug)
values ('0d400000-0000-4000-8000-000000000001', 'Designer', 'round-freelancer-r2')
on conflict (user_id) do update set professional_title = excluded.professional_title;
insert into public.work_experience (freelancer_user_id, company_name, job_title, start_date, currently_working)
values ('0d400000-0000-4000-8000-000000000001', 'Acme', 'Lead designer', '2021-03-01', true);
insert into public.portfolio_items (freelancer_user_id, title, description, project_url)
values ('0d400000-0000-4000-8000-000000000001', 'Clinic app', 'Booking flow redesign', 'https://example.com/clinic');

insert into public.companies (id, owner_user_id, name, slug)
values ('0d600000-0000-4000-8000-000000000001', '0d500000-0000-4000-8000-000000000001', 'Quokka Freight Co', 'quokka-freight-co'),
       ('0d600000-0000-4000-8000-000000000002', '0d500000-0000-4000-8000-000000000001', 'Quokka Freight Co.', 'quokka-freight-co-2');
insert into public.client_profiles (user_id, company_id) values ('0d500000-0000-4000-8000-000000000001', '0d600000-0000-4000-8000-000000000001')
on conflict (user_id) do update set company_id = excluded.company_id;

insert into public.notifications (id, user_id, notification_type, title, body)
values ('0d700000-0000-4000-8000-000000000001', '0d500000-0000-4000-8000-000000000001', 'proposal_submitted', 'Round failed', 'Body'),
       ('0d700000-0000-4000-8000-000000000002', '0d500000-0000-4000-8000-000000000001', 'proposal_submitted', 'Round pending', 'Body');
update public.notification_email_queue set status = 'failed', attempts = 5, last_error = '401 Unauthorized', created_at = now() - interval '2 hours'
where notification_id = '0d700000-0000-4000-8000-000000000001';
update public.notification_email_queue set status = 'pending', created_at = now() - interval '3 hours'
where notification_id = '0d700000-0000-4000-8000-000000000002';
create temporary table round_queue on commit drop as
select notification_id, id from public.notification_email_queue
where notification_id in ('0d700000-0000-4000-8000-000000000001', '0d700000-0000-4000-8000-000000000002');
grant select on round_queue to authenticated;

insert into public.support_requests (id, user_id, category, subject, description, assigned_admin_user_id)
values ('0d800000-0000-4000-8000-000000000001', '0d500000-0000-4000-8000-000000000001', 'account', 'Assigned round request',
  'This request is assigned to the support administrator.', '0d200000-0000-4000-8000-000000000001');

-- Schema --------------------------------------------------------------------------------

select ok((select bool_and(relrowsecurity and relforcerowsecurity) from pg_class
  where oid in ('public.company_admin_records'::regclass, 'public.profile_review_snapshots'::regclass)),
  'row level security is forced on the new tables');
select ok(not has_table_privilege('authenticated', 'public.company_admin_records', 'select')
  and not has_table_privilege('authenticated', 'public.profile_review_snapshots', 'select'),
  'the browser cannot read the new tables directly');
select is((select count(*)::int from pg_trigger where tgname = 'zz_guard_admin_view_session'
  and tgrelid in ('public.company_admin_records'::regclass, 'public.profile_review_snapshots'::regclass)), 2,
  'both new tables carry the view-as write guard');
select ok(not has_function_privilege('anon', 'public.admin_reference_labels(uuid[], uuid[], uuid[], uuid[])', 'execute')
  and not has_function_privilege('anon', 'public.admin_retry_deliveries(text, uuid[], text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_companies_overview(text, text, integer, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.require_admin_step_up(text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.profile_review_snapshot(uuid)', 'execute'),
  'visitors cannot call the new functions and helpers stay internal');
select ok((select bool_and(prosecdef and proconfig @> array['search_path=""']) from pg_proc
  where pronamespace = 'public'::regnamespace and proname in ('admin_reference_labels', 'admin_profile_review_extras',
    'admin_companies_overview', 'admin_save_company_evidence', 'admin_archive_company', 'admin_restore_company',
    'admin_delivery_health', 'admin_delivery_queue', 'admin_retry_deliveries', 'admin_my_queue', 'append_admin_action')),
  'every new RPC is security definer with an empty search_path');
select is(public.admin_action_step_up_tier('note.added'), 'standard', 'notes use the 30-minute tier');
select is(public.admin_action_step_up_tier('user.suspended'), 'sensitive', 'suspension stays on the 10-minute tier');
select is(public.admin_action_step_up_tier('admin.view_as_started'), 'sensitive', 'view-as stays on the 10-minute tier');
select is(public.admin_action_step_up_tier('admin.membership_updated'), 'sensitive', 'role changes stay on the 10-minute tier');
select is(public.admin_action_step_up_tier('credit.requested'), 'sensitive', 'credits stay on the 10-minute tier');
select is((select array_agg(role_key order by role_key) from public.admin_role_permissions where permission_key = 'system.manage'),
  array['operations_admin', 'super_admin'], 'system.manage defaults to super and operations');
select ok(exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'workora_portfolio_assets_reviewer_select'),
  'reviewers can open portfolio images');

-- Step-up tiers -------------------------------------------------------------------------

select pg_temp.as_admin('0d100000-0000-4000-8000-000000000001', 20);
set local role authenticated;
select ok(public.has_recent_admin_verification_for('standard') and not public.has_recent_admin_verification_for('sensitive'),
  'a code from 20 minutes ago satisfies the standard tier only');
select ok(not public.has_recent_admin_verification(), 'the original 10-minute check is unchanged');
select ok((public.admin_add_note('user', '0d400000-0000-4000-8000-000000000001', 'Twenty minutes after the code') ->> 'id') is not null,
  'a note works with a 20-minute-old code');
select ok(jsonb_typeof(public.admin_activity_feed(null, null, null, 5, 0) -> 'rows') = 'array',
  'the activity history opens with a 20-minute-old code');
select throws_ok($$select public.admin_set_account_access('0d500000-0000-4000-8000-000000000001', 'suspended', 'Suspend with an old code')$$,
  '42501', null, 'suspending still needs a code from the last 10 minutes');
select throws_ok($$select public.admin_archive_company('0d600000-0000-4000-8000-000000000002', '0d600000-0000-4000-8000-000000000001', 'Archive with an old code')$$,
  '42501', null, 'archiving a company still needs a code from the last 10 minutes');
select ok((public.admin_review_profile('0d400000-0000-4000-8000-000000000001', 'request_changes', array['portfolio', 'work_history'], 'Please add dates and images.') ->> 'status') = 'changes_requested',
  'a review decision works with a 20-minute-old code and accepts the portfolio and work history reasons');
reset role;

select pg_temp.as_admin('0d100000-0000-4000-8000-000000000001', 40);
set local role authenticated;
select throws_ok($$select public.admin_add_note('user', '0d400000-0000-4000-8000-000000000001', 'Forty minutes after the code')$$,
  '42501', null, 'after 30 minutes even notes need a new code');
reset role;

-- Snapshots and the resubmission diff ---------------------------------------------------

select pg_temp.as_postgres();
select is((select count(*)::int from public.profile_review_snapshots where user_id = '0d400000-0000-4000-8000-000000000001'), 1,
  'the decision stored a snapshot of the profile');
select ok((select snapshot -> 'work_history' ->> 0 from public.profile_review_snapshots where user_id = '0d400000-0000-4000-8000-000000000001') like 'Lead designer at Acme (Mar 2021 – Present)',
  'the snapshot formats work history dates');
update public.freelancer_profiles set professional_title = 'Product designer' where user_id = '0d400000-0000-4000-8000-000000000001';
update public.profiles set profile_review_status = 'pending' where id = '0d400000-0000-4000-8000-000000000001';

select pg_temp.as_admin('0d100000-0000-4000-8000-000000000001', 0);
set local role authenticated;
select is(public.admin_profile_review_extras('0d400000-0000-4000-8000-000000000001') #>> '{last_snapshot,snapshot,title}', 'Designer',
  'the extras return the title at the last decision');
select is(public.admin_profile_review_extras('0d400000-0000-4000-8000-000000000001') #>> '{current_snapshot,title}', 'Product designer',
  'and the current title, so the change is visible');
select is(public.admin_profile_review_extras('0d400000-0000-4000-8000-000000000001') #>> '{portfolio,0,project_url}', 'https://example.com/clinic',
  'the extras list portfolio items with their links');
select is(public.admin_profile_review_extras('0d400000-0000-4000-8000-000000000001') #>> '{work_history,0,start_date}', '2021-03-01',
  'the extras list work history with dates');
select throws_ok($$select public.admin_review_profile('0d400000-0000-4000-8000-000000000001', 'request_changes', array['made_up'], 'Unknown reason test')$$,
  '22023', null, 'unknown change reasons are still refused');
reset role;

-- Names instead of ids ------------------------------------------------------------------

select pg_temp.as_admin('0d200000-0000-4000-8000-000000000001', 0);
set local role authenticated;
select is(public.admin_reference_labels(array['0d500000-0000-4000-8000-000000000001'::uuid], '{}', '{}', '{}') #>> '{people,0d500000-0000-4000-8000-000000000001,email}',
  'r2-client@test.invalid', 'support sees names and emails for people');
reset role;
select pg_temp.as_admin('0d300000-0000-4000-8000-000000000001', 0);
set local role authenticated;
select is(public.admin_reference_labels(array['0d500000-0000-4000-8000-000000000001'::uuid], '{}', '{}', '{}') -> 'people', '{}'::jsonb,
  'a role without users.read gets no names');
reset role;

-- Companies ------------------------------------------------------------------------------

select pg_temp.as_admin('0d100000-0000-4000-8000-000000000001', 0);
set local role authenticated;
select ok((select (row_value ->> 'name') = 'Quokka Freight Co.' and jsonb_array_length(row_value -> 'duplicates') >= 1
    and row_value #>> '{owner,email}' = 'r2-client@test.invalid'
  from jsonb_array_elements(public.admin_companies_overview('quokka', 'duplicates', 10, 0) -> 'rows') row_value
  where row_value ->> 'id' = '0d600000-0000-4000-8000-000000000002'),
  'the duplicate shows up with its owner');
select ok((select jsonb_array_length(row_value -> 'members') >= 1
  from jsonb_array_elements(public.admin_companies_overview('quokka', 'active', 10, 0) -> 'rows') row_value
  where row_value ->> 'id' = '0d600000-0000-4000-8000-000000000001'), 'members are listed (the owner is a member)');
select throws_ok($$select public.admin_save_company_evidence('0d600000-0000-4000-8000-000000000001', true, '9429000000000', 'New Zealand', '', 'Checked the NZBN register')$$,
  '22023', 'Use a two-letter country code for the registry, for example NZ.', 'the registry country must be a code');
select is(public.admin_save_company_evidence('0d600000-0000-4000-8000-000000000001', true, '9429000000000', 'nz', 'NZBN register entry matches', 'Checked the NZBN register') ->> 'saved',
  'true', 'evidence is saved');
select is((select row_value #>> '{evidence,registry_country}' from jsonb_array_elements(public.admin_companies_overview('quokka', 'active', 10, 0) -> 'rows') row_value
  where row_value ->> 'id' = '0d600000-0000-4000-8000-000000000001'), 'NZ', 'and shown on the company');
select throws_ok($$select public.admin_archive_company('0d600000-0000-4000-8000-000000000001', '0d600000-0000-4000-8000-000000000002', 'Archiving the one in use')$$,
  '23514', 'This company is in use by jobs, contracts or a client profile, so it cannot be archived.', 'a company in use cannot be archived');
select throws_ok($$select public.admin_archive_company('0d600000-0000-4000-8000-000000000002', gen_random_uuid(), 'Archiving against a stranger')$$,
  '23514', null, 'only a real duplicate candidate can be kept instead');
select is(public.admin_archive_company('0d600000-0000-4000-8000-000000000002', '0d600000-0000-4000-8000-000000000001', 'Second signup created a duplicate') ->> 'archived',
  'true', 'the unused duplicate is archived');
select ok(exists (select 1 from public.companies where id = '0d600000-0000-4000-8000-000000000002'), 'the company row itself is untouched');
select ok((select (public.admin_companies_overview('quokka', 'archived', 10, 0) ->> 'total')::int) = 1, 'it moves to the archived view');
select is(public.admin_restore_company('0d600000-0000-4000-8000-000000000002', 'Restoring after a check') ->> 'archived', 'false', 'and can be restored');
reset role;

select pg_temp.as_admin('0d200000-0000-4000-8000-000000000001', 0);
set local role authenticated;
select throws_ok($$select public.admin_save_company_evidence('0d600000-0000-4000-8000-000000000001', true, null, null, null, 'Support saving evidence')$$,
  '42501', null, 'roles without companies.manage cannot save evidence');
reset role;

-- Delivery health --------------------------------------------------------------------------

select pg_temp.as_admin('0d100000-0000-4000-8000-000000000001', 0);
set local role authenticated;
select ok((public.admin_delivery_health() #>> '{email,failed}')::int >= 1, 'failed emails are counted');
select ok((public.admin_delivery_health() #>> '{email,stalled}')::boolean or (public.admin_delivery_health() #>> '{email,last_delivered_at}') is not null,
  'stalled is reported when nothing was delivered recently');
select ok(exists (select 1 from jsonb_array_elements(public.admin_delivery_queue('email', 'failed', 100, 0) -> 'rows') row_value
  where row_value ->> 'id' = (select id::text from round_queue where notification_id = '0d700000-0000-4000-8000-000000000001') and row_value ->> 'last_error' = '401 Unauthorized'
    and row_value ->> 'recipient' = 'Round Client'), 'the failed email is listed with its error and recipient');
select throws_ok($$select public.admin_retry_deliveries('email', array[(select id from round_queue where notification_id = '0d700000-0000-4000-8000-000000000002')], 'Retrying a pending email')$$,
  '23514', 'None of the chosen items had failed, so nothing was retried.', 'only failed items are retried');
select is((public.admin_retry_deliveries('email', array[(select id from round_queue where notification_id = '0d700000-0000-4000-8000-000000000001')], 'Provider key fixed, sending again') ->> 'retried')::int, 1,
  'a failed email is queued again');
reset role;

select pg_temp.as_postgres();
select is((select status || ':' || attempts from public.notification_email_queue where notification_id = '0d700000-0000-4000-8000-000000000001'), 'pending:0',
  'the retried email is pending with attempts reset');
select ok(exists (select 1 from public.admin_actions where action_type = 'delivery.retried' and admin_user_id = '0d100000-0000-4000-8000-000000000001'),
  'the retry is audited');

select pg_temp.as_admin('0d200000-0000-4000-8000-000000000001', 0);
set local role authenticated;
select throws_ok($$select public.admin_delivery_health()$$, '42501', null, 'roles without system.read cannot see the outbox');
reset role;

-- My queue -----------------------------------------------------------------------------------

select pg_temp.as_admin('0d200000-0000-4000-8000-000000000001', 0);
set local role authenticated;
select ok(exists (select 1 from jsonb_array_elements(public.admin_my_queue() -> 'support') item
  where item ->> 'id' = '0d800000-0000-4000-8000-000000000001'), 'my queue lists the support request assigned to me');
select is(public.admin_my_queue() -> 'disputes', 'null'::jsonb, 'disputes are left out for roles without trust.read');
reset role;
select pg_temp.as_admin('0d100000-0000-4000-8000-000000000001', 0);
set local role authenticated;
select ok(not exists (select 1 from jsonb_array_elements(public.admin_my_queue() -> 'support') item
  where item ->> 'id' = '0d800000-0000-4000-8000-000000000001'), 'another administrator does not see it in their queue');
reset role;

select * from finish();
rollback;
