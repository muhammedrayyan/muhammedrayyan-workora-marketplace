begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(17);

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
  ('00000000-0000-0000-0000-000000000000', 'c1000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'hold-client@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Hold Client"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'c2000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'hold-freelancer@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"freelancer","full_name":"Hold Freelancer"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'c3000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'hold-admin@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Hold Administrator"}',
   now(), now(), '', '', '', '');

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set account_status = 'active', email_verified_at = now(), onboarding_completed = true
where id in ('c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001');
update public.profiles
set role = 'admin', account_status = 'active', email_verified_at = now(),
    onboarding_completed = true, profile_visibility = 'private'
where id = 'c3000000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('c3000000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;


insert into public.jobs (
  id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status
)
values (
  'c4000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001',
  'Dispute hold job', 'dispute-hold-job',
  'Local-only job used to test the dispute contract hold.',
  'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'draft'
);

insert into public.contracts (
  id, job_id, client_user_id, freelancer_user_id, title, contract_type, currency,
  total_value_minor, status, funding_status
)
values (
  'c5000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000001',
  'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001',
  'Dispute hold contract', 'fixed', 'USD', 150000, 'active', 'test_funded'
);

select set_config('workora.allow_milestone_transition', 'on', true);
insert into public.milestones (id, contract_id, title, amount_minor, currency, status, funding_source, sequence)
values
  ('c6000000-0000-4000-8000-000000000001', 'c5000000-0000-4000-8000-000000000001', 'Submitted work', 50000, 'USD', 'submitted', 'test', 1),
  ('c6000000-0000-4000-8000-000000000002', 'c5000000-0000-4000-8000-000000000001', 'Work in progress', 50000, 'USD', 'in_progress', 'test', 2),
  ('c6000000-0000-4000-8000-000000000003', 'c5000000-0000-4000-8000-000000000001', 'Awaiting funding', 50000, 'USD', 'awaiting_funding', 'unfunded', 3);
select set_config('workora.allow_milestone_transition', 'off', true);

-- Opening a dispute puts the contract on hold --------------------------------

select pg_temp.set_claims('c1000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select throws_ok(
  $$select public.change_contract_state('c5000000-0000-4000-8000-000000000001', 'disputed', 'Trying to hold without a dispute')$$,
  '42501', 'Open a dispute to put this contract on hold',
  'participants cannot hold a contract without opening a dispute'
);
select lives_ok(
  $$select public.open_contract_dispute('c5000000-0000-4000-8000-000000000001', null, 'quality',
    'The delivered work does not match the agreed scope for this contract.', '{}'::jsonb)$$,
  'the client can open a dispute'
);
reset role;

select is(
  (select status || '|' || dispute_hold_previous_status from public.contracts where id = 'c5000000-0000-4000-8000-000000000001'),
  'disputed|active',
  'the contract is on hold and remembers its previous status'
);

-- Milestone progress is blocked in the database while on hold ---------------

select pg_temp.set_claims('c1000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select throws_ok(
  $$select public.change_milestone_state('c6000000-0000-4000-8000-000000000001', 'approved', null)$$,
  '23514', null, 'the client cannot approve a milestone while the contract is on hold'
);
reset role;

-- prepare_milestone_funding is called by the trusted Edge Function.
select throws_ok(
  $$select public.prepare_milestone_funding('c1000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000003', 'hold-test-funding-key-0001')$$,
  '23514', null, 'milestone funding cannot start while the contract is on hold'
);

select throws_ok(
  $$insert into public.payment_transactions (contract_id, milestone_id, payer_user_id, payee_user_id, transaction_type, provider, idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, currency, status)
    values ('c5000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001', 'release', 'stripe', 'hold-test-release-key-0001', 50000, 5000, 45000, 'USD', 'pending')$$,
  '23514', 'This contract is on hold while a dispute is open',
  'no release transaction can be created while the contract is on hold'
);

select pg_temp.set_claims('c2000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select throws_ok(
  $$select public.submit_milestone_work('c6000000-0000-4000-8000-000000000002', 'Here is the finished work for review.', null, null, null, null)$$,
  '23514', null, 'the freelancer cannot submit work while the contract is on hold'
);
reset role;

-- An admin cannot lift the hold while the dispute is open --------------------

select pg_temp.set_claims('c3000000-0000-4000-8000-000000000001', 'aal2', 'totp');
set local role authenticated;
select throws_ok(
  $$select public.change_contract_state('c5000000-0000-4000-8000-000000000001', 'active', 'Lifting the hold early')$$,
  '23514', 'Resolve or cancel the open dispute before changing this contract',
  'an admin cannot lift the hold while the dispute is open'
);
select lives_ok(
  $$select public.admin_transition_dispute((select id from public.disputes where contract_id = 'c5000000-0000-4000-8000-000000000001'),
    'under_review', 'We are reviewing the case.', 'Reviewing evidence from both sides')$$,
  'an admin can move the dispute to review'
);
select is(
  (select status from public.contracts where id = 'c5000000-0000-4000-8000-000000000001'),
  'disputed', 'the contract stays on hold during review'
);
select lives_ok(
  $$select public.admin_transition_dispute((select id from public.disputes where contract_id = 'c5000000-0000-4000-8000-000000000001'),
    'resolved_split', 'Resolved with a split outcome.', 'Both parties accepted the split outcome', 'split', 'restore')$$,
  'an admin can resolve the dispute and restore the contract'
);
reset role;

select is(
  (select status || '|' || coalesce(dispute_hold_previous_status, 'none') from public.contracts where id = 'c5000000-0000-4000-8000-000000000001'),
  'active|none',
  'resolving the dispute returns the contract to its previous status'
);
select ok(
  exists (select 1 from public.contract_events where contract_id = 'c5000000-0000-4000-8000-000000000001' and event_type = 'contract_dispute_hold_released'),
  'releasing the hold is recorded in the contract history'
);

-- Resolving with a cancelled outcome cancels the contract -------------------

select pg_temp.set_claims('c2000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select lives_ok(
  $$select public.open_contract_dispute('c5000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000002', 'payment',
    'The client has stopped responding and the milestone cannot be completed.', '{}'::jsonb)$$,
  'the freelancer can open a second dispute'
);
reset role;
select pg_temp.set_claims('c3000000-0000-4000-8000-000000000001', 'aal2', 'totp');
set local role authenticated;
select lives_ok(
  $$select public.admin_transition_dispute((select id from public.disputes where contract_id = 'c5000000-0000-4000-8000-000000000001' and status = 'opened'),
    'under_review', 'Reviewing.', 'Reviewing the second dispute')$$,
  'the second dispute moves to review'
);
select lives_ok(
  $$select public.admin_transition_dispute((select id from public.disputes where contract_id = 'c5000000-0000-4000-8000-000000000001' and status = 'under_review'),
    'resolved_freelancer', 'Resolved for the freelancer.', 'Client abandoned the contract', 'refund handled separately', 'cancelled')$$,
  'an admin can resolve the dispute with a cancelled outcome'
);
reset role;
select is(
  (select status from public.contracts where id = 'c5000000-0000-4000-8000-000000000001'),
  'cancelled', 'the contract is cancelled per the dispute outcome'
);

select * from finish();
rollback;
