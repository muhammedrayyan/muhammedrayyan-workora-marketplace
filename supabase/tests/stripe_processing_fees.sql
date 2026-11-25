begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(34);

create or replace function pg_temp.set_claims(p_user_id uuid, p_aal text, p_method text, p_age interval default interval '0')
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
      'amr', jsonb_build_array(jsonb_build_object('method', p_method, 'timestamp', extract(epoch from now() - p_age)::bigint))
    )::text,
    true
  );
end;
$$;

create or replace function pg_temp.as_service()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
end;
$$;

-- A Stripe balance transaction as the webhook passes it.
create or replace function pg_temp.fee(
  p_source text, p_txn text, p_fee bigint, p_extra jsonb default '{}'::jsonb
)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'source', p_source, 'balance_transaction_id', p_txn,
    'fee_minor', p_fee, 'net_minor', 10000 - p_fee, 'amount_minor', 10000,
    'currency', 'XTS', 'occurred_at', '2031-03-10T12:00:00Z',
    'fee_details', jsonb_build_array(jsonb_build_object('type', 'stripe_fee', 'amount', p_fee, 'currency', 'XTS'))
  ) || p_extra
$$;

-- ---------------------------------------------------------------------------
-- Fixture (ISO test currency XTS, dates in 2031, rolled back).
-- ---------------------------------------------------------------------------
set local session_replication_role = replica;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email, '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
from (values
  ('f1000000-0000-4000-8000-0000000000a1'::uuid, 'fee-super@test.invalid'),
  ('f1000000-0000-4000-8000-0000000000c1'::uuid, 'fee-client@test.invalid'),
  ('f1000000-0000-4000-8000-0000000000c2'::uuid, 'fee-demo-client@test.invalid'),
  ('f1000000-0000-4000-8000-0000000000f1'::uuid, 'fee-freelancer@test.invalid')
) as people(id, email);

insert into public.profiles (id, email, role, full_name, display_name, account_status, email_verified_at, onboarding_completed, profile_review_status, is_demo, demo_key, demo_environment)
values
  ('f1000000-0000-4000-8000-0000000000a1', 'fee-super@test.invalid', 'admin', 'Fee Super', 'Fee Super', 'active', now(), true, 'approved', false, null, null),
  ('f1000000-0000-4000-8000-0000000000c1', 'fee-client@test.invalid', 'client', 'Fee Client', 'Fee Client', 'active', now(), true, 'approved', false, null, null),
  ('f1000000-0000-4000-8000-0000000000c2', 'fee-demo-client@test.invalid', 'client', 'Fee Demo Client', 'Fee Demo Client', 'active', now(), true, 'approved', true, 'goworkora-demo:fee-test:client', 'test'),
  ('f1000000-0000-4000-8000-0000000000f1', 'fee-freelancer@test.invalid', 'freelancer', 'Fee Freelancer', 'Fee Freelancer', 'active', now(), true, 'approved', false, null, null);

insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source) values
  ('f1000000-0000-4000-8000-0000000000a1', 'super_admin', 'active', 'trusted_tool');

insert into public.jobs (id, client_user_id, title, slug, description, category, experience_level, engagement_type, budget_min_minor, budget_max_minor, currency, status, created_at) values
  ('f3000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-0000000000c1', 'Fee job', 'fee-xts-job', 'Test job', 'Development & IT', 'intermediate', 'fixed', 1000, 200000, 'XTS', 'filled', '2031-03-01'),
  ('f3000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-0000000000c2', 'Demo fee job', 'fee-xts-demo-job', 'Test job', 'Development & IT', 'intermediate', 'fixed', 1000, 200000, 'XTS', 'filled', '2031-03-01');

insert into public.contracts (id, job_id, client_user_id, freelancer_user_id, title, contract_type, currency, total_value_minor, status, funding_status, created_at) values
  ('f4000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-0000000000c1', 'f1000000-0000-4000-8000-0000000000f1', 'Fee contract', 'fixed', 'XTS', 20000, 'active', 'verified_funded', '2031-03-01'),
  ('f4000000-0000-4000-8000-000000000002', 'f3000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-0000000000c2', 'f1000000-0000-4000-8000-0000000000f1', 'Demo fee contract', 'fixed', 'XTS', 10000, 'active', 'verified_funded', '2031-03-01');

insert into public.milestones (id, contract_id, title, amount_minor, currency, sequence, status, funding_source) values
  ('f5000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001', 'Kept', 10000, 'XTS', 1, 'funded', 'verified'),
  ('f5000000-0000-4000-8000-000000000002', 'f4000000-0000-4000-8000-000000000001', 'Refunded', 10000, 'XTS', 2, 'refunded', 'verified'),
  ('f5000000-0000-4000-8000-000000000003', 'f4000000-0000-4000-8000-000000000002', 'Demo', 10000, 'XTS', 1, 'funded', 'verified');

