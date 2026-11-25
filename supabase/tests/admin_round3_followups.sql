begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(14);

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
  ('0e100000-0000-4000-8000-000000000001'::uuid, 'r3-super@test.invalid', 'client', 'Round Three Super'),
  ('0e200000-0000-4000-8000-000000000001'::uuid, 'r3-member@test.invalid', 'client', 'Round Three Member'),
  ('0e300000-0000-4000-8000-000000000001'::uuid, 'r3-other@test.invalid', 'freelancer', 'Round Three Other')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set role = 'admin', account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_visibility = 'private'
where id = '0e100000-0000-4000-8000-000000000001';
update public.profiles set account_status = 'active', email_verified_at = now()
where id in ('0e200000-0000-4000-8000-000000000001', '0e300000-0000-4000-8000-000000000001');
select set_config('workora.allow_admin_moderation', 'off', true);
insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('0e100000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;

-- Suspend / reinstate notify the member -------------------------------------------------

select ok(has_function_privilege('authenticated', 'public.admin_set_account_access(uuid, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_set_account_access(uuid, text, text, text)', 'execute')
  and has_function_privilege('authenticated', 'public.admin_set_account_access(uuid, text, text)', 'execute'),
  'both signatures exist; visitors cannot call them');

select pg_temp.as_admin('0e100000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.admin_set_account_access('0e200000-0000-4000-8000-000000000001', 'suspended', 'Internal: chargeback pattern under review') ->> 'member_notified',
  'true', 'the three-argument call still works and notifies');
select throws_ok($$select public.admin_set_account_access('0e300000-0000-4000-8000-000000000001', 'suspended', 'Valid internal reason', repeat('x', 1001))$$,
  '22023', 'Keep the message to the member under 1,000 characters.', 'the member message is limited');
select is(public.admin_set_account_access('0e200000-0000-4000-8000-000000000001', 'active', 'Internal: review cleared', 'Thanks for sending the documents.') ->> 'account_status',
  'active', 'reinstating with a message works');
reset role;

select pg_temp.as_postgres();
select is((select title from public.notifications where user_id = '0e200000-0000-4000-8000-000000000001' and notification_type = 'account_suspended'),
  'Your GoWorkora account is suspended', 'the member is told about the suspension');
select ok((select body not like '%chargeback%' and body not like '%Message from%' from public.notifications
  where user_id = '0e200000-0000-4000-8000-000000000001' and notification_type = 'account_suspended'),
  'the internal reason is never sent and no message is added when none was written');
select ok((select body like '%Message from the GoWorkora team: Thanks for sending the documents.' and body not like '%review cleared%'
  from public.notifications where user_id = '0e200000-0000-4000-8000-000000000001' and notification_type = 'account_reinstated'),
  'reinstatement says the account is active and adds the optional message only');
select ok(exists (select 1 from public.notification_email_queue queue join public.notifications note on note.id = queue.notification_id
  where note.user_id = '0e200000-0000-4000-8000-000000000001' and note.notification_type = 'account_suspended'),
  'the suspension notice is also queued as an email');
select ok((select (metadata ->> 'member_message')::boolean from public.admin_actions
  where target_user_id = '0e200000-0000-4000-8000-000000000001' and action_type = 'user.active'),
  'the audit entry records that a message was sent (not its text)');
select is((select account_status from public.profiles where id = '0e300000-0000-4000-8000-000000000001'), 'active',
  'a refused call changes nothing');

-- Payment problems: funding stuck in processing ------------------------------------------

select pg_temp.as_admin('0e100000-0000-4000-8000-000000000001');
set local role authenticated;
select ok((select (queue ->> 'count')::int >= coalesce((queue ->> 'stuck')::int, 0) + coalesce((queue ->> 'failed')::int, 0)
    and queue ? 'stuck' and queue ? 'failed'
  from jsonb_array_elements(public.admin_triage_summary() -> 'queues') queue where queue ->> 'key' = 'payments'),
  'the payment queue reports failed and stuck counts');
reset role;

select pg_temp.as_postgres();
select ok(position('interval ''1 hour''' in pg_get_functiondef('public.admin_triage_summary'::regproc)) > 0,
  'payments stuck in pending or processing for over an hour are counted');
select ok(position('stuck in ' in pg_get_functiondef('public.admin_triage_summary'::regproc)) > 0,
  'stuck items say they are stuck');
select is((select count(*)::int from pg_trigger where tgname = 'zz_guard_admin_view_session'
  and tgrelid = 'public.notifications'::regclass), 1, 'notifications keep the view-as guard');

select * from finish();
rollback;
