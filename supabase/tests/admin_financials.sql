begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(37);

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

-- ---------------------------------------------------------------------------
-- Fixture. Every money row uses the ISO test currency XTS and dates in 2030,
-- so totals are isolated from whatever else is in the database. Rolled back.
-- Inserted with triggers off (replica) because historical ledger rows and
-- workflow states cannot be produced through the live workflows in a test.
-- ---------------------------------------------------------------------------
set local session_replication_role = replica;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email, '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
from (values
  ('e1000000-0000-4000-8000-0000000000a1'::uuid, 'fin-super@test.invalid'),
  ('e1000000-0000-4000-8000-0000000000a2'::uuid, 'fin-support@test.invalid'),
  ('e1000000-0000-4000-8000-0000000000a3'::uuid, 'fin-auditor@test.invalid'),
  ('e1000000-0000-4000-8000-0000000000c1'::uuid, 'fin-owner@test.invalid'),
  ('e1000000-0000-4000-8000-0000000000c2'::uuid, 'fin-manager@test.invalid'),
  ('e1000000-0000-4000-8000-0000000000c3'::uuid, 'fin-demo-client@test.invalid'),
  ('e1000000-0000-4000-8000-0000000000f1'::uuid, 'fin-freelancer@test.invalid'),
  ('e1000000-0000-4000-8000-0000000000f2'::uuid, 'fin-demo-freelancer@test.invalid')
) as people(id, email);

insert into public.profiles (id, email, role, full_name, display_name, account_status, email_verified_at, onboarding_completed, profile_review_status, is_demo, demo_key, demo_environment)
values
  ('e1000000-0000-4000-8000-0000000000a1', 'fin-super@test.invalid', 'admin', 'Finance Super', 'Finance Super', 'active', now(), true, 'approved', false, null, null),
  ('e1000000-0000-4000-8000-0000000000a2', 'fin-support@test.invalid', 'admin', 'Support Only', 'Support Only', 'active', now(), true, 'approved', false, null, null),
  ('e1000000-0000-4000-8000-0000000000a3', 'fin-auditor@test.invalid', 'admin', 'Finance Auditor', 'Finance Auditor', 'active', now(), true, 'approved', false, null, null),
  ('e1000000-0000-4000-8000-0000000000c1', 'fin-owner@test.invalid', 'client', 'Olive Owner', 'Olive Owner', 'active', now(), true, 'approved', false, null, null),
  ('e1000000-0000-4000-8000-0000000000c2', 'fin-manager@test.invalid', 'client', 'Manny Manager', 'Manny Manager', 'active', now(), true, 'approved', false, null, null),
  ('e1000000-0000-4000-8000-0000000000c3', 'fin-demo-client@test.invalid', 'client', 'Demo Finance Client', 'Demo Finance Client', 'active', now(), true, 'approved', true, 'goworkora-demo:fin-test:client', 'test'),
  ('e1000000-0000-4000-8000-0000000000f1', 'fin-freelancer@test.invalid', 'freelancer', 'Fiona Freelancer', 'Fiona Freelancer', 'active', now(), true, 'approved', false, null, null),
  ('e1000000-0000-4000-8000-0000000000f2', 'fin-demo-freelancer@test.invalid', 'freelancer', 'Demo Finance Freelancer', 'Demo Finance Freelancer', 'active', now(), true, 'approved', true, 'goworkora-demo:fin-test:freelancer', 'test');

insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source) values
  ('e1000000-0000-4000-8000-0000000000a1', 'super_admin', 'active', 'trusted_tool'),
  ('e1000000-0000-4000-8000-0000000000a2', 'support_admin', 'active', 'trusted_tool'),
  ('e1000000-0000-4000-8000-0000000000a3', 'auditor', 'active', 'trusted_tool');

insert into public.companies (id, owner_user_id, name, slug) values
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-0000000000c1', 'Finance Test Co', 'finance-test-co-xts');
insert into public.company_members (company_id, user_id, role, status) values
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-0000000000c1', 'owner', 'active'),
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-0000000000c2', 'hiring_manager', 'active');

