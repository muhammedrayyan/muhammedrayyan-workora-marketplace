begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(8);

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

-- 4. Neither guard can be called directly through the API.
select ok(
  not has_function_privilege('authenticated', 'public.block_password_change_during_admin_view()', 'execute')
  and not has_function_privilege('anon', 'public.clear_password_set_before_email_confirmation()', 'execute'),
  'the guard functions are not callable by API roles');

select * from finish();
rollback;
