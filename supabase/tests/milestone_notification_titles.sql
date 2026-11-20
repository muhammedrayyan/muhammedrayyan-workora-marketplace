begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(5);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values (
  '00000000-0000-0000-0000-000000000000', 'c3000000-0000-4000-8000-000000000001',
  'authenticated', 'authenticated', 'milestone-titles@test.invalid',
  crypt('local-test-only', gen_salt('bf')), now(), now(),
  '{"provider":"email","providers":["email"]}', '{"role":"freelancer","full_name":"Milestone Titles"}',
  now(), now(), '', '', '', ''
);

insert into public.notifications (id, user_id, notification_type, title, body)
values
  ('c4000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000001', 'milestone_approved', 'Approved', 'Phase 1'),
  ('c4000000-0000-4000-8000-000000000002', 'c3000000-0000-4000-8000-000000000001', 'milestone_funding_requested', 'Funding Requested', 'Phase 1'),
  ('c4000000-0000-4000-8000-000000000003', 'c3000000-0000-4000-8000-000000000001', 'milestone_released', 'Milestone payment released', 'Phase 1'),
  ('c4000000-0000-4000-8000-000000000004', 'c3000000-0000-4000-8000-000000000001', 'proposal_viewed', 'Viewed', 'Job');

select is(
  (select title from public.notifications where id = 'c4000000-0000-4000-8000-000000000001'),
  'Milestone approved',
  'a generated one-word milestone title gains its milestone context'
);
select is(
  (select title from public.notifications where id = 'c4000000-0000-4000-8000-000000000002'),
  'Milestone funding requested',
  'generated Title Case milestone titles become sentence case'
);
select is(
  (select title from public.notifications where id = 'c4000000-0000-4000-8000-000000000003'),
  'Milestone payment released',
  'hand-written milestone titles are left as written'
);
select is(
  (select title from public.notifications where id = 'c4000000-0000-4000-8000-000000000004'),
  'Viewed',
  'non-milestone notifications are untouched'
);
select is(
  (select template_data ->> 'title' from public.notification_email_queue
    where notification_id = 'c4000000-0000-4000-8000-000000000001'),
  'Milestone approved',
  'the queued email uses the descriptive title'
);

select * from finish();
rollback;