insert into public.jobs (id, client_user_id, company_id, title, slug, description, category, experience_level, engagement_type, budget_min_minor, budget_max_minor, hourly_min_minor, hourly_max_minor, weekly_hours, currency, status, created_at)
values
  ('e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-0000000000c1', 'e2000000-0000-4000-8000-000000000001', 'Owner job', 'fin-xts-owner-job', 'Test job', 'Development & IT', 'intermediate', 'fixed', 1000, 200000, null, null, null, 'XTS', 'filled', '2030-03-01'),
  ('e3000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-0000000000c2', 'e2000000-0000-4000-8000-000000000001', 'Manager job', 'fin-xts-manager-job', 'Test job', 'Development & IT', 'intermediate', 'fixed', 1000, 200000, null, null, null, 'XTS', 'filled', '2030-03-02'),
  ('e3000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-0000000000c3', null, 'Demo job', 'fin-xts-demo-job', 'Test job', 'Development & IT', 'intermediate', 'fixed', 1000, 200000, null, null, null, 'XTS', 'filled', '2030-03-03'),
  ('e3000000-0000-4000-8000-000000000004', 'e1000000-0000-4000-8000-0000000000c1', null, 'Projection job', 'fin-xts-projection-job', 'Test job', 'Development & IT', 'intermediate', 'fixed', 1000, 200000, null, null, null, 'XTS', 'filled', '2030-05-01'),
  ('e3000000-0000-4000-8000-000000000005', 'e1000000-0000-4000-8000-0000000000c1', null, 'Hourly job', 'fin-xts-hourly-job', 'Test job', 'Development & IT', 'intermediate', 'hourly', null, null, 5000, 10000, 20, 'XTS', 'filled', '2030-05-01');

insert into public.contracts (id, job_id, client_user_id, freelancer_user_id, company_id, title, contract_type, currency, total_value_minor, hourly_rate_minor, status, funding_status, created_at) values
  ('e4000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-0000000000c1', 'e1000000-0000-4000-8000-0000000000f1', 'e2000000-0000-4000-8000-000000000001', 'Owner contract', 'fixed', 'XTS', 100000, null, 'completed', 'test_funded', '2030-03-01'),
  ('e4000000-0000-4000-8000-000000000002', 'e3000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-0000000000c2', 'e1000000-0000-4000-8000-0000000000f1', 'e2000000-0000-4000-8000-000000000001', 'Manager contract', 'fixed', 'XTS', 70000, null, 'completed', 'test_funded', '2030-03-02'),
  ('e4000000-0000-4000-8000-000000000003', 'e3000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-0000000000c3', 'e1000000-0000-4000-8000-0000000000f2', null, 'Demo contract', 'fixed', 'XTS', 70000, null, 'completed', 'test_funded', '2030-03-03'),
  ('e4000000-0000-4000-8000-000000000004', 'e3000000-0000-4000-8000-000000000004', 'e1000000-0000-4000-8000-0000000000c1', 'e1000000-0000-4000-8000-0000000000f1', null, 'Projection contract', 'fixed', 'XTS', 152400, null, 'active', 'test_funded', '2030-05-01'),
  ('e4000000-0000-4000-8000-000000000005', 'e3000000-0000-4000-8000-000000000005', 'e1000000-0000-4000-8000-0000000000c1', 'e1000000-0000-4000-8000-0000000000f1', null, 'Hourly contract', 'hourly', 'XTS', null, 10000, 'active', 'not_applicable', '2030-05-01');

