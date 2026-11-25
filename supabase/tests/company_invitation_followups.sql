begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(18);

create or replace function pg_temp.as_user(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal1')::text, true);
end;
$$;

create or replace function pg_temp.add_user(p_id uuid, p_email text, p_meta jsonb)
returns void
language sql
as $$
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
    raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated', p_email,
    crypt('local-test-only', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', p_meta, now(), now(), '', '', '', '');
$$;

-- Owner with a company, an existing freelancer, and two people who have only
-- verified their email (no account type yet).
select pg_temp.add_user('d1100000-0000-4000-8000-000000000001', 'fu-owner@test.invalid', '{"role":"client","full_name":"Fran Owner"}');
select pg_temp.add_user('d1200000-0000-4000-8000-000000000001', 'fu-freelancer@test.invalid', '{"role":"freelancer","full_name":"Finn Freelancer"}');
select pg_temp.add_user('d1300000-0000-4000-8000-000000000001', 'fu-joiner@test.invalid', '{}');
select pg_temp.add_user('d1400000-0000-4000-8000-000000000001', 'fu-decliner@test.invalid', '{}');
select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set account_status = 'active', email_verified_at = now()
where id in ('d1100000-0000-4000-8000-000000000001', 'd1200000-0000-4000-8000-000000000001');
select set_config('workora.allow_admin_moderation', 'off', true);
insert into public.companies (id, owner_user_id, name, slug)
values ('d1a00000-0000-4000-8000-000000000001', 'd1100000-0000-4000-8000-000000000001', 'Followup Co', 'followup-co-d1a0');
insert into public.client_profiles (user_id, company_id)
values ('d1100000-0000-4000-8000-000000000001', 'd1a00000-0000-4000-8000-000000000001')
on conflict (user_id) do update set company_id = excluded.company_id;

set local role authenticated;
select pg_temp.as_user('d1100000-0000-4000-8000-000000000001');

-- N-4: freelancer emails -------------------------------------------------------------
select is(public.invite_company_member('d1a00000-0000-4000-8000-000000000001', 'fu-freelancer@test.invalid', 'viewer'),
  '{"status": "sent"}'::jsonb, 'inviting a freelancer email still gives the neutral answer');
select is(public.invite_company_member('d1a00000-0000-4000-8000-000000000001', 'fu-later-freelancer@test.invalid', 'viewer'),
  '{"status": "sent"}'::jsonb, 'inviting an email with no account gives the same answer');
select is((select status from public.list_company_invitations('d1a00000-0000-4000-8000-000000000001') where email = 'fu-freelancer@test.invalid'),
  'pending', 'the inviter sees the undeliverable invitation as waiting, like any unanswered one');
select is(public.invite_company_member('d1a00000-0000-4000-8000-000000000001', 'fu-freelancer@test.invalid', 'member')->>'status',
  'sent', 're-inviting the freelancer email gives the same answer');
select is((select count(*)::int from public.list_company_invitations('d1a00000-0000-4000-8000-000000000001') where email = 'fu-freelancer@test.invalid'),
  1, 're-inviting refreshes the same invitation');

reset role;
select is((select status from public.company_invitations where email = 'fu-freelancer@test.invalid'),
  'unavailable', 'the freelancer invitation is stored as undeliverable');
select is((select count(*)::int from public.notifications where user_id = 'd1200000-0000-4000-8000-000000000001' and notification_type = 'company_invitation'),
  0, 'the freelancer is never notified');
update public.company_invitations set expires_at = now() - interval '1 minute' where email = 'fu-freelancer@test.invalid';
set local role authenticated;
select is((select status from public.list_company_invitations('d1a00000-0000-4000-8000-000000000001') where email = 'fu-freelancer@test.invalid'),
  'expired', 'after 14 days it shows as expired, like any unanswered invitation');

select pg_temp.as_user('d1200000-0000-4000-8000-000000000001');
select is((select count(*)::int from public.preview_my_company_invitations()), 0, 'freelancers see no company invitations');

-- An email invited before it had an account becomes undeliverable once it signs up as a freelancer.
reset role;
select pg_temp.add_user('d1500000-0000-4000-8000-000000000001', 'fu-later-freelancer@test.invalid', '{"role":"freelancer","full_name":"Lee Later"}');
select is((select status from public.company_invitations where email = 'fu-later-freelancer@test.invalid'),
  'unavailable', 'signing up as a freelancer makes a waiting invitation undeliverable');

-- N-3: invited people before they choose an account type ----------------------------
set local role authenticated;
select pg_temp.as_user('d1100000-0000-4000-8000-000000000001');
select public.invite_company_member('d1a00000-0000-4000-8000-000000000001', 'fu-joiner@test.invalid', 'recruiter');
select public.invite_company_member('d1a00000-0000-4000-8000-000000000001', 'fu-decliner@test.invalid', 'viewer');

select pg_temp.as_user('d1300000-0000-4000-8000-000000000001');
select is((select company_name || ':' || role from public.preview_my_company_invitations()),
  'Followup Co:recruiter', 'a verified person without an account type sees their invitation');
select throws_ok($$select public.respond_company_invitation((select id from public.preview_my_company_invitations()), true)$$,
  '42501', null, 'accepting needs a client account first');
select is(public.choose_account_role('client'), 'client', 'joining picks the client account type');
select is(public.respond_company_invitation((select id from public.preview_my_company_invitations()), true),
  'accepted', 'then the invitation is accepted');
select is((select company_id from public.client_profiles where user_id = 'd1300000-0000-4000-8000-000000000001'),
  'd1a00000-0000-4000-8000-000000000001'::uuid, 'the invited company becomes their workspace company');
select ok(not ('hiring_as' = any(public.profile_submission_gaps('d1300000-0000-4000-8000-000000000001'))),
  'someone who joined a company is not asked for that company''s details');

select pg_temp.as_user('d1400000-0000-4000-8000-000000000001');
select is(public.respond_company_invitation((select id from public.preview_my_company_invitations()), false),
  'declined', 'a person without an account type can decline');
select is((select count(*)::int from public.preview_my_company_invitations()), 0, 'after declining, nothing is waiting');

reset role;
select * from finish();
rollback;
