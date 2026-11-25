begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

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
  ('1b100000-0000-4000-8000-000000000001'::uuid, 'polish-super@test.invalid', 'client', 'Polish Super'),
  ('1b200000-0000-4000-8000-000000000001'::uuid, 'polish-client@test.invalid', 'client', 'Polish Client'),
  ('1b300000-0000-4000-8000-000000000001'::uuid, 'polish-freelancer@test.invalid', 'freelancer', 'Polish Freelancer')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set role = 'admin', account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_visibility = 'private'
where id = '1b100000-0000-4000-8000-000000000001';
update public.profiles set account_status = 'active', email_verified_at = now(), profile_review_status = 'approved'
where id in ('1b200000-0000-4000-8000-000000000001', '1b300000-0000-4000-8000-000000000001');
select set_config('workora.allow_admin_moderation', 'off', true);
insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('1b100000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;
insert into public.freelancer_profiles (user_id, profile_slug) values ('1b300000-0000-4000-8000-000000000001', 'polish-freelancer')
on conflict (user_id) do nothing;

-- N-4 report wording by subject -------------------------------------------------------------

insert into public.user_reports (id, reporter_user_id, reported_user_id, category, description)
values ('1b500000-0000-4000-8000-000000000001', '1b300000-0000-4000-8000-000000000001', '1b200000-0000-4000-8000-000000000001', 'spam', 'Client sends spam.'),
       ('1b500000-0000-4000-8000-000000000002', '1b200000-0000-4000-8000-000000000001', '1b300000-0000-4000-8000-000000000001', 'spam', 'Fake portfolio.');
select pg_temp.as_admin('1b100000-0000-4000-8000-000000000001');
set local role authenticated;
select ok((public.admin_update_user_report('1b500000-0000-4000-8000-000000000001', 'dismissed', 'No policy breach found')).status = 'dismissed', 'a report about a client is dismissed');
select ok((public.admin_update_user_report('1b500000-0000-4000-8000-000000000002', 'dismissed', 'No policy breach found')).status = 'dismissed', 'a report about a freelancer profile is dismissed');
reset role;
select pg_temp.as_postgres();
select ok((select body like 'Thanks for reporting this client.%' from public.notifications where user_id = '1b300000-0000-4000-8000-000000000001' and notification_type = 'report_dismissed'),
  'the reporter of a client hears "this client"');
select ok((select body like 'Thanks for reporting this profile.%' from public.notifications where user_id = '1b200000-0000-4000-8000-000000000001' and notification_type = 'report_dismissed'),
  'the reporter of a freelancer hears "this profile"');

-- N-4 restriction lifted and GoSparks wording ------------------------------------------------

select pg_temp.as_admin('1b100000-0000-4000-8000-000000000001');
set local role authenticated;
select ok(public.admin_restrict_account('1b300000-0000-4000-8000-000000000001', 'messaging', 'policy_review', 'Messaging hold for the polish test', '', null, null) is not null, 'a restriction is applied');
select is(public.admin_release_account_restriction((select id from public.account_restrictions where user_id = '1b300000-0000-4000-8000-000000000001' and status = 'active' limit 1),
  'Hold no longer needed for the test', null) ->> 'released', 'true', 'and released');
select ok((public.admin_issue_credit('1b300000-0000-4000-8000-000000000001', 'application', 10, null, 'goodwill', 'Goodwill for the polish test', 'polish-credit-ten-sparks') ->> 'ledger_entry_id') is not null, '10 GoSparks are added');
select ok((public.admin_reverse_credit((select entry.id from public.credit_ledger_entries entry join public.credit_accounts account on account.id = entry.credit_account_id
  where account.user_id = '1b300000-0000-4000-8000-000000000001' order by entry.created_at desc limit 1), 'Credit added by mistake', 'polish-credit-reversal-key')) is not null, 'and reversed');
reset role;
select pg_temp.as_postgres();
select ok(exists (select 1 from public.notifications where user_id = '1b300000-0000-4000-8000-000000000001' and notification_type = 'account_restriction_lifted')
  and exists (select 1 from public.notifications where user_id = '1b300000-0000-4000-8000-000000000001' and title = '10 GoSparks were taken back from your account'),
  'the lift is not a payment notice and GoSparks take a plural verb');

select * from finish();
rollback;