insert into public.milestones (id, contract_id, title, amount_minor, currency, due_at, sequence, status, funding_source) values
  ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001', 'M', 100000, 'XTS', null, 1, 'released', 'test'),
  ('e5000000-0000-4000-8000-000000000002', 'e4000000-0000-4000-8000-000000000002', 'M', 50000, 'XTS', null, 1, 'released', 'test'),
  ('e5000000-0000-4000-8000-000000000003', 'e4000000-0000-4000-8000-000000000002', 'M', 20000, 'XTS', null, 2, 'refunded', 'test'),
  ('e5000000-0000-4000-8000-000000000004', 'e4000000-0000-4000-8000-000000000003', 'M', 70000, 'XTS', null, 1, 'released', 'test'),
  -- Projection fixture (as of 2030-06-01):
  ('e5000000-0000-4000-8000-000000000011', 'e4000000-0000-4000-8000-000000000004', 'Funded, due in 19 days', 100000, 'XTS', '2030-06-20', 1, 'funded', 'test'),
  ('e5000000-0000-4000-8000-000000000012', 'e4000000-0000-4000-8000-000000000004', 'Unfunded, due in 44 days', 50000, 'XTS', '2030-07-15', 2, 'awaiting_funding', 'unfunded'),
  ('e5000000-0000-4000-8000-000000000013', 'e4000000-0000-4000-8000-000000000004', 'Draft, undated', 2000, 'XTS', null, 3, 'draft', 'unfunded'),
  ('e5000000-0000-4000-8000-000000000014', 'e4000000-0000-4000-8000-000000000004', 'Unfunded, due in December', 400, 'XTS', '2030-12-01', 4, 'awaiting_funding', 'unfunded');

insert into public.payment_transactions (id, contract_id, milestone_id, payer_user_id, payee_user_id, transaction_type, provider, idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, currency, status, processed_at, created_at, updated_at) values
  ('e6000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-0000000000c1', 'e1000000-0000-4000-8000-0000000000f1', 'funding', 'manual', 'fin-xts-1', 100000, 0, 100000, 'XTS', 'succeeded', '2030-03-02', '2030-03-02', '2030-03-02'),
  ('e6000000-0000-4000-8000-000000000002', 'e4000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-0000000000c1', 'e1000000-0000-4000-8000-0000000000f1', 'release', 'manual', 'fin-xts-2', 100000, 10000, 90000, 'XTS', 'succeeded', '2030-03-10', '2030-03-10', '2030-03-10'),
  ('e6000000-0000-4000-8000-000000000003', 'e4000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-0000000000c2', 'e1000000-0000-4000-8000-0000000000f1', 'funding', 'manual', 'fin-xts-3', 50000, 0, 50000, 'XTS', 'succeeded', '2030-03-03', '2030-03-03', '2030-03-03'),
  ('e6000000-0000-4000-8000-000000000004', 'e4000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-0000000000c2', 'e1000000-0000-4000-8000-0000000000f1', 'release', 'manual', 'fin-xts-4', 50000, 5000, 45000, 'XTS', 'succeeded', '2030-03-12', '2030-03-12', '2030-03-12'),
  ('e6000000-0000-4000-8000-000000000005', 'e4000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-0000000000c2', 'e1000000-0000-4000-8000-0000000000f1', 'funding', 'manual', 'fin-xts-5', 20000, 0, 20000, 'XTS', 'succeeded', '2030-03-04', '2030-03-04', '2030-03-04'),
  ('e6000000-0000-4000-8000-000000000006', 'e4000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-0000000000f1', 'e1000000-0000-4000-8000-0000000000c2', 'refund', 'manual', 'fin-xts-6', 20000, 0, 20000, 'XTS', 'succeeded', '2030-03-15', '2030-03-15', '2030-03-15'),
  ('e6000000-0000-4000-8000-000000000007', 'e4000000-0000-4000-8000-000000000003', 'e5000000-0000-4000-8000-000000000004', 'e1000000-0000-4000-8000-0000000000c3', 'e1000000-0000-4000-8000-0000000000f2', 'funding', 'manual', 'fin-xts-7', 70000, 0, 70000, 'XTS', 'succeeded', '2030-03-05', '2030-03-05', '2030-03-05'),
  ('e6000000-0000-4000-8000-000000000008', 'e4000000-0000-4000-8000-000000000003', 'e5000000-0000-4000-8000-000000000004', 'e1000000-0000-4000-8000-0000000000c3', 'e1000000-0000-4000-8000-0000000000f2', 'release', 'manual', 'fin-xts-8', 70000, 7000, 63000, 'XTS', 'succeeded', '2030-03-20', '2030-03-20', '2030-03-20');

