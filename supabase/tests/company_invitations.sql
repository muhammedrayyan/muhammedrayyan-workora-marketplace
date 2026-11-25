begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(38);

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

-- Local-only identities ------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
  crypt('local-test-only', gen_salt('bf')), now(), now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('role', role, 'full_name', name), now(), now(), '', '', '', ''
from (values
  ('c1100000-0000-4000-8000-000000000001'::uuid, 'invite-owner@test.invalid', 'client', 'Olive Owner'),
  ('c1200000-0000-4000-8000-000000000001'::uuid, 'invite-teammate@test.invalid', 'client', 'Tess Teammate'),
  ('c1300000-0000-4000-8000-000000000001'::uuid, 'invite-outsider@test.invalid', 'client', 'Oscar Outsider'),
  ('c1400000-0000-4000-8000-000000000001'::uuid, 'invite-freelancer@test.invalid', 'freelancer', 'Fay Freelancer')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set account_status = 'active', email_verified_at = now()
where id in ('c1100000-0000-4000-8000-000000000001', 'c1200000-0000-4000-8000-000000000001',
             'c1300000-0000-4000-8000-000000000001', 'c1400000-0000-4000-8000-000000000001');
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.companies (id, owner_user_id, name, slug)
values ('c1a00000-0000-4000-8000-000000000001', 'c1100000-0000-4000-8000-000000000001', 'Invite Test Co', 'invite-test-co-c1a0');
insert into public.client_profiles (user_id, company_id)
values ('c1100000-0000-4000-8000-000000000001', 'c1a00000-0000-4000-8000-000000000001'),
       ('c1200000-0000-4000-8000-000000000001', null),
       ('c1300000-0000-4000-8000-000000000001', null)
on conflict (user_id) do update set company_id = excluded.company_id;

-- Schema and privileges ------------------------------------------------------------
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.company_invitations'::regclass),
  'company invitations have forced row level security');
select ok(not has_table_privilege('anon', 'public.company_invitations', 'select'),
  'visitors cannot read invitations');
select ok(not has_table_privilege('authenticated', 'public.company_invitations', 'insert')
  and not has_table_privilege('authenticated', 'public.company_invitations', 'update'),
  'signed-in people cannot write invitations directly');
select ok(not has_function_privilege('anon', 'public.invite_company_member(uuid, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.respond_company_invitation(uuid, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.add_company_member_by_email(uuid, text, text)', 'execute'),
  'visitors cannot call invitation functions');
select is((select count(*)::int from pg_trigger where tgname = 'zz_guard_admin_view_session'
  and tgrelid = 'public.company_invitations'::regclass), 1, 'invitations carry the view-as write guard');
select ok(not exists (select 1 from pg_policy where polrelid = 'public.company_members'::regclass and polcmd = 'a' and polpermissive),
  'company members cannot be inserted directly from the browser');
select ok((select bool_and(pg_get_expr(polqual, polrelid) like '%objects.name%' or pg_get_expr(polwithcheck, polrelid) like '%objects.name%')
  from pg_policy where polrelid = 'storage.objects'::regclass and polname like 'goworkora_company_logos_manager_%'),
  'company logo policies read the storage object name');
select is((select count(*)::int from pg_policy where polrelid = 'storage.objects'::regclass and polname like 'goworkora_company_logos_manager_%'),
  3, 'all three company logo write policies exist');

-- H-1: the owner can upload a logo into the company folder -------------------------
set local role authenticated;
select pg_temp.as_user('c1100000-0000-4000-8000-000000000001');
select lives_ok($$insert into storage.objects (bucket_id, name, owner_id)
  values ('company-logos', 'c1a00000-0000-4000-8000-000000000001/logo.png', 'c1100000-0000-4000-8000-000000000001')$$,
  'a company owner can upload the company logo');
select throws_ok($$insert into storage.objects (bucket_id, name, owner_id)
  values ('company-logos', 'c1a00000-0000-4000-8000-000000000001/logo.svg', 'c1100000-0000-4000-8000-000000000001')$$,
  '42501', null, 'non-image logo extensions are refused');
select pg_temp.as_user('c1300000-0000-4000-8000-000000000001');
select throws_ok($$insert into storage.objects (bucket_id, name, owner_id)
  values ('company-logos', 'c1a00000-0000-4000-8000-000000000001/other.png', 'c1300000-0000-4000-8000-000000000001')$$,
  '42501', null, 'someone outside the company cannot upload its logo');

-- H-4: invitations ------------------------------------------------------------------
select throws_ok($$select public.invite_company_member('c1a00000-0000-4000-8000-000000000001', 'x@test.invalid', 'viewer')$$,
  '42501', null, 'only owners and administrators can invite');
select throws_ok($$insert into public.company_members (company_id, user_id, role) values
  ('c1a00000-0000-4000-8000-000000000001', 'c1300000-0000-4000-8000-000000000001', 'viewer')$$,
  '42501', null, 'nobody can add themselves to a company directly');

select pg_temp.as_user('c1100000-0000-4000-8000-000000000001');
select throws_ok($$insert into public.company_members (company_id, user_id, role) values
  ('c1a00000-0000-4000-8000-000000000001', 'c1200000-0000-4000-8000-000000000001', 'viewer')$$,
  '42501', null, 'owners cannot add people directly without consent');
