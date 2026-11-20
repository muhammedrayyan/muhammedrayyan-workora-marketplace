begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(4);

-- Deterministic local-only identities. The transaction is rolled back.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values
  ('00000000-0000-0000-0000-000000000000', 'b1000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'dispute-notify-client@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Dispute Client"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'b2000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'dispute-notify-freelancer@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"freelancer","full_name":"Dispute Freelancer"}',
   now(), now(), '', '', '', '');

insert into public.jobs (
  id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status
)
values (
  'b4000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001',
  'Dispute notification job', 'dispute-notification-job',
  'Local-only job used to test dispute notifications.',
  'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'draft'
);

insert into public.contracts (
  id, job_id, client_user_id, freelancer_user_id, title, contract_type, currency,
  total_value_minor, status, funding_status
)
values (
  'b5000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000001',
  'b1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001',
  'Dispute notification contract', 'fixed', 'USD', 150000, 'active', 'not_funded'
);

insert into public.disputes (id, contract_id, opened_by_user_id, category, reason, status)
values (
  'b6000000-0000-4000-8000-000000000001', 'b5000000-0000-4000-8000-000000000001',
  'b1000000-0000-4000-8000-000000000001', 'payment',
  'Local-only dispute used to test participant notifications on status changes.', 'opened'
);

select is(
  (select count(*)::integer from public.notifications
   where data ->> 'dispute_id' = 'b6000000-0000-4000-8000-000000000001'),
  0,
  'inserting a dispute row does not notify by itself'
);

update public.disputes set status = 'under_review' where id = 'b6000000-0000-4000-8000-000000000001';

select is(
  (select count(*)::integer from public.notifications
   where data ->> 'dispute_id' = 'b6000000-0000-4000-8000-000000000001' and title = 'Dispute under review'),
  2,
  'both participants are told the dispute is under review'
);

update public.disputes
set status = 'resolved_client', resolution_notes = 'Resolved for the client after review.',
    resolved_at = now(), resolved_by_user_id = 'b1000000-0000-4000-8000-000000000001'
where id = 'b6000000-0000-4000-8000-000000000001';

select is(
  (select array_agg(user_id::text order by user_id::text) from public.notifications
   where data ->> 'dispute_id' = 'b6000000-0000-4000-8000-000000000001' and title = 'Dispute resolved'
     and body = 'Resolved for the client after review.'),
  array['b1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001'],
  'the resolution note reaches the client and the freelancer'
);

update public.disputes set reason = reason where id = 'b6000000-0000-4000-8000-000000000001';

select is(
  (select count(*)::integer from public.notifications
   where data ->> 'dispute_id' = 'b6000000-0000-4000-8000-000000000001'),
  4,
  'updates that do not change the status send nothing'
);

select * from finish();
rollback;