-- The platform fee ledger mirrors each release, exactly as complete_milestone_release writes it.
insert into public.ledger_entries (transaction_id, contract_id, milestone_id, account_user_id, account_type, direction, entry_type, amount_minor, currency, description, created_at)
select tx.id, tx.contract_id, tx.milestone_id, null, 'platform', 'credit', 'fee', tx.platform_fee_minor, tx.currency, 'fee', tx.processed_at
from public.payment_transactions tx
where tx.id::text like 'e6000000-%' and tx.transaction_type = 'release';

insert into public.gospark_packs (id, code, name, credits, amount_minor, currency, is_active)
values ('e7000000-0000-4000-8000-000000000001', 'xts-test-pack', 'XTS test pack', 10, 500, 'XTS', false);
insert into public.gospark_purchases (id, user_id, pack_id, credits, amount_minor, currency, status, idempotency_key, created_at, updated_at, completed_at) values
  ('e7100000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-0000000000f1', 'e7000000-0000-4000-8000-000000000001', 10, 500, 'XTS', 'succeeded', 'fin-xts-purchase-0001', '2030-03-21', '2030-03-21', '2030-03-21'),
  ('e7100000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-0000000000f1', 'e7000000-0000-4000-8000-000000000001', 10, 900, 'XTS', 'succeeded', 'fin-xts-purchase-0002', '2030-05-01', '2030-05-01', '2030-05-01'),
  ('e7100000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-0000000000f2', 'e7000000-0000-4000-8000-000000000001', 10, 900, 'XTS', 'succeeded', 'fin-xts-purchase-0003', '2030-05-02', '2030-05-02', '2030-05-02');

-- Hourly fixture: 4 × 10 hours in the 4 weeks before 2030-06-01 = 10 h/week.
insert into public.work_diary_entries (contract_id, freelancer_user_id, work_date, minutes, memo, billable, status)
select 'e4000000-0000-4000-8000-000000000005', 'e1000000-0000-4000-8000-0000000000f1', day, 600, 'Test work', true, 'recorded'
from (values (date '2030-05-08'), (date '2030-05-15'), (date '2030-05-22'), (date '2030-05-29')) as days(day);

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- Permission enforcement
-- ---------------------------------------------------------------------------
select pg_temp.set_claims('e1000000-0000-4000-8000-0000000000a2', 'aal2', 'totp');
set local role authenticated;
select throws_ok(
  $$select public.admin_finance_summary('2030-03-01', '2030-03-31', 'XTS', false, 'day')$$,
  '42501', 'Administrator permission is required',
  'an administrator without finance.read cannot read financial reports'
);
select throws_ok(
  $$select public.admin_finance_accounts('all', '', 'income', 'desc', 25, 0, '2030-03-01', '2030-03-31', 'XTS', false)$$,
  '42501', 'Administrator permission is required',
  'an administrator without finance.read cannot list account financials'
);
reset role;

select pg_temp.set_claims('e1000000-0000-4000-8000-0000000000a3', 'aal2', 'totp');
set local role authenticated;
select lives_ok(
  $$select public.admin_finance_summary('2030-03-01', '2030-03-31', 'XTS', false, 'day')$$,
  'an auditor with finance.read can read the income report'
);
select throws_ok(
  $$select public.admin_finance_save_expense(null, '2030-01-15', 'hosting', 'Vendor', '', 1000, 'XTS', false, null, null, 'Auditor attempting a change')$$,
  '42501', 'Administrator permission is required',
  'finance.read alone cannot create expenses (finance.adjust is required)'
);
select throws_ok(
  $$select public.admin_finance_export('income', '{"from":"2030-03-01","to":"2030-03-31"}')$$,
  '42501', 'Administrator permission is required',
  'exports require finance.export'
);
select throws_ok(
  $$select * from public.finance_money_events('2030-01-01', '2031-01-01', true)$$,
  '42501', null,
  'internal aggregation helpers are not callable from the browser'
);
select throws_ok(
  $$insert into public.finance_expenses (expense_date, category, vendor, amount_minor, currency) values ('2030-01-01', 'other', 'Direct', 100, 'XTS')$$,
  '42501', null,
  'browser roles cannot write finance_expenses directly'
);
reset role;

