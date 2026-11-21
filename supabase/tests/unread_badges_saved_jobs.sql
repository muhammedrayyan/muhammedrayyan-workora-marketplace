begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(11);

create or replace function pg_temp.act_as(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal1')::text,
    true
  );
end;
$$;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values
  ('00000000-0000-0000-0000-000000000000', 'e1000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'badge-client@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Badge Client"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'e1000000-0000-4000-8000-000000000002',
   'authenticated', 'authenticated', 'badge-freelancer@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"freelancer","full_name":"Badge Freelancer"}',
   now(), now(), '', '', '', '');

update public.profiles
set onboarding_completed = true,
    profile_review_status = 'approved',
    email_verified_at = coalesce(email_verified_at, now())
where id in ('e1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002');

-- Unread badge counts --------------------------------------------------------
insert into public.conversations (id, created_by_user_id, subject, conversation_type)
values ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'Badge check', 'direct');

insert into public.conversation_members (conversation_id, user_id, member_role, joined_at)
values
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'owner', now() - interval '1 hour'),
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002', 'member', now() - interval '1 hour');

insert into public.messages (conversation_id, sender_user_id, body, created_at)
values
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'Hello there', now() - interval '10 minutes'),
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'Any update?', now() - interval '5 minutes'),
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002', 'On it', now() - interval '4 minutes');

insert into public.notifications (user_id, notification_type, title, body)
values
  ('e1000000-0000-4000-8000-000000000002', 'proposal_update', 'Proposal viewed', ''),
  ('e1000000-0000-4000-8000-000000000002', 'proposal_update', 'Proposal shortlisted', '');

select pg_temp.act_as('e1000000-0000-4000-8000-000000000002');
set local role authenticated;

select is(
  (select unread_messages from public.get_unread_counts()),
  2::bigint,
  'messages from the other member since joining count as unread; own messages do not'
);
select is(
  (select unread_notifications from public.get_unread_counts()),
  2::bigint,
  'unread notifications are counted'
);

select public.mark_conversation_read('e2000000-0000-4000-8000-000000000001');
select is(
  (select unread_messages from public.get_unread_counts()),
  0::bigint,
  'reading the conversation clears the message badge'
);

select public.mark_all_notifications_read();
select is(
  (select unread_notifications from public.get_unread_counts()),
  0::bigint,
  'marking notifications read clears the notification badge'
);

select pg_temp.act_as('e1000000-0000-4000-8000-000000000001');
select is(
  (select unread_messages from public.get_unread_counts()),
  1::bigint,
  'each member only sees their own unread total'
);

reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000000');
set local role anon;
select throws_ok(
  'select * from public.get_unread_counts()',
  '42501',
  null,
  'anonymous visitors cannot call get_unread_counts'
);
reset role;

-- Saved jobs that stop accepting proposals --------------------------------------
select pg_temp.act_as('e1000000-0000-4000-8000-000000000001');
insert into public.jobs (
  id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status, published_at
)
values
  ('e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001',
   'Open saved job', 'badge-open-saved-job', repeat('O', 60), 'Development & IT',
   'intermediate', 'fixed', 10000, 20000, 'USD', 'public', 'published', now()),
  ('e3000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000001',
   'Filled saved job', 'badge-filled-saved-job', repeat('F', 60), 'Development & IT',
   'intermediate', 'fixed', 10000, 20000, 'USD', 'public', 'published', now());

select pg_temp.act_as('e1000000-0000-4000-8000-000000000002');
insert into public.saved_jobs (user_id, job_id)
values
  ('e1000000-0000-4000-8000-000000000002', 'e3000000-0000-4000-8000-000000000001'),
  ('e1000000-0000-4000-8000-000000000002', 'e3000000-0000-4000-8000-000000000002');

alter table public.jobs disable trigger user;
update public.jobs set status = 'filled' where id = 'e3000000-0000-4000-8000-000000000002';
alter table public.jobs enable trigger user;

select pg_temp.act_as('e1000000-0000-4000-8000-000000000002');
set local role authenticated;

select is(
  (select count(*) from public.jobs where id = 'e3000000-0000-4000-8000-000000000002'),
  0::bigint,
  'the filled job is no longer readable through the jobs table'
);
select is(
  (select count(*) from public.list_saved_jobs()),
  2::bigint,
  'list_saved_jobs keeps the filled job in Saved jobs'
);
select is(
  (select accepting_proposals from public.list_saved_jobs() where job_id = 'e3000000-0000-4000-8000-000000000002'),
  false,
  'the filled job is flagged as no longer accepting proposals'
);
select is(
  (select accepting_proposals from public.list_saved_jobs() where job_id = 'e3000000-0000-4000-8000-000000000001'),
  true,
  'the open job still accepts proposals'
);

reset role;
alter table public.jobs disable trigger user;
update public.jobs set moderation_status = 'hidden' where id = 'e3000000-0000-4000-8000-000000000002';
alter table public.jobs enable trigger user;
select pg_temp.act_as('e1000000-0000-4000-8000-000000000002');
set local role authenticated;
select is(
  (select count(*) from public.list_saved_jobs() where job_id = 'e3000000-0000-4000-8000-000000000002'),
  0::bigint,
  'moderated jobs do not resurface through saved jobs'
);

select * from finish();
rollback;
