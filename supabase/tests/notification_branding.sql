begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(3);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values (
  '00000000-0000-0000-0000-000000000000', 'c1000000-0000-4000-8000-000000000001',
  'authenticated', 'authenticated', 'branding-check@test.invalid',
  crypt('local-test-only', gen_salt('bf')), now(), now(),
  '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Branding Check"}',
  now(), now(), '', '', '', ''
);

insert into public.notifications (id, user_id, notification_type, title, body)
values
  ('c2000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'new_message', 'New Workora message', 'Workora Labs sent a file'),
  ('c2000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000001', 'new_message', 'Welcome to GoWorkora', '');

select is(
  (select title from public.notifications where id = 'c2000000-0000-4000-8000-000000000001'),
  'New GoWorkora message',
  'legacy brand in a system title is normalised'
);
select is(
  (select body from public.notifications where id = 'c2000000-0000-4000-8000-000000000001'),
  'Workora Labs sent a file',
  'bodies, which can quote user content, are untouched'
);
select is(
  (select title from public.notifications where id = 'c2000000-0000-4000-8000-000000000002'),
  'Welcome to GoWorkora',
  'the current brand is not doubled'
);

select * from finish();
rollback;