select pg_temp.set_claims('e1000000-0000-4000-8000-0000000000a1', 'aal2', 'totp', interval '20 minutes');
set local role authenticated;
select throws_like(
  $$select public.admin_finance_save_expense(null, '2030-01-15', 'hosting', 'Vendor', '', 1000, 'XTS', false, null, null, 'Stale step-up attempt')$$,
  'Recent administrator MFA verification is required%',
  'expense changes require a recent authenticator step-up'
);
reset role;

-- ---------------------------------------------------------------------------
-- Income totals match the ledger; demo exclusion
-- ---------------------------------------------------------------------------
select pg_temp.set_claims('e1000000-0000-4000-8000-0000000000a1', 'aal2', 'totp');
set local role authenticated;

create temp table summary_excl on commit drop as
  select public.admin_finance_summary('2030-03-01', '2030-03-31', 'XTS', false, 'week') as payload;
create temp table summary_incl on commit drop as
  select public.admin_finance_summary('2030-03-01', '2030-03-31', 'XTS', true, 'month') as payload;
reset role;

select is(
  (select (payload -> 'totals' -> 0 ->> 'payment_fees_freelancer_minor')::bigint from summary_excl),
  (select sum(entry.amount_minor)::bigint from public.ledger_entries entry
   join public.contracts contract on contract.id = entry.contract_id
   join public.profiles client on client.id = contract.client_user_id
   where entry.account_type = 'platform' and entry.entry_type = 'fee' and entry.currency = 'XTS'
     and entry.created_at >= '2030-03-01' and entry.created_at < '2030-04-01' and not client.is_demo),
  'release fee income equals the platform fee ledger credits (demo excluded)'
);
select is((select (payload -> 'totals' -> 0 ->> 'payment_fees_freelancer_minor')::bigint from summary_excl), 15000::bigint, 'non-demo release fees are 10,000 + 5,000');
select is((select (payload -> 'totals' -> 0 ->> 'gospark_sales_minor')::bigint from summary_excl), 500::bigint, 'GoSpark sales count as income');
select is((select (payload -> 'totals' -> 0 ->> 'net_income_minor')::bigint from summary_excl), 15500::bigint, 'net platform income excludes demo accounts by default');
select is((select (payload -> 'totals' -> 0 ->> 'gmv_minor')::bigint from summary_excl), 170000::bigint, 'GMV is escrow funded, not income');
select is((select (payload -> 'totals' -> 0 ->> 'refunds_minor')::bigint from summary_excl), 20000::bigint, 'escrow refunds are reported separately');
select is((select (payload -> 'totals' -> 0 ->> 'net_income_minor')::bigint from summary_incl), 22500::bigint, 'including demo accounts adds the demo release fee');
select is(
  (select sum((row ->> 'net_income_minor')::bigint)::bigint from summary_excl, jsonb_array_elements(payload -> 'series') row),
  15500::bigint,
  'the weekly trend adds up to the period total'
);
select is((select jsonb_array_length(payload -> 'previous_totals') from summary_excl), 0, 'the previous period has no XTS activity');

-- ---------------------------------------------------------------------------
-- Manual expenses: recurring expansion, edit, soft delete, audit
-- ---------------------------------------------------------------------------
select pg_temp.set_claims('e1000000-0000-4000-8000-0000000000a1', 'aal2', 'totp');
set local role authenticated;
create temp table saved_expenses (label text, id uuid) on commit drop;
insert into saved_expenses select 'month-end', (public.admin_finance_save_expense(null, '2030-01-31', 'hosting', 'Month-end host', '', 1000, 'XTS', true, '2030-04-30', null, 'Recurring hosting for the test')).id;
insert into saved_expenses select 'tenth', (public.admin_finance_save_expense(null, '2030-01-10', 'software', 'Tenth tool', '', 700, 'XTS', true, null, null, 'Recurring software for the test')).id;
insert into saved_expenses select 'one-off', (public.admin_finance_save_expense(null, '2030-03-18', 'legal', 'One-off counsel', '', 5000, 'XTS', false, null, 'INV-1', 'Legal review for the test')).id;
create temp table expenses_march on commit drop as
  select public.admin_finance_expenses('2030-03-01', '2030-03-31', 'XTS', false) as payload;
