begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(14);

create or replace function pg_temp.set_claims(p_user_id uuid, p_aal text, p_method text)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', p_user_id::text,
      'role', 'authenticated',
      'aal', p_aal,
      'amr', jsonb_build_array(jsonb_build_object('method', p_method, 'timestamp', extract(epoch from now())::bigint))
    )::text,
    true
  );
end;
$$;

-- Deterministic local-only identities. The transaction is rolled back.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values
  ('00000000-0000-0000-0000-000000000000', 'd1000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'offer-client@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Offer Client"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'd2000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'offer-freelancer@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"freelancer","full_name":"Offer Freelancer"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'd3000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'offer-admin@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Offer Administrator"}',
   now(), now(), '', '', '', '');

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set account_status = 'active', email_verified_at = now(), onboarding_completed = true,
    profile_review_status = 'approved'
where id in ('d1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001');
update public.profiles
set role = 'admin', account_status = 'active', email_verified_at = now(),
    onboarding_completed = true, profile_visibility = 'private'
where id = 'd3000000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('d3000000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;


insert into public.jobs (
  id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status, published_at
)
values (
  'd4000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001',
  'Offer lifecycle job', 'offer-lifecycle-job',
  'Local-only job used to test offer withdrawal and the proposal conversation.',
  'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'published', now()
);

insert into public.proposals (id, job_id, freelancer_user_id, cover_letter, proposed_budget_minor, currency, status)
values ('d5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001',
  'd2000000-0000-4000-8000-000000000001', 'I can deliver this project on time.', 150000, 'USD', 'submitted');

-- The client starts the proposal conversation and both sides talk ----------

select pg_temp.set_claims('d1000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select lives_ok(
  $$select public.start_job_conversation('d5000000-0000-4000-8000-000000000001')$$,
  'the client opens the proposal conversation'
);
select lives_ok(
  $$select public.send_conversation_message((select id from public.conversations where proposal_id = 'd5000000-0000-4000-8000-000000000001'), 'Hello, can we talk about scope?', gen_random_uuid())$$,
  'the client sends a proposal message'
);

-- The client withdraws a pending offer -------------------------------------

select lives_ok(
  $$select public.send_proposal_offer('d5000000-0000-4000-8000-000000000001', null, 150000, '3 weeks', 'Initial offer')$$,
  'the client sends an offer'
);
reset role;

select pg_temp.set_claims('d2000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select throws_ok(
  $$select public.withdraw_proposal_offer((select id from public.proposal_offers where proposal_id = 'd5000000-0000-4000-8000-000000000001' and status = 'pending'))$$,
  '42501', null, 'the freelancer cannot withdraw the client offer'
);
reset role;

select pg_temp.set_claims('d1000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select lives_ok(
  $$select public.withdraw_proposal_offer((select id from public.proposal_offers where proposal_id = 'd5000000-0000-4000-8000-000000000001' and status = 'pending'), 'Budget changed')$$,
  'the client withdraws the pending offer'
);
reset role;

select is(
  (select status from public.proposal_offers where proposal_id = 'd5000000-0000-4000-8000-000000000001'),
  'withdrawn', 'the offer is withdrawn'
);
select is(
  (select status from public.proposals where id = 'd5000000-0000-4000-8000-000000000001'),
  'shortlisted', 'the application goes back to the shortlist'
);
select is(
  (select count(*)::integer from public.notifications
   where notification_type = 'proposal_offer_withdrawn'
     and user_id in ('d1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001')),
  2, 'both sides are notified about the withdrawn offer'
);

select pg_temp.set_claims('d2000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select throws_ok(
  $$select public.respond_to_proposal_offer((select id from public.proposal_offers where proposal_id = 'd5000000-0000-4000-8000-000000000001'), 'accepted')$$,
  '23514', null, 'a withdrawn offer can no longer be accepted'
);
reset role;

-- Accepting a new offer continues the proposal conversation ----------------

select pg_temp.set_claims('d1000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select lives_ok(
  $$select public.send_proposal_offer('d5000000-0000-4000-8000-000000000001', null, 140000, '3 weeks', 'Revised offer')$$,
  'the client sends a revised offer'
);
reset role;

select pg_temp.set_claims('d2000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select lives_ok(
  $$select public.respond_to_proposal_offer((select id from public.proposal_offers where proposal_id = 'd5000000-0000-4000-8000-000000000001' and status = 'pending'), 'accepted')$$,
  'the freelancer accepts the revised offer'
);
reset role;

select is(
  (select count(*)::integer from public.conversations
   where proposal_id = 'd5000000-0000-4000-8000-000000000001'
      or contract_id = (select id from public.contracts where proposal_id = 'd5000000-0000-4000-8000-000000000001')),
  1, 'the contract reuses the proposal conversation instead of creating a new one'
);
select is(
  (select conversation_type || '|' || (contract_id is not null)::text from public.conversations
   where proposal_id = 'd5000000-0000-4000-8000-000000000001'),
  'contract|true', 'the proposal conversation is linked to the contract'
);
select ok(
  (select count(*) from public.messages m join public.conversations c on c.id = m.conversation_id
   where c.proposal_id = 'd5000000-0000-4000-8000-000000000001') >= 2
  and exists (select 1 from public.messages m join public.conversations c on c.id = m.conversation_id
   where c.proposal_id = 'd5000000-0000-4000-8000-000000000001' and m.body = 'Hello, can we talk about scope?'),
  'earlier proposal messages stay in the contract thread'
);

select * from finish();
rollback;
