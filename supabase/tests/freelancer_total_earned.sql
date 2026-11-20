begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(3);

-- Deterministic local-only identities. The transaction is rolled back.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values
  ('00000000-0000-0000-0000-000000000000', 'f1000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'earned-client@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Earned Client"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'f2000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'earned-freelancer@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"freelancer","full_name":"Earned Freelancer"}',
   now(), now(), '', '', '', '');

insert into public.freelancer_profiles (user_id, profile_slug) values ('f2000000-0000-4000-8000-000000000001', 'earned-freelancer-test')
on conflict (user_id) do nothing;

insert into public.jobs (
  id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status
)
values (
  'f4000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001',
  'Earnings job', 'earnings-job', 'Local-only job used to test earnings totals.',
  'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'draft'
);
insert into public.contracts (
  id, job_id, client_user_id, freelancer_user_id, title, contract_type, currency,
  total_value_minor, status, funding_status
)
values (
  'f5000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001',
  'f1000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001',
  'Earnings contract', 'fixed', 'USD', 150000, 'active', 'verified_funded'
);

insert into public.payment_transactions (
  id, contract_id, payer_user_id, payee_user_id, transaction_type, provider,
  idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, currency, status
)
values (
  'f6000000-0000-4000-8000-000000000001', 'f5000000-0000-4000-8000-000000000001',
  'f1000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001',
  'release', 'stripe', 'earned-test-release-0001', 50000, 5000, 45000, 'USD', 'pending'
);

select is(
  (select total_earned_minor from public.freelancer_profiles where user_id = 'f2000000-0000-4000-8000-000000000001'),
  0::bigint, 'a pending release does not count as earned'
);

update public.payment_transactions set status = 'succeeded', processed_at = now()
where id = 'f6000000-0000-4000-8000-000000000001';

select is(
  (select total_earned_minor from public.freelancer_profiles where user_id = 'f2000000-0000-4000-8000-000000000001'),
  50000::bigint, 'a succeeded release adds the gross amount to total earned'
);

update public.payment_transactions set status = 'reversed'
where id = 'f6000000-0000-4000-8000-000000000001';

select is(
  (select total_earned_minor from public.freelancer_profiles where user_id = 'f2000000-0000-4000-8000-000000000001'),
  0::bigint, 'a reversed release is removed from total earned'
);

select * from finish();
rollback;