reset role;

select is(
  (select string_agg(occurrence.occurred_on::text, ',' order by occurrence.occurred_on)
   from public.finance_expense_occurrences('2030-01-01', '2030-12-31') occurrence
   where occurrence.expense_id = (select id from saved_expenses where label = 'month-end')),
  '2030-01-31,2030-02-28,2030-03-31,2030-04-30',
  'a recurring expense repeats monthly on its day (clamped to month end) until its end date'
);
select is(
  (select count(*)::integer from public.finance_expense_occurrences('2030-06-01', '2030-08-31') occurrence
   where occurrence.expense_id = (select id from saved_expenses where label = 'tenth')),
  3,
  'an open-ended recurring expense appears once in every month of the range'
);
select is(
  (select (payload -> 'expenses' -> 0 ->> 'manual_minor')::bigint from expenses_march),
  6700::bigint,
  'March manual expenses = 1,000 + 700 recurring + 5,000 one-off'
);
select is(
  (select (payload -> 'expenses' -> 0 -> 'manual' -> 'legal' ->> 'amount_minor')::bigint from expenses_march),
  5000::bigint,
  'manual expenses are grouped by category'
);

select pg_temp.set_claims('e1000000-0000-4000-8000-0000000000a1', 'aal2', 'totp');
set local role authenticated;
select lives_ok(
  $$select public.admin_finance_save_expense((select id from saved_expenses where label = 'one-off'), '2030-03-18', 'legal', 'One-off counsel', 'Revised', 6000, 'XTS', false, null, null, 'Corrected invoice amount')$$,
  'a finance administrator can edit an expense'
);
select lives_ok(
  $$select public.admin_finance_delete_expense((select id from saved_expenses where label = 'one-off'), 'Duplicate of another record')$$,
  'a finance administrator can delete an expense'
);
create temp table expenses_after on commit drop as
  select public.admin_finance_expenses('2030-03-01', '2030-03-31', 'XTS', false) as payload;
reset role;
select is((select (payload -> 'expenses' -> 0 ->> 'manual_minor')::bigint from expenses_after), 1700::bigint, 'deleted expenses leave every report');
select ok((select deleted_at is not null from public.finance_expenses where id = (select id from saved_expenses where label = 'one-off')), 'deletes are soft: the row is kept');
select is(
  (select string_agg(action_type, ',' order by created_at, action_type) from public.admin_actions
   where target_record_id = (select id from saved_expenses where label = 'one-off')),
  'finance.expense_created,finance.expense_deleted,finance.expense_updated',
  'every expense change is written to the administrator audit trail'
);

-- ---------------------------------------------------------------------------
-- Projections on a known fixture (as of 2030-06-01)
-- ---------------------------------------------------------------------------
select pg_temp.set_claims('e1000000-0000-4000-8000-0000000000a1', 'aal2', 'totp');
set local role authenticated;
create temp table projection_90 on commit drop as
  select public.admin_finance_projection(90, 'XTS', false, '2030-06-01 00:00:00+00') as payload;
create temp table projection_30 on commit drop as
  select public.admin_finance_projection(30, 'XTS', false, '2030-06-01 00:00:00+00') as payload;
reset role;