insert into public.payment_transactions (id, contract_id, milestone_id, payer_user_id, payee_user_id, transaction_type, provider, idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, currency, status, stripe_payment_intent_id, stripe_charge_id, stripe_refund_id, processed_at, created_at, updated_at) values
  ('f6000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001', 'f5000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-0000000000c1', 'f1000000-0000-4000-8000-0000000000f1', 'funding', 'stripe', 'fee-xts-1', 10000, 0, 10000, 'XTS', 'succeeded', 'pi_feetest1', 'ch_feetest1', null, '2031-03-10', '2031-03-10', '2031-03-10'),
  ('f6000000-0000-4000-8000-000000000002', 'f4000000-0000-4000-8000-000000000001', 'f5000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-0000000000c1', 'f1000000-0000-4000-8000-0000000000f1', 'funding', 'stripe', 'fee-xts-2', 10000, 0, 10000, 'XTS', 'succeeded', 'pi_feetest2', 'ch_feetest2', null, '2031-03-10', '2031-03-10', '2031-03-10'),
  ('f6000000-0000-4000-8000-000000000003', 'f4000000-0000-4000-8000-000000000001', 'f5000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-0000000000f1', 'f1000000-0000-4000-8000-0000000000c1', 'refund', 'stripe', 'fee-xts-3', 10000, 0, 10000, 'XTS', 'succeeded', null, null, 're_feetest1', '2031-03-12', '2031-03-12', '2031-03-12'),
  ('f6000000-0000-4000-8000-000000000004', 'f4000000-0000-4000-8000-000000000002', 'f5000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-0000000000c2', 'f1000000-0000-4000-8000-0000000000f1', 'funding', 'stripe', 'fee-xts-4', 10000, 0, 10000, 'XTS', 'succeeded', 'pi_feetestdemo', null, null, '2031-03-10', '2031-03-10', '2031-03-10');

insert into public.gospark_accounts (user_id) values ('f1000000-0000-4000-8000-0000000000f1') on conflict do nothing;
insert into public.gospark_packs (id, code, name, credits, amount_minor, currency, is_active)
values ('f7000000-0000-4000-8000-000000000001', 'xts-fee-pack', 'XTS fee pack', 10, 500, 'XTS', false);
-- Payment intent not attached yet: found through the checkout metadata.
insert into public.gospark_purchases (id, user_id, pack_id, credits, amount_minor, currency, status, idempotency_key, created_at, updated_at, completed_at) values
  ('f7100000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-0000000000f1', 'f7000000-0000-4000-8000-000000000001', 10, 500, 'XTS', 'succeeded', 'fee-xts-purchase-0001', '2031-03-11', '2031-03-11', '2031-03-11');

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('anon', 'public.record_stripe_processing_fee(jsonb, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.record_stripe_processing_fee(jsonb, boolean)', 'execute'),
  'browser roles cannot execute the fee recorder'
);
select ok(
  has_function_privilege('service_role', 'public.record_stripe_processing_fee(jsonb, boolean)', 'execute'),
  'the service role can execute the fee recorder'
);
select pg_temp.set_claims('f1000000-0000-4000-8000-0000000000a1', 'aal2', 'totp');
select throws_ok(
  $$select public.record_stripe_processing_fee(pg_temp.fee('charge', 'txn_feetest1', 320, '{"payment_intent_id":"pi_feetest1"}'))$$,
  '42501', 'Only the payment service can record Stripe fees',
  'an administrator session cannot record fees'
);

-- ---------------------------------------------------------------------------
-- Recording a charge fee
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
set local role service_role;

select is(
  public.record_stripe_processing_fee(pg_temp.fee('charge', 'txn_feetest1', 320, '{"payment_intent_id":"pi_feetest1","charge_id":"ch_feetest1"}')) ->> 'recorded',
  'true',
  'a succeeded charge fee is recorded'
);
select is(
  public.record_stripe_processing_fee(pg_temp.fee('charge', 'txn_feetest1', 320, '{"payment_intent_id":"pi_feetest1","charge_id":"ch_feetest1"}')) ->> 'duplicate',
  'true',
  'the same balance transaction replayed (webhook retry) is a duplicate'
);
select is(
  public.record_stripe_processing_fee(pg_temp.fee('charge', 'txn_feetest1', 320, '{"charge_id":"ch_feetest1"}')) ->> 'recorded',
  'false',
  'a later charge.updated for the same charge records nothing new'
);
reset role;

