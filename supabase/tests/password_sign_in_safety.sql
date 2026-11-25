begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(13);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
  stored_password, confirmed, '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
from (values
  ('c1000000-0000-4000-8000-000000000001'::uuid, 'pw-preregistered@test.invalid', crypt('stranger-password-1', gen_salt('bf')), null::timestamptz),
  ('c2000000-0000-4000-8000-000000000001'::uuid, 'pw-code-only@test.invalid', '', null::timestamptz),
  ('c3000000-0000-4000-8000-000000000001'::uuid, 'pw-member@test.invalid', crypt('member-password-1', gen_salt('bf')), now()),
  ('c4000000-0000-4000-8000-000000000001'::uuid, 'pw-admin@test.invalid', '', now())
) as people(id, email, stored_password, confirmed);

-- 1. A password set before the email was ever confirmed is wiped on confirmation.
update auth.users set email_confirmed_at = now() where id = 'c1000000-0000-4000-8000-000000000001';
select is((select encrypted_password from auth.users where id = 'c1000000-0000-4000-8000-000000000001'), '',
  'a password that existed before first confirmation is wiped when the owner confirms');

update auth.users set email_confirmed_at = now() where id = 'c2000000-0000-4000-8000-000000000001';
select is((select email_confirmed_at is not null from auth.users where id = 'c2000000-0000-4000-8000-000000000001'), true,
  'code-only sign-ups confirm normally');

-- 2. Confirmed members keep and change passwords normally.
update auth.users set email_confirmed_at = now() where id = 'c3000000-0000-4000-8000-000000000001';
select isnt((select encrypted_password from auth.users where id = 'c3000000-0000-4000-8000-000000000001'), '',
  're-confirming an already confirmed member keeps their password');

update auth.users set encrypted_password = crypt('member-password-2', gen_salt('bf'))
where id = 'c3000000-0000-4000-8000-000000000001';
select is((select encrypted_password = crypt('member-password-2', encrypted_password) from auth.users where id = 'c3000000-0000-4000-8000-000000000001'), true,
  'a member can change their password when no administrator view is open');

-- 3. While an administrator view is open the password cannot change.
insert into public.admin_view_sessions (id, admin_user_id, target_user_id, reason, expires_at)
values ('c9000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000001',
  'password safety test', now() + interval '20 minutes');

select throws_ok(
  $$update auth.users set encrypted_password = crypt('view-as-password-1', gen_salt('bf')) where id = 'c3000000-0000-4000-8000-000000000001'$$,
  '42501', 'The password cannot be changed while an administrator is viewing this account.',
  'password changes are refused during an open administrator view');

select lives_ok(
  $$update auth.users set last_sign_in_at = now() where id = 'c3000000-0000-4000-8000-000000000001'$$,
  'other Auth bookkeeping still works during an administrator view');

update public.admin_view_sessions set started_at = now() - interval '10 minutes', expires_at = now() - interval '1 second'
where id = 'c9000000-0000-4000-8000-000000000001';
select lives_ok(
  $$update auth.users set encrypted_password = crypt('member-password-3', gen_salt('bf')) where id = 'c3000000-0000-4000-8000-000000000001'$$,
  'an expired view no longer blocks password changes');

-- 4. Details a stranger supplied before confirmation do not survive it.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values ('00000000-0000-0000-0000-000000000000', 'c5000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
  'pw-prefilled@test.invalid', '', null, '{"provider":"email","providers":["email"]}',
  '{"role":"freelancer","full_name":"Stranger Chosen","headline":"Fake headline","locale":"en"}', now(), now(), '', '', '', '');

select is((select role from public.profiles where id = 'c5000000-0000-4000-8000-000000000001'), 'freelancer',
  'a stranger''s sign-up metadata creates a pending profile before confirmation');

update auth.users set email_confirmed_at = now() where id = 'c5000000-0000-4000-8000-000000000001';

select ok(not exists (select 1 from public.profiles where id = 'c5000000-0000-4000-8000-000000000001')
  and not exists (select 1 from public.freelancer_profiles where user_id = 'c5000000-0000-4000-8000-000000000001'),
  'the pre-confirmation profile is removed when the owner confirms, so they choose their own account type');

select is((select raw_user_meta_data from auth.users where id = 'c5000000-0000-4000-8000-000000000001'), '{"locale":"en"}'::jsonb,
  'profile-shaping metadata is stripped at first confirmation; other keys stay');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values ('00000000-0000-0000-0000-000000000000', 'c6000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
  'pw-provisioned@test.invalid', '', now(), '{"provider":"email","providers":["email"]}',
  '{"role":"client","full_name":"Original"}', now(), now(), '', '', '', '');
update auth.users set raw_user_meta_data = raw_user_meta_data || '{"full_name":"Later Edit"}'
where id = 'c6000000-0000-4000-8000-000000000001';
select is((select raw_user_meta_data ->> 'full_name' from auth.users where id = 'c6000000-0000-4000-8000-000000000001'), 'Later Edit',
  'accounts provisioned already confirmed with details keep editing them normally');

update auth.users set raw_user_meta_data = raw_user_meta_data || '{"role":"client","full_name":"Re-added"}'
where id = 'c5000000-0000-4000-8000-000000000001';
select ok(not exists (select 1 from public.profiles where id = 'c5000000-0000-4000-8000-000000000001')
  and (select raw_user_meta_data ->> 'role' from auth.users where id = 'c5000000-0000-4000-8000-000000000001') is null,
  'Auth re-saving stale metadata after confirmation cannot bring the stranger''s account type back');

-- 5. Neither guard can be called directly through the API.
select ok(
  not has_function_privilege('authenticated', 'public.block_password_change_during_admin_view()', 'execute')
  and not has_function_privilege('anon', 'public.clear_password_set_before_email_confirmation()', 'execute')
  and not has_function_privilege('authenticated', 'public.reset_profile_created_before_confirmation()', 'execute'),
  'the guard functions are not callable by API roles');

select * from finish();
rollback;