select is(
  (select line ->> 'low_minor' || '|' || (line ->> 'expected_minor') || '|' || (line ->> 'high_minor')
   from projection_90, jsonb_array_elements(payload -> 'lines') line where line ->> 'key' = 'milestones'),
  '10000|15000|15300',
  '90-day milestone projection: low = escrowed, expected = due in window, high = every open milestone with the minimum fee'
);
select is(
  (select (line ->> 'expected_minor')::bigint from projection_30, jsonb_array_elements(payload -> 'lines') line where line ->> 'key' = 'milestones'),
  10000::bigint,
  '30-day milestone projection only includes the milestone due in 30 days'
);
select is(
  (select line ->> 'low_minor' || '|' || (line ->> 'expected_minor') || '|' || (line ->> 'high_minor')
   from projection_90, jsonb_array_elements(payload -> 'lines') line where line ->> 'key' = 'hourly'),
  '64285|128571|257142',
  'hourly projection: 10 h/week average (20 h limit) × 100.00/h × 90/7 weeks × 10% fee'
);
select is(
  (select (line ->> 'expected_minor')::bigint from projection_90, jsonb_array_elements(payload -> 'lines') line where line ->> 'key' = 'gosparks'),
  1400::bigint,
  'GoSpark run-rate: trailing 90-day non-demo sales (500 + 900, demo 900 excluded) per active freelancer × active freelancers × 90 days'
);
select is(
  (select (payload -> 'recurring_expenses' -> 0 ->> 'amount_minor')::bigint from projection_90),
  2100::bigint,
  'projected recurring expenses: the open-ended 700 expense falls due three times'
);

-- ---------------------------------------------------------------------------
-- Per-account and per-member breakdowns; demo exclusion
-- ---------------------------------------------------------------------------
select pg_temp.set_claims('e1000000-0000-4000-8000-0000000000a1', 'aal2', 'totp');
set local role authenticated;
create temp table company_list on commit drop as
  select public.admin_finance_accounts('company', 'Finance Test Co', 'income', 'desc', 25, 0, '2030-03-01', '2030-03-31', 'XTS', false) as payload;
create temp table freelancer_list on commit drop as
  select public.admin_finance_accounts('freelancer', 'Fiona Freelancer', 'income', 'desc', 25, 0, '2030-03-01', '2030-03-31', 'XTS', false) as payload;
create temp table demo_hidden on commit drop as
  select public.admin_finance_accounts('client', 'Demo Finance Client', 'income', 'desc', 25, 0, '2030-03-01', '2030-03-31', 'XTS', false) as payload;
create temp table demo_shown on commit drop as
  select public.admin_finance_accounts('client', 'Demo Finance Client', 'income', 'desc', 25, 0, '2030-03-01', '2030-03-31', 'XTS', true) as payload;
create temp table company_detail on commit drop as
  select public.admin_finance_account_detail('company', 'e2000000-0000-4000-8000-000000000001', '2030-03-01', '2030-03-31', 'XTS') as payload;
reset role;

select is(
  (select row ->> 'gmv_minor' || '|' || (row ->> 'income_minor') || '|' || (row ->> 'refunds_minor')
   from company_list, jsonb_array_elements(payload -> 'rows') row),
  '170000|15000|20000',
  'company account totals cover every member''s contracts'
);
select is(
  (select row ->> 'gmv_minor' || '|' || (row ->> 'income_minor') from freelancer_list, jsonb_array_elements(payload -> 'rows') row),
  '150000|15500',
  'freelancer account: gross released to them and fees plus GoSparks they bought'
);
select is(
  (select string_agg(member ->> 'email' || ':' || (member ->> 'spend_minor') || ':' || (member ->> 'fees_minor') || ':' || (member ->> 'jobs_posted'), ',' order by member ->> 'email')
   from company_detail, jsonb_array_elements(payload -> 'members') member),
  'fin-manager@test.invalid:70000:5000:1,fin-owner@test.invalid:100000:10000:1',
  'company detail breaks spend, fees and jobs down per member'
);
select is(
  (select sum((month ->> 'fees_minor')::bigint)::bigint from company_detail, jsonb_array_elements(payload -> 'members') member, jsonb_array_elements(member -> 'months') month),
  (select (payload -> 'totals' ->> 'income_minor')::bigint from company_detail),
  'per-member monthly history adds up to the account total'
);
select is((select (payload ->> 'total')::integer from demo_hidden), 0, 'demo accounts are excluded from the account list by default');
select is((select (payload ->> 'total')::integer from demo_shown), 1, 'demo accounts appear when explicitly included');

select * from finish();
rollback;
