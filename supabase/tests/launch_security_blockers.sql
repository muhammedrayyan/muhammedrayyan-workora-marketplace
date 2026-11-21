begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

create or replace function pg_temp.set_authenticated_user(p_user_id uuid)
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
      'aal', 'aal1'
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
  (
    '00000000-0000-0000-0000-000000000000', '81000000-0000-4000-8000-000000000001',
    'authenticated', 'authenticated', 'launch-blockers-client@test.invalid',
    crypt('local-test-only', gen_salt('bf')), now(), now(),
    '{"provider":"email","providers":["email"]}',
    '{"role":"client","full_name":"Launch Blockers Client"}',
    now(), now(), '', '', '', ''
  ),
  (
    '00000000-0000-0000-0000-000000000000', '82000000-0000-4000-8000-000000000001',
    'authenticated', 'authenticated', 'launch-blockers-freelancer@test.invalid',
    crypt('local-test-only', gen_salt('bf')), now(), now(),
    '{"provider":"email","providers":["email"]}',
    '{"role":"freelancer","full_name":"Launch Blockers Freelancer"}',
    now(), now(), '', '', '', ''
  );

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set account_status = 'active', email_verified_at = now(), onboarding_completed = true,
    profile_review_status = 'approved'
where id in ('81000000-0000-4000-8000-000000000001', '82000000-0000-4000-8000-000000000001');
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.jobs (
  id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility,
  status, published_at
)
values (
  '84000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000001',
  'Launch blockers test job', 'launch-blockers-test-job',
  'Local-only job used to test proposal insert and payout guards.',
  'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public',
  'published', now()
);

-- Proposals: direct inserts must start as unpaid drafts --------------------

select pg_temp.set_authenticated_user('82000000-0000-4000-8000-000000000001');
set local role authenticated;

select throws_ok(
  $$insert into public.proposals (job_id, freelancer_user_id, cover_letter, proposed_budget_minor, currency, status)
    values ('84000000-0000-4000-8000-000000000001', '82000000-0000-4000-8000-000000000001',
      'Skipping submit_proposal to avoid GoSparks and validation.', 150000, 'USD', 'submitted')$$,
  '42501',
  null,
  'freelancers cannot insert an already-submitted proposal'
);
select throws_ok(
  $$insert into public.proposals (job_id, freelancer_user_id, cover_letter, proposed_budget_minor, currency, status, submitted_at)
    values ('84000000-0000-4000-8000-000000000001', '82000000-0000-4000-8000-000000000001',
      'Claiming the accepted slot directly.', 150000, 'USD', 'accepted', now())$$,
  '42501',
  null,
  'freelancers cannot insert an accepted proposal'
);
select lives_ok(
  $$insert into public.proposals (id, job_id, freelancer_user_id, cover_letter, proposed_budget_minor, currency, status, submitted_at)
    values ('85000000-0000-4000-8000-000000000001', '84000000-0000-4000-8000-000000000001',
      '82000000-0000-4000-8000-000000000001', 'Draft created the way the app does it.',
      150000, 'USD', 'draft', null)$$,
  'freelancers can still create drafts the way the app does'
);
select throws_ok(
  $$update public.proposals set status = 'submitted', submitted_at = now()
    where id = '85000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'drafts still cannot be submitted without submit_proposal'
);

-- Guard flags fail closed when never set on the connection -----------------
-- workora.allow_freelancer_system_update is deliberately never set in this
-- session, so current_setting(..., true) returns NULL here.

select is(
  current_setting('workora.allow_freelancer_system_update', true),
  null,
  'the freelancer system flag has never been set on this connection'
);
select throws_ok(
  $$update public.freelancer_profiles
    set verification_status = 'verified', average_rating = 5, total_earned_minor = 99999999
    where user_id = '82000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'freelancers cannot self-verify or inflate ratings when the guard flag was never set'
);

reset role;

-- Release and refund are mutually exclusive per milestone -------------------

insert into public.contracts (
  id, job_id, client_user_id, freelancer_user_id, title, contract_type,
  currency, total_value_minor
)
values (
  '86000000-0000-4000-8000-000000000001', '84000000-0000-4000-8000-000000000001',
  '81000000-0000-4000-8000-000000000001', '82000000-0000-4000-8000-000000000001',
  'Launch blockers test contract', 'fixed', 'USD', 150000
);
insert into public.milestones (id, contract_id, title, amount_minor, currency, sequence)
values (
  '87000000-0000-4000-8000-000000000001', '86000000-0000-4000-8000-000000000001',
  'Launch blockers milestone', 150000, 'USD', 1
);
insert into public.payment_transactions (
  contract_id, milestone_id, payer_user_id, payee_user_id, transaction_type,
  idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, currency, status
)
values (
  '86000000-0000-4000-8000-000000000001', '87000000-0000-4000-8000-000000000001',
  '81000000-0000-4000-8000-000000000001', '82000000-0000-4000-8000-000000000001',
  'release', 'launch-blockers-release-0001', 150000, 15000, 135000, 'USD', 'pending'
);

select throws_ok(
  $$insert into public.payment_transactions (
      contract_id, milestone_id, payer_user_id, payee_user_id, transaction_type,
      idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, currency, status
    ) values (
      '86000000-0000-4000-8000-000000000001', '87000000-0000-4000-8000-000000000001',
      '82000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000001',
      'refund', 'launch-blockers-refund-0001', 150000, 0, 150000, 'USD', 'pending'
    )$$,
  '23514',
  null,
  'a refund cannot start while a release is pending'
);

update public.payment_transactions set status = 'failed'
where idempotency_key = 'launch-blockers-release-0001';

select lives_ok(
  $$insert into public.payment_transactions (
      contract_id, milestone_id, payer_user_id, payee_user_id, transaction_type,
      idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, currency, status
    ) values (
      '86000000-0000-4000-8000-000000000001', '87000000-0000-4000-8000-000000000001',
      '82000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000001',
      'refund', 'launch-blockers-refund-0002', 150000, 0, 150000, 'USD', 'pending'
    )$$,
  'a refund can start once the release has definitively failed'
);
select throws_ok(
  $$insert into public.payment_transactions (
      contract_id, milestone_id, payer_user_id, payee_user_id, transaction_type,
      idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, currency, status
    ) values (
      '86000000-0000-4000-8000-000000000001', '87000000-0000-4000-8000-000000000001',
      '81000000-0000-4000-8000-000000000001', '82000000-0000-4000-8000-000000000001',
      'release', 'launch-blockers-release-0002', 150000, 15000, 135000, 'USD', 'pending'
    )$$,
  '23514',
  null,
  'a release cannot start while a refund is pending'
);

select * from finish();
rollback;
