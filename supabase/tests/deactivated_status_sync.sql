begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(3);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values ('00000000-0000-0000-0000-000000000000', 'e1000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
  'deactivated-sync@test.invalid', '', now(), '{"provider":"email","providers":["email"]}',
  '{"role":"client","full_name":"Deactivated Sync"}', now(), now(), '', '', '', '');

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set account_status = 'deactivated' where id = 'e1000000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);

update auth.users set raw_user_meta_data = raw_user_meta_data || '{"locale":"en"}'
where id = 'e1000000-0000-4000-8000-000000000001';
select is((select account_status from public.profiles where id = 'e1000000-0000-4000-8000-000000000001'), 'deactivated',
  'a metadata change does not reactivate a deactivated account');

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set account_status = 'suspended' where id = 'e1000000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);
update auth.users set raw_user_meta_data = raw_user_meta_data || '{"locale":"fr"}'
where id = 'e1000000-0000-4000-8000-000000000001';
select is((select account_status from public.profiles where id = 'e1000000-0000-4000-8000-000000000001'), 'suspended',
  'a metadata change does not reactivate a suspended account');

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set account_status = 'active' where id = 'e1000000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);
update auth.users set raw_user_meta_data = raw_user_meta_data || '{"locale":"de"}'
where id = 'e1000000-0000-4000-8000-000000000001';
select is((select account_status from public.profiles where id = 'e1000000-0000-4000-8000-000000000001'), 'active',
  'active accounts stay active');

select * from finish();
rollback;