select is(
  (select count(*)::integer from public.finance_expenses where stripe_balance_transaction_id = 'txn_feetest1'),
  1,
  'exactly one expense row exists per balance transaction'
);
select results_eq(
  $$select stripe_balance_transaction_id, stripe_fee_minor, stripe_net_minor, stripe_fee_currency
    from public.payment_transactions where id = 'f6000000-0000-4000-8000-000000000001'$$,
  $$values ('txn_feetest1'::text, 320::bigint, 9680::bigint, 'XTS'::text)$$,
  'the fee, net, currency and balance transaction are stored on the funding record'
);
select results_eq(
  $$select source, category, vendor, amount_minor, currency, expense_date, payment_transaction_id, related_user_id, is_recurring
    from public.finance_expenses where stripe_balance_transaction_id = 'txn_feetest1'$$,
  $$values ('stripe_charge'::text, 'payment_processing'::text, 'Stripe'::text, 320::bigint, 'XTS'::text, date '2031-03-10',
    'f6000000-0000-4000-8000-000000000001'::uuid, 'f1000000-0000-4000-8000-0000000000c1'::uuid, false)$$,
  'the automatic expense is dated on the balance transaction and linked to the payment and payer'
);
select is(
  (select provider_data -> 'fee_details' -> 0 ->> 'type' from public.finance_expenses where stripe_balance_transaction_id = 'txn_feetest1'),
  'stripe_fee',
  'the Stripe fee breakdown is kept for audit'
);

-- ---------------------------------------------------------------------------
-- Other payments, refunds and edge cases
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
set local role service_role;
select is(
  public.record_stripe_processing_fee(pg_temp.fee('charge', 'txn_feetest2', 320, '{"payment_intent_id":"pi_feetest2"}')) ->> 'recorded',
  'true',
  'the second milestone charge fee is recorded'
);
select is(
  public.record_stripe_processing_fee(pg_temp.fee('charge', 'txn_feetestgs', 45, '{"payment_intent_id":"pi_feetestgs","gospark_purchase_id":"f7100000-0000-4000-8000-000000000001"}')) ->> 'recorded',
  'true',
  'a GoSpark purchase fee is recorded through its checkout metadata'
);
select is(
  public.record_stripe_processing_fee(pg_temp.fee('charge', 'txn_feetestdemo', 999, '{"payment_intent_id":"pi_feetestdemo"}')) ->> 'recorded',
  'true',
  'a demo account charge fee is recorded'
);
select is(
  public.record_stripe_processing_fee(pg_temp.fee('charge', 'txn_feetestunknown', 77, '{"payment_intent_id":"pi_not_goworkora"}')),
  '{"reason": "payment_not_found", "recorded": false}'::jsonb,
  'a charge that is not a GoWorkora payment records nothing'
);
select is(
  public.record_stripe_processing_fee(pg_temp.fee('refund', 'txn_feetestrefund0', 0, '{"refund_id":"re_feetest1","payment_intent_id":"pi_feetest2"}')) ->> 'reason',
  'no_fee',
  'a refund where Stripe keeps its fee adds no expense'
);
select is(
  public.record_stripe_processing_fee(pg_temp.fee('refund', 'txn_feetestrefund1', -100, '{"refund_id":"re_feetest1","payment_intent_id":"pi_feetest2"}')) ->> 'recorded',
  'true',
  'a fee Stripe returns on a refund is recorded'
);
select is(
  public.record_stripe_processing_fee(pg_temp.fee('dispute', 'txn_feetestdispute', 1500, '{"dispute_id":"dp_feetest","charge_id":"ch_feetest2"}')) ->> 'recorded',
  'true',
  'a dispute fee is recorded against the disputed charge'
);
select throws_ok(
  $$select public.record_stripe_processing_fee(pg_temp.fee('charge', 'txn_feetestneg', -5, '{"payment_intent_id":"pi_feetest1"}'))$$,
  '22023', 'A charge fee cannot be negative',
  'charge fees cannot be negative'
);
select throws_ok(
  $$select public.record_stripe_processing_fee(pg_temp.fee('charge', 'not-a-txn', 5, '{"payment_intent_id":"pi_feetest1"}'))$$,
  '22023', 'Invalid Stripe balance transaction identifier',
  'balance transaction ids are validated'
);
select throws_ok(
  $$select public.record_stripe_processing_fee(pg_temp.fee('charge', 'txn_feetestlive', 5, '{"payment_intent_id":"pi_feetest1"}'), true)$$,
  '42501', 'Live Stripe events are disabled',
  'live-mode fees are refused while payments are in test mode'
);
reset role;

