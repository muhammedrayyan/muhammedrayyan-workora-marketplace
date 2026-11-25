begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(4);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email, '', now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('role', 'client', 'full_name', name), now(), now(), '', '', '', ''
from (values
  ('d1000000-0000-4000-8000-000000000001'::uuid, 'link-owner@test.invalid', 'Link Owner'),
  ('d2000000-0000-4000-8000-000000000001'::uuid, 'link-stranger@test.invalid', 'Link Stranger')
) as people(id, email, name);

insert into public.companies (id, owner_user_id, name, slug)
values ('d9000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'Linked Co', 'linked-co-guard-test');

create or replace function pg_temp.as_user(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user::text, 'role', 'authenticated')::text, true);
end;
$$;

select pg_temp.as_user('d1000000-0000-4000-8000-000000000001');
select lives_ok(
  $$update public.client_profiles set company_id = 'd9000000-0000-4000-8000-000000000001' where user_id = 'd1000000-0000-4000-8000-000000000001'$$,
  'an owner can link their profile to their own company');

select pg_temp.as_user('d2000000-0000-4000-8000-000000000001');
select throws_ok(
  $$update public.client_profiles set company_id = 'd9000000-0000-4000-8000-000000000001' where user_id = 'd2000000-0000-4000-8000-000000000001'$$,
  '42501', 'You can only link your profile to a company you own or have joined',
  'a client cannot link their profile to someone else''s company');

reset request.jwt.claims;
reset request.jwt.claim.sub;
insert into public.company_members (company_id, user_id, role, status)
values ('d9000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'recruiter', 'active');

select pg_temp.as_user('d2000000-0000-4000-8000-000000000001');
select lives_ok(
  $$update public.client_profiles set company_id = 'd9000000-0000-4000-8000-000000000001' where user_id = 'd2000000-0000-4000-8000-000000000001'$$,
  'an active member can link their profile to the company they joined');

select lives_ok(
  $$update public.client_profiles set company_id = null where user_id = 'd2000000-0000-4000-8000-000000000001'$$,
  'anyone can unlink their own profile');

select * from finish();
rollback;
