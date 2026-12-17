begin;

-- AUTH / DATA REGRESSION (database level). Protected areas: financial records, audit logs, cross-account
-- data access, direct unauthorized database requests, role isolation, suspended accounts.
--
-- These are real database requests made as the `anon` and `authenticated` roles with real row fixtures, the same
-- permission layer a direct call to the Supabase REST API hits. They complement authorization_hardening.sql
-- (jobs, messages, saved jobs, forged admin role), admin_mfa_security.sql (two-step) and the other files in this
-- folder. Everything runs in one transaction that is rolled back.
--
-- Registered in tests/auth-protection-manifest.json and supabase/tests/baseline.json.

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(41);

create or replace function pg_temp.act_as(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal1')::text, true);
end;
$$;

-- Deterministic local-only identities.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, last_sign_in_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
values
  ('00000000-0000-0000-0000-000000000000', 'a1000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'reg-client-a@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(), '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Client A"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'a1000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'reg-client-b@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(), '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Client B"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'a2000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'reg-freelancer-f@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(), '{"provider":"email","providers":["email"]}', '{"role":"freelancer","full_name":"Freelancer F","headline":"Developer"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'a3000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'reg-suspended@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(), '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Suspended Client"}', now(), now(), '', '', '', '');

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set account_status = 'suspended' where id = 'a3000000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);

-- A real contract between client A and freelancer F, with a funded milestone and its payment record.
insert into public.jobs (id, client_user_id, title, slug, description, category, experience_level, engagement_type, budget_min_minor, currency, status, visibility)
values ('a4000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Regression job', 'regression-protection-job',
        'Fixture for the protection tests.', 'Development & IT', 'entry', 'fixed', 10000, 'USD', 'filled', 'public');
insert into public.contracts (id, job_id, client_user_id, freelancer_user_id, title, contract_type, total_value_minor, currency, status)
values ('a5000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001',
        'a2000000-0000-4000-8000-000000000001', 'Regression contract', 'fixed', 10000, 'USD', 'active');
insert into public.milestones (id, contract_id, title, amount_minor, sequence, status)
values ('a6000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001', 'First milestone', 10000, 1, 'in_progress');
insert into public.payment_transactions (id, contract_id, payer_user_id, payee_user_id, transaction_type, idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, status)
values ('a7000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001',
        'a2000000-0000-4000-8000-000000000001', 'funding', 'regression-protection-funding', 10000, 1000, 9000, 'succeeded');
insert into public.notifications (id, user_id, notification_type, title)
values ('a8000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'system', 'For client A'),
       ('a8000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000002', 'system', 'For client B');

-- ------------------------------------------------------------------------------------------------
-- DIRECT UNAUTHORIZED REQUESTS: a signed-out caller
-- ------------------------------------------------------------------------------------------------
set local role anon;
select throws_ok($$select * from public.payment_transactions$$, '42501', 'permission denied for table payment_transactions', 'signed-out callers cannot read payment records');
select throws_ok($$insert into public.payment_transactions (contract_id, payer_user_id, payee_user_id, transaction_type, idempotency_key, amount_minor, net_amount_minor)
                   values ('a5000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','funding','anon-forged',1,1)$$,
  '42501', 'permission denied for table payment_transactions', 'signed-out callers cannot create payment records');
select throws_ok($$update public.payment_transactions set status = 'failed'$$, '42501', 'permission denied for table payment_transactions', 'signed-out callers cannot edit payment records');
select throws_ok($$delete from public.payment_transactions$$, '42501', 'permission denied for table payment_transactions', 'signed-out callers cannot delete payment records');
select throws_ok($$select * from public.ledger_entries$$, '42501', 'permission denied for table ledger_entries', 'signed-out callers cannot read the ledger');
select throws_ok($$select * from public.admin_actions$$, '42501', 'permission denied for table admin_actions', 'signed-out callers cannot read the admin audit log');
select throws_ok($$select * from public.audit_logs$$, '42501', 'permission denied for table audit_logs', 'signed-out callers cannot read the audit log');
select throws_ok($$select * from public.contracts$$, '42501', 'permission denied for table contracts', 'signed-out callers cannot read contracts');
select throws_ok($$select * from public.profiles$$, '42501', 'permission denied for table profiles', 'signed-out callers cannot read private profiles');
select throws_ok($$insert into public.audit_logs default values$$, '42501', 'permission denied for table audit_logs', 'signed-out callers cannot write the audit log');
select throws_ok($$insert into public.admin_actions default values$$, '42501', 'permission denied for table admin_actions', 'signed-out callers cannot write the admin audit log');
select throws_ok($$insert into public.ledger_entries default values$$, '42501', 'permission denied for table ledger_entries', 'signed-out callers cannot write the ledger');

-- ------------------------------------------------------------------------------------------------
-- DIRECT UNAUTHORIZED REQUESTS: a signed-in client tries to write money and audit records
-- ------------------------------------------------------------------------------------------------
reset role;
select pg_temp.act_as('a1000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$insert into public.payment_transactions (contract_id, payer_user_id, payee_user_id, transaction_type, idempotency_key, amount_minor, net_amount_minor)
                   values ('a5000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','release','forged-release',1,1)$$,
  '42501', 'permission denied for table payment_transactions', 'a signed-in user cannot write a payment record, even as the payer');
select throws_ok($$update public.payment_transactions set status = 'failed' where id = 'a7000000-0000-4000-8000-000000000001'$$,
  '42501', 'permission denied for table payment_transactions', 'a signed-in user cannot edit a payment record');
select throws_ok($$delete from public.payment_transactions where id = 'a7000000-0000-4000-8000-000000000001'$$,
  '42501', 'permission denied for table payment_transactions', 'a signed-in user cannot delete a payment record');
select throws_ok($$insert into public.ledger_entries (contract_id) values ('a5000000-0000-4000-8000-000000000001')$$,
  '42501', 'permission denied for table ledger_entries', 'a signed-in user cannot write ledger entries');
select throws_ok($$update public.admin_actions set id = id$$, '42501', 'permission denied for table admin_actions', 'a signed-in user cannot alter the admin audit log');
select throws_ok($$delete from public.audit_logs$$, '42501', 'permission denied for table audit_logs', 'a signed-in user cannot erase the audit log');
select throws_ok($$update public.gospark_ledger set id = id$$, '42501', 'permission denied for table gospark_ledger', 'a signed-in user cannot edit their Sparks ledger');
select throws_ok($$update public.feature_flags set enabled = not enabled$$, '42501', 'permission denied for table feature_flags', 'a signed-in user cannot flip a feature flag');
select throws_ok($$update public.platform_settings set value = '{}'::jsonb$$, '42501', 'permission denied for table platform_settings', 'a signed-in user cannot change a platform setting such as the fee');

-- ------------------------------------------------------------------------------------------------
-- CROSS-ACCOUNT DATA ACCESS: real rows, parties vs an unrelated client
-- ------------------------------------------------------------------------------------------------
select is((select count(*)::int from public.payment_transactions where id = 'a7000000-0000-4000-8000-000000000001'), 1, 'the payer sees their own payment record');
select is((select count(*)::int from public.contracts where id = 'a5000000-0000-4000-8000-000000000001'), 1, 'the client sees their own contract');

reset role;
select pg_temp.act_as('a2000000-0000-4000-8000-000000000001');
set local role authenticated;
select is((select count(*)::int from public.payment_transactions where id = 'a7000000-0000-4000-8000-000000000001'), 1, 'the payee sees the payment record');
select is((select count(*)::int from public.milestones where id = 'a6000000-0000-4000-8000-000000000001'), 1, 'the freelancer sees their contract milestone');

reset role;
select pg_temp.act_as('a1000000-0000-4000-8000-000000000002');
set local role authenticated;
select is((select count(*)::int from public.payment_transactions), 0, 'an unrelated client sees no payment records');
select is((select count(*)::int from public.contracts where id = 'a5000000-0000-4000-8000-000000000001'), 0, 'an unrelated client cannot read someone else''s contract');
select is((select count(*)::int from public.milestones where id = 'a6000000-0000-4000-8000-000000000001'), 0, 'an unrelated client cannot read someone else''s milestones');
select is((select count(*)::int from public.profiles where id = 'a1000000-0000-4000-8000-000000000001'), 0, 'an unrelated client cannot read another member''s private profile row');
select is((select count(*)::int from public.notifications where user_id = 'a1000000-0000-4000-8000-000000000001'), 0, 'an unrelated client cannot read another member''s notifications');
do $$ begin update public.notifications set read_at = now() where user_id = 'a1000000-0000-4000-8000-000000000001'; exception when others then null; end $$;
do $$ begin update public.profiles set full_name = 'Hijacked' where id = 'a1000000-0000-4000-8000-000000000001'; exception when others then null; end $$;

-- ------------------------------------------------------------------------------------------------
-- ROLE ISOLATION and OWN-FIELD PROTECTION: attempts, then the state is checked as the owner of the data
-- ------------------------------------------------------------------------------------------------
reset role;
select pg_temp.act_as('a1000000-0000-4000-8000-000000000001');
set local role authenticated;
do $$ begin update public.profiles set profile_review_status = 'approved' where id = 'a1000000-0000-4000-8000-000000000001'; exception when others then null; end $$;
do $$ begin insert into public.proposals (job_id, freelancer_user_id) values ('a4000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001'); exception when others then null; end $$;

reset role;
select pg_temp.act_as('a2000000-0000-4000-8000-000000000001');
set local role authenticated;
do $$ begin insert into public.jobs (client_user_id, title, slug, description, category, experience_level, engagement_type, budget_min_minor, currency)
            values ('a2000000-0000-4000-8000-000000000001', 'Freelancer job', 'regression-freelancer-job', 'x', 'Development & IT', 'entry', 'fixed', 1000, 'USD'); exception when others then null; end $$;
do $$ begin update public.milestones set status = 'approved' where id = 'a6000000-0000-4000-8000-000000000001'; exception when others then null; end $$;

reset role;
select pg_temp.act_as('a3000000-0000-4000-8000-000000000001');
set local role authenticated;
do $$ begin update public.profiles set account_status = 'active' where id = 'a3000000-0000-4000-8000-000000000001'; exception when others then null; end $$;
do $$ begin insert into public.jobs (client_user_id, title, slug, description, category, experience_level, engagement_type, budget_min_minor, currency)
            values ('a3000000-0000-4000-8000-000000000001', 'Suspended job', 'regression-suspended-job', 'x', 'Development & IT', 'entry', 'fixed', 1000, 'USD'); exception when others then null; end $$;

-- State after the attempts (read as superuser, so RLS does not hide anything)
reset role;
select is((select read_at is null from public.notifications where id = 'a8000000-0000-4000-8000-000000000001'), true, 'another client could not mark someone else''s notification as read');
select is((select full_name from public.profiles where id = 'a1000000-0000-4000-8000-000000000001'), 'Client A', 'another client could not edit someone else''s profile');
select isnt((select profile_review_status from public.profiles where id = 'a1000000-0000-4000-8000-000000000001'), 'approved', 'a member cannot approve their own profile review');
select is((select count(*)::int from public.proposals where freelancer_user_id = 'a1000000-0000-4000-8000-000000000001'), 0, 'a client cannot submit a proposal (role isolation)');
select is((select count(*)::int from public.jobs where slug = 'regression-freelancer-job'), 0, 'a freelancer cannot post a task (role isolation)');
select is((select status from public.milestones where id = 'a6000000-0000-4000-8000-000000000001'), 'in_progress', 'a freelancer cannot approve their own milestone');
select is((select account_status from public.profiles where id = 'a3000000-0000-4000-8000-000000000001'), 'suspended', 'a suspended member cannot reactivate themselves');
select is((select count(*)::int from public.jobs where slug = 'regression-suspended-job'), 0, 'a suspended member cannot post a task');

-- ------------------------------------------------------------------------------------------------
-- FINANCIAL RECORDS AND AUDIT LOGS stay append-only, and cost data stays private
-- ------------------------------------------------------------------------------------------------
select ok(
  (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and t.tgname ilike 'prevent%' and c.relname in ('ledger_entries','admin_actions','audit_logs')) >= 3,
  'ledger and audit tables carry mutation-prevention triggers');

select is((select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity), 0,
  'every table in the public schema has row level security enabled');

-- KNOWN GAP (audit 2026-12-17, tracked in supabase/tests/baseline.json): payers and payees can read the platform's Stripe
-- cost columns. This assertion states the intended behaviour and is expected to fail until the columns are protected.
select is(has_column_privilege('authenticated', 'public.payment_transactions', 'stripe_fee_minor', 'select'), false,
  'members cannot read the platform''s Stripe fee column on payment records');

select * from finish();
rollback;