select results_eq(
  $$select stripe_balance_transaction_id, stripe_fee_minor from public.payment_transactions where id = 'f6000000-0000-4000-8000-000000000001'$$,
  $$values ('txn_feetest1'::text, 320::bigint)$$,
  'a different balance transaction never overwrites the stored charge fee'
);
select results_eq(
  $$select stripe_balance_transaction_id, stripe_fee_minor from public.payment_transactions where id = 'f6000000-0000-4000-8000-000000000003'$$,
  $$values ('txn_feetestrefund0'::text, 0::bigint)$$,
  'the refund record keeps its own (first) refund balance transaction'
);
select results_eq(
  $$select stripe_balance_transaction_id, stripe_fee_minor, stripe_fee_currency from public.gospark_purchases where id = 'f7100000-0000-4000-8000-000000000001'$$,
  $$values ('txn_feetestgs'::text, 45::bigint, 'XTS'::text)$$,
  'the GoSpark purchase stores its fee'
);
select is(
  (select amount_minor from public.finance_expenses where stripe_balance_transaction_id = 'txn_feetestrefund1'),
  -100::bigint,
  'a returned fee is a negative (credit) automatic row'
);
select throws_ok(
  $$insert into public.finance_expenses (expense_date, category, vendor, amount_minor, currency) values ('2031-03-01', 'payment_processing', 'Stripe', 100, 'XTS')$$,
  '23514', null,
  'manual rows cannot use the automatic payment_processing category'
);

-- ---------------------------------------------------------------------------
-- Financials reporting
-- ---------------------------------------------------------------------------
select pg_temp.set_claims('f1000000-0000-4000-8000-0000000000a1', 'aal2', 'totp');
set local role authenticated;
create temp table fee_report on commit drop as
  select public.admin_finance_expenses('2031-03-01', '2031-03-31', 'XTS', false) as excl,
         public.admin_finance_expenses('2031-03-01', '2031-03-31', 'XTS', true) as incl,
         public.admin_finance_monthly(1, 'XTS', false, '2031-03-15') as monthly;
select throws_ok(
  $$select public.admin_finance_delete_expense((select id from public.finance_expenses where stripe_balance_transaction_id = 'txn_feetest1'), 'Trying to delete a Stripe fee')$$,
  'P0002', 'Expense not found',
  'administrators cannot delete an automatic Stripe fee'
);
select throws_ok(
  $$select public.admin_finance_save_expense((select id from public.finance_expenses where stripe_balance_transaction_id = 'txn_feetest1'), '2031-03-10', 'other', 'Stripe', '', 1, 'XTS', false, null, null, 'Trying to edit a Stripe fee')$$,
  'P0002', 'Expense not found',
  'administrators cannot edit an automatic Stripe fee'
);
reset role;

-- 320 + 320 + 45 + 1500 (dispute) - 100 (returned on refund) = 2085; the demo payer's 999 only with demo included.
select is(
  (select (excl -> 'expenses' -> 0 -> 'automatic' -> 'processing_fees' ->> 'amount_minor')::bigint from fee_report),
  2085::bigint,
  'processing fees appear as an automatic cost (demo excluded)'
);
select is(
  (select (excl -> 'expenses' -> 0 -> 'automatic' -> 'processing_fees' ->> 'quantity')::bigint from fee_report),
  3::bigint,
  'the processing fee line counts charges'
);
select is(
  (select (incl -> 'expenses' -> 0 -> 'automatic' -> 'processing_fees' ->> 'amount_minor')::bigint from fee_report),
  3084::bigint,
  'including demo accounts adds the demo payer''s fee'
);
select is(
  (select (excl -> 'expenses' -> 0 ->> 'manual_minor')::bigint + jsonb_array_length(excl -> 'records') + jsonb_array_length(excl -> 'occurrences') from fee_report),
  0::bigint,
  'automatic rows are not counted or listed as manual expenses'
);
select is(
  (select (excl -> 'expenses' -> 0 ->> 'total_minor')::bigint from fee_report),
  2085::bigint,
  'total expenses include each fee exactly once'
);
select is(
  (select (excl ->> 'processing_fees_recorded')::boolean from fee_report),
  true,
  'the Expenses tab knows processing fees are being recorded'
);
select is(
  (select (row -> 'expenses_minor')::bigint from fee_report, jsonb_array_elements(monthly -> 'rows') row where row ->> 'currency' = 'XTS'),
  2085::bigint,
  'monthly history includes the fees in expenses'
);

select * from finish();
rollback;