select is(public.invite_company_member('c1a00000-0000-4000-8000-000000000001', 'Invite-Teammate@test.invalid', 'hiring_manager'),
  '{"status": "sent"}'::jsonb, 'inviting an existing client account gives the neutral answer');
select is(public.invite_company_member('c1a00000-0000-4000-8000-000000000001', 'nobody-yet@test.invalid', 'viewer'),
  '{"status": "sent"}'::jsonb, 'inviting an unknown email gives the same answer');
select is(public.invite_company_member('c1a00000-0000-4000-8000-000000000001', 'invite-freelancer@test.invalid', 'viewer'),
  '{"status": "sent"}'::jsonb, 'inviting a freelancer email gives the same answer');
select is(public.add_company_member_by_email('c1a00000-0000-4000-8000-000000000001', 'invite-outsider@test.invalid', 'viewer'),
  null::uuid, 'the legacy add function only sends an invitation');
select throws_ok($$select public.invite_company_member('c1a00000-0000-4000-8000-000000000001', 'not-an-email', 'viewer')$$,
  '22023', null, 'malformed emails are rejected');
select is((select count(*)::int from public.list_company_invitations('c1a00000-0000-4000-8000-000000000001') where status = 'pending'),
  4, 'the owner sees every pending invitation');
select is((select count(*)::int from public.company_members where company_id = 'c1a00000-0000-4000-8000-000000000001' and status = 'active'),
  1, 'nobody joins until they accept');
select is(public.invite_company_member('c1a00000-0000-4000-8000-000000000001', 'invite-teammate@test.invalid', 'recruiter')->>'status',
  'sent', 're-inviting the same email refreshes the pending invitation');
select is((select role from public.company_invitations where email = 'invite-teammate@test.invalid' and status = 'pending'),
  'recruiter', 'the refreshed invitation keeps one row with the new role');

-- The invitee sees and accepts ------------------------------------------------------
select pg_temp.as_user('c1200000-0000-4000-8000-000000000001');
select is((select count(*)::int from public.notifications where notification_type = 'company_invitation'),
  1, 'the existing client account got one in-app notification');
select is((select company_name from public.list_my_company_invitations()), 'Invite Test Co', 'the invitee sees the invitation');
select throws_ok($$select public.list_company_invitations('c1a00000-0000-4000-8000-000000000001')$$,
  '42501', null, 'the invitee cannot list the company invitations');
select is(public.respond_company_invitation((select id from public.list_my_company_invitations()), true),
  'accepted', 'the invitee accepts');
select is((select role from public.company_members where company_id = 'c1a00000-0000-4000-8000-000000000001' and user_id = 'c1200000-0000-4000-8000-000000000001'),
  'recruiter', 'accepting joins with the invited role');
select is((select company_id from public.client_profiles where user_id = 'c1200000-0000-4000-8000-000000000001'),
  'c1a00000-0000-4000-8000-000000000001'::uuid, 'the company becomes the invitee workspace company');

-- Outsider cannot answer someone else's invitation; decline and revoke ----------------
select pg_temp.as_user('c1300000-0000-4000-8000-000000000001');
select throws_ok(format($$select public.respond_company_invitation(%L, true)$$,
  (select id from public.company_invitations where email = 'nobody-yet@test.invalid')),
  'P0002', null, 'a different account cannot accept another email invitation');
select is(public.respond_company_invitation((select id from public.list_my_company_invitations()), false),
  'declined', 'the invitee can decline');

select pg_temp.as_user('c1100000-0000-4000-8000-000000000001');
select ok(public.revoke_company_invitation((select id from public.company_invitations where email = 'nobody-yet@test.invalid')),
  'the owner can revoke a pending invitation');
select ok(public.update_company_member_access('c1a00000-0000-4000-8000-000000000001', 'c1200000-0000-4000-8000-000000000001', 'viewer', 'removed'),
  'the owner can remove a member');
select throws_ok($$select public.update_company_member_access('c1a00000-0000-4000-8000-000000000001', 'c1200000-0000-4000-8000-000000000001', 'viewer', 'active')$$,
  '42501', null, 'a removed member cannot be reactivated without a new invitation');

select is(public.invite_company_member('c1a00000-0000-4000-8000-000000000001', 'late-signup@test.invalid', 'billing')->>'status',
  'sent', 'an email without an account can be invited');

-- Someone invited before they had an account is told once their client account is active.
reset role;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
values ('00000000-0000-0000-0000-000000000000', 'c1500000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
  'late-signup@test.invalid', crypt('local-test-only', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}',
  '{"role":"client","full_name":"Lara Late"}', now(), now(), '', '', '', '');
select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set account_status = 'active', email_verified_at = now() where id = 'c1500000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);
select is((select count(*)::int from public.notifications where user_id = 'c1500000-0000-4000-8000-000000000001'
  and notification_type = 'company_invitation'), 1, 'a new client account is notified about the waiting invitation');
select ok(exists (select 1 from public.audit_logs where action = 'company_invitation.accepted'
  and entity_table = 'company_invitations'), 'accepting is audited');

select ok((select count(*) >= 15 from public.skills where category = 'Design & Creative' and is_active) and exists (select 1 from public.skills where name = 'Product Design'), 'the skill catalogue covers common design skills');
select * from finish();
rollback;
