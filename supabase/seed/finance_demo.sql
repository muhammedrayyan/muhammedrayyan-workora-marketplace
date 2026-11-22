-- GoWorkora Financials demo seed (LOCAL DEMO DATABASE ONLY).
--
-- Creates ~22 months of realistic marketplace money movement for demo-flagged
-- accounts (profiles.is_demo / companies.is_demo = true) so the administrator
-- Financials tabs show meaningful numbers when "Include demo accounts" is on.
-- It also records a handful of manual operating expenses (vendor names end
-- with "(demo)").
--
-- Run (re-runnable; every run first removes what the previous run created):
--   docker exec -i supabase_db_goworkora-demo psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 -v seed_target=local < supabase/seed/finance_demo.sql
-- Remove only:
--   ... -v seed_target=local -v mode=remove < supabase/seed/finance_demo.sql
--
-- Safety: refuses to run unless -v seed_target=local is passed AND the
-- database is in Stripe test mode with live payments disabled. Never run this
-- against production. Seed data is NOT part of any migration.
--
-- The script runs as the database owner with session_replication_role =
-- replica so append-only ledger guards and workflow transition triggers do not
-- block the direct historical inserts/deletes. Every row it writes uses an id
-- starting with "fdfdfd" (or a goworkora-demo:finance: demo key), and only
-- those rows are deleted.

\if :{?seed_target}
\else
  \echo 'Refusing to run: pass -v seed_target=local to confirm this is the local demo database.'
  \quit
\endif

\set ON_ERROR_STOP 1

begin;

select set_config('goworkora.finance_seed_target', :'seed_target', true);

do $guard$
begin
  if current_setting('goworkora.finance_seed_target', true) is distinct from 'local' then
    raise exception 'seed_target must be local';
  end if;
  if coalesce((select value #>> '{}' from public.platform_settings where key = 'payments.live_mode_enabled'), 'false') <> 'false'
     or coalesce((select value #>> '{}' from public.platform_settings where key = 'payments.test_mode'), 'true') <> 'true' then
    raise exception 'Refusing to seed: this database is not in payment test mode';
  end if;
  if (select count(*) from auth.users) > 5000 then
    raise exception 'Refusing to seed: this does not look like a local demo database';
  end if;
end;
$guard$;

set local session_replication_role = replica;

create or replace function pg_temp.sid(p_key text)
returns uuid
language sql
immutable
as $$ select ('fdfdfd' || substr(md5('finance-seed:' || p_key), 1, 26))::uuid $$;

create or replace function pg_temp.fee(p_amount bigint)
returns bigint
language sql
immutable
as $$ select least(p_amount, greatest(100::bigint, floor(p_amount * 1000 / 10000.0)::bigint)) $$;

-- Deterministic pseudo-random integer in [0, p_mod).
create or replace function pg_temp.pick(p_key text, p_mod integer)
returns integer
language sql
immutable
as $$ select (('x' || substr(md5(p_key), 1, 7))::bit(28)::integer % p_mod) $$;

-- ---------------------------------------------------------------------------
-- Remove the previous run
-- ---------------------------------------------------------------------------
delete from public.ledger_entries where transaction_id::text like 'fdfdfd%';
delete from public.payment_transactions where id::text like 'fdfdfd%';
delete from public.work_diary_entries where id::text like 'fdfdfd%';
delete from public.milestones where id::text like 'fdfdfd%';
delete from public.contracts where id::text like 'fdfdfd%';
delete from public.jobs where id::text like 'fdfdfd%';
delete from public.gospark_ledger where id::text like 'fdfdfd%';
delete from public.gospark_purchases where id::text like 'fdfdfd%';
delete from public.gospark_accounts where user_id::text like 'fdfdfd%';
delete from public.credit_ledger_entries where id::text like 'fdfdfd%';
delete from public.credit_accounts where id::text like 'fdfdfd%';
delete from public.finance_expenses where id::text like 'fdfdfd%';
delete from public.company_members where company_id::text like 'fdfdfd%' or user_id::text like 'fdfdfd%';
delete from public.client_profiles where user_id::text like 'fdfdfd%';
delete from public.companies where id::text like 'fdfdfd%';
delete from public.freelancer_profiles where user_id::text like 'fdfdfd%';
delete from public.profiles where id::text like 'fdfdfd%';
delete from auth.users where id::text like 'fdfdfd%';

\if :{?mode}
  \echo 'Removed the Financials demo seed.'
  commit;
  \quit
\endif

-- ---------------------------------------------------------------------------
-- People and companies
-- ---------------------------------------------------------------------------
create temp table seed_people (key text primary key, role text, full_name text, email text, joined date) on commit drop;
insert into seed_people values
  ('c1', 'client', 'Amara Okafor', 'fin-amara@demo.goworkora.test', '2024-12-10'),
  ('c2', 'client', 'Jonas Weber', 'fin-jonas@demo.goworkora.test', '2025-03-02'),
  ('c3', 'client', 'Mei Lin', 'fin-mei@demo.goworkora.test', '2025-01-20'),
  ('c4', 'client', 'Daniel Reyes', 'fin-daniel@demo.goworkora.test', '2025-06-14'),
  ('c5', 'client', 'Sofia Rossi', 'fin-sofia@demo.goworkora.test', '2025-04-08'),
  ('c6', 'client', 'Priya Shah', 'fin-priya@demo.goworkora.test', '2025-02-11'),
  ('c7', 'client', 'Tom Becker', 'fin-tom@demo.goworkora.test', '2025-05-23'),
  ('f1', 'freelancer', 'Leila Haddad', 'fin-leila@demo.goworkora.test', '2024-12-01'),
  ('f2', 'freelancer', 'Marcus Chen', 'fin-marcus@demo.goworkora.test', '2024-12-15'),
  ('f3', 'freelancer', 'Ana Souza', 'fin-ana@demo.goworkora.test', '2025-02-03'),
  ('f4', 'freelancer', 'Kwame Mensah', 'fin-kwame@demo.goworkora.test', '2025-03-19'),
  ('f5', 'freelancer', 'Ines Garcia', 'fin-ines@demo.goworkora.test', '2025-05-07'),
  ('f6', 'freelancer', 'Ravi Patel', 'fin-ravi@demo.goworkora.test', '2025-07-22'),
  ('f7', 'freelancer', 'Hannah Smith', 'fin-hannah@demo.goworkora.test', '2025-10-01'),
  ('f8', 'freelancer', 'Yuki Tanaka', 'fin-yuki@demo.goworkora.test', '2026-02-12');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', pg_temp.sid('user:' || key), 'authenticated', 'authenticated',
  email, crypt('finance-demo-' || key || '-not-for-login', gen_salt('bf')), joined::timestamptz,
  '{"provider":"email","providers":["email"]}', jsonb_build_object('role', role, 'full_name', full_name),
  joined::timestamptz, joined::timestamptz, '', '', '', ''
from seed_people;

insert into public.profiles (
  id, email, role, full_name, display_name, first_name, last_name, account_status, email_verified_at,
  onboarding_completed, profile_review_status, profile_visibility, created_at, updated_at, last_seen_at,
  is_demo, demo_key, demo_environment
)
select pg_temp.sid('user:' || key), email, role, full_name, full_name, split_part(full_name, ' ', 1), split_part(full_name, ' ', 2),
  'active', joined::timestamptz, true, 'approved', 'private', joined::timestamptz, now(),
  now() - make_interval(days => pg_temp.pick('seen:' || key, 20)),
  true, 'goworkora-demo:finance:user:' || key, 'local'
from seed_people;

insert into public.freelancer_profiles (user_id, professional_title, bio, profile_slug, currency, hourly_rate_minor, created_at)
select pg_temp.sid('user:' || key), 'Demo specialist', 'Financials demo freelancer.', 'finance-demo-' || key, 'USD', 6000 + pg_temp.pick('rate:' || key, 6) * 1000, joined::timestamptz
from seed_people where role = 'freelancer';

create temp table seed_companies (key text primary key, name text, owner text, created date) on commit drop;
insert into seed_companies values
  ('atlas', 'Atlas Robotics', 'c1', '2024-12-12'),
  ('bluefin', 'Bluefin Health', 'c3', '2025-01-22'),
  ('cedar', 'Cedar & Co Legal', 'c5', '2025-04-09');

insert into public.companies (id, owner_user_id, name, slug, industry, company_size, country_code, verification_status, created_at, is_demo, demo_key, demo_environment)
select pg_temp.sid('company:' || key), pg_temp.sid('user:' || owner), name, 'finance-demo-' || key,
  'Technology', '11-50', 'US', 'verified', created::timestamptz, true, 'goworkora-demo:finance:company:' || key, 'local'
from seed_companies;

insert into public.company_members (company_id, user_id, role, status, created_at) values
  (pg_temp.sid('company:atlas'), pg_temp.sid('user:c1'), 'owner', 'active', '2024-12-12'),
  (pg_temp.sid('company:atlas'), pg_temp.sid('user:c2'), 'hiring_manager', 'active', '2025-03-02'),
  (pg_temp.sid('company:bluefin'), pg_temp.sid('user:c3'), 'owner', 'active', '2025-01-22'),
  (pg_temp.sid('company:bluefin'), pg_temp.sid('user:c4'), 'billing', 'active', '2025-06-14'),
  (pg_temp.sid('company:cedar'), pg_temp.sid('user:c5'), 'owner', 'active', '2025-04-09');

insert into public.client_profiles (user_id, company_id, job_title, preferred_currency, billing_country, independent_client)
values
  (pg_temp.sid('user:c1'), pg_temp.sid('company:atlas'), 'COO', 'USD', 'US', false),
  (pg_temp.sid('user:c2'), pg_temp.sid('company:atlas'), 'Engineering Manager', 'USD', 'US', false),
  (pg_temp.sid('user:c3'), pg_temp.sid('company:bluefin'), 'Founder', 'USD', 'US', false),
  (pg_temp.sid('user:c4'), pg_temp.sid('company:bluefin'), 'Finance Lead', 'USD', 'US', false),
  (pg_temp.sid('user:c5'), pg_temp.sid('company:cedar'), 'Managing Partner', 'USD', 'US', false),
  (pg_temp.sid('user:c6'), null, 'Consultant', 'USD', 'GB', true),
  (pg_temp.sid('user:c7'), null, 'Owner', 'AUD', 'AU', true);

-- ---------------------------------------------------------------------------
-- Contracts, milestones and the payment ledger
-- ---------------------------------------------------------------------------
do $seed$
declare
  month_index integer;
  contract_index integer;
  contracts_this_month integer;
  key text;
  client_key text;
  freelancer_key text;
  company uuid;
  currency_code text;
  start_at timestamptz;
  contract_id uuid;
  job_id uuid;
  milestone_count integer;
  milestone_index integer;
  milestone_id uuid;
  amount bigint;
  funded_at timestamptz;
  released_at timestamptz;
  due_at timestamptz;
  is_refund boolean;
  is_reversed boolean;
  contract_status text;
  milestone_status text;
  any_open boolean;
  total bigint;
  tx_id uuid;
  clients text[] := array['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c1', 'c3'];
  freelancers text[] := array['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8'];
  titles text[] := array['Marketing site rebuild', 'Data pipeline hardening', 'Mobile onboarding redesign', 'Brand identity refresh',
    'API integration sprint', 'Analytics dashboard', 'Accessibility audit', 'Content strategy', 'Pricing page experiment', 'Security review'];
  as_of timestamptz := now();
begin
  for month_index in 0..22 loop
    contracts_this_month := 1 + month_index / 4 + pg_temp.pick('count:' || month_index, 2);
    for contract_index in 1..contracts_this_month loop
      key := month_index || '-' || contract_index;
      client_key := clients[1 + pg_temp.pick('client:' || key, array_length(clients, 1))];
      freelancer_key := freelancers[1 + pg_temp.pick('freelancer:' || key, array_length(freelancers, 1))];
      start_at := (date '2025-01-01' + make_interval(months => month_index, days => 1 + pg_temp.pick('day:' || key, 26)))::timestamptz + interval '10 hours';
      if start_at > as_of - interval '2 days' then
        start_at := as_of - interval '2 days';
      end if;
      -- Skip freelancers who had not joined yet.
      if freelancer_key = 'f8' and start_at < '2026-02-12' then freelancer_key := 'f2'; end if;
      if freelancer_key = 'f7' and start_at < '2025-10-01' then freelancer_key := 'f1'; end if;
      company := case client_key
        when 'c1' then pg_temp.sid('company:atlas') when 'c2' then pg_temp.sid('company:atlas')
        when 'c3' then pg_temp.sid('company:bluefin') when 'c4' then pg_temp.sid('company:bluefin')
        when 'c5' then pg_temp.sid('company:cedar') else null end;
      currency_code := case when client_key = 'c7' then 'AUD' else 'USD' end;
      contract_id := pg_temp.sid('contract:' || key);
      job_id := pg_temp.sid('job:' || key);
      milestone_count := 2 + pg_temp.pick('milestones:' || key, 3);
      is_refund := pg_temp.pick('refund:' || key, 11) = 0 and start_at < as_of - interval '60 days';
      is_reversed := key = '9-1';

      insert into public.jobs (
        id, client_user_id, company_id, title, slug, description, category, experience_level, engagement_type,
        budget_min_minor, budget_max_minor, currency, visibility, status, published_at, created_at, updated_at,
        is_demo, demo_key, demo_environment
      ) values (
        job_id, pg_temp.sid('user:' || client_key), company,
        titles[1 + pg_temp.pick('title:' || key, array_length(titles, 1))] || ' (demo)',
        'finance-demo-job-' || replace(key, '-', 'x'), 'Financials demo job used to illustrate platform revenue.',
        'Development & IT', 'intermediate', 'fixed', 100000, 900000, currency_code, 'private', 'filled',
        start_at - interval '5 days', start_at - interval '6 days', start_at,
        true, 'goworkora-demo:finance:job:' || key, 'local'
      );

      total := 0;
      any_open := false;
      for milestone_index in 1..milestone_count loop
        amount := (40 + pg_temp.pick('amount:' || key || ':' || milestone_index, 220)) * 1000;
        total := total + amount;
        milestone_id := pg_temp.sid('milestone:' || key || ':' || milestone_index);
        funded_at := start_at + make_interval(days => (milestone_index - 1) * 12 + 1);
        released_at := funded_at + make_interval(days => 9 + pg_temp.pick('release:' || key || ':' || milestone_index, 10));
        due_at := released_at - interval '1 day';
        milestone_status := 'released';

        if is_refund and milestone_index = milestone_count then
          milestone_status := 'refunded';
        elsif released_at > as_of then
          any_open := true;
          if funded_at <= as_of then
            milestone_status := case pg_temp.pick('state:' || key || ':' || milestone_index, 3) when 0 then 'funded' when 1 then 'in_progress' else 'submitted' end;
          else
            milestone_status := 'awaiting_funding';
          end if;
        end if;

        insert into public.milestones (
          id, contract_id, title, description, amount_minor, currency, due_at, sequence, status,
          funded_at, submitted_at, approved_at, released_at, created_at, updated_at, funding_source
        ) values (
          milestone_id, contract_id, 'Milestone ' || milestone_index, 'Demo milestone', amount, currency_code,
          due_at, milestone_index, milestone_status,
          case when funded_at <= as_of then funded_at end,
          case when milestone_status in ('released', 'submitted') then released_at - interval '2 days' end,
          case when milestone_status = 'released' then released_at - interval '1 day' end,
          case when milestone_status = 'released' then released_at end,
          start_at, least(as_of, released_at), case when funded_at <= as_of then 'test' else 'unfunded' end
        );

        if funded_at <= as_of then
          tx_id := pg_temp.sid('tx:funding:' || key || ':' || milestone_index);
          insert into public.payment_transactions (
            id, contract_id, milestone_id, payer_user_id, payee_user_id, transaction_type, provider,
            idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, currency, status,
            processed_at, created_at, updated_at, provider_status
          ) values (
            tx_id, contract_id, milestone_id, pg_temp.sid('user:' || client_key), pg_temp.sid('user:' || freelancer_key),
            'funding', 'manual', 'finance-seed:' || tx_id, amount, 0, amount, currency_code, 'succeeded',
            funded_at, funded_at, funded_at, 'demo_seed'
          );
          insert into public.ledger_entries (transaction_id, contract_id, milestone_id, account_user_id, account_type, direction, entry_type, amount_minor, currency, description, idempotency_key, created_at) values
            (tx_id, contract_id, milestone_id, pg_temp.sid('user:' || client_key), 'client', 'debit', 'funding', amount, currency_code, 'Client milestone funding (demo)', 'funding:' || tx_id || ':client-debit', funded_at),
            (tx_id, contract_id, milestone_id, null, 'platform', 'credit', 'funding', amount, currency_code, 'Escrow received (demo)', 'funding:' || tx_id || ':platform-credit', funded_at);
        end if;

        if milestone_status = 'released' then
          tx_id := pg_temp.sid('tx:release:' || key || ':' || milestone_index);
          insert into public.payment_transactions (
            id, contract_id, milestone_id, payer_user_id, payee_user_id, transaction_type, provider,
            idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, currency, status,
            processed_at, created_at, updated_at, provider_status
          ) values (
            tx_id, contract_id, milestone_id, pg_temp.sid('user:' || client_key), pg_temp.sid('user:' || freelancer_key),
            'release', 'manual', 'finance-seed:' || tx_id, amount, pg_temp.fee(amount), amount - pg_temp.fee(amount), currency_code,
            case when is_reversed and milestone_index = 1 then 'reversed' else 'succeeded' end,
            released_at, released_at,
            case when is_reversed and milestone_index = 1 then released_at + interval '20 days' else released_at end,
            'demo_seed'
          );
          insert into public.ledger_entries (transaction_id, contract_id, milestone_id, account_user_id, account_type, direction, entry_type, amount_minor, currency, description, idempotency_key, created_at) values
            (tx_id, contract_id, milestone_id, null, 'platform', 'debit', 'release', amount, currency_code, 'Gross milestone amount released (demo)', 'release:' || tx_id || ':platform-debit', released_at),
            (tx_id, contract_id, milestone_id, pg_temp.sid('user:' || freelancer_key), 'freelancer', 'credit', 'release', amount - pg_temp.fee(amount), currency_code, 'Freelancer payout (demo)', 'release:' || tx_id || ':freelancer-credit', released_at),
            (tx_id, contract_id, milestone_id, null, 'platform', 'credit', 'fee', pg_temp.fee(amount), currency_code, 'Platform fee (demo)', 'release:' || tx_id || ':platform-fee', released_at);
        elsif milestone_status = 'refunded' then
          tx_id := pg_temp.sid('tx:refund:' || key || ':' || milestone_index);
          insert into public.payment_transactions (
            id, contract_id, milestone_id, payer_user_id, payee_user_id, transaction_type, provider,
            idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, currency, status,
            processed_at, created_at, updated_at, provider_status
          ) values (
            tx_id, contract_id, milestone_id, pg_temp.sid('user:' || freelancer_key), pg_temp.sid('user:' || client_key),
            'refund', 'manual', 'finance-seed:' || tx_id, amount, 0, amount, currency_code, 'succeeded',
            released_at, released_at, released_at, 'demo_seed'
          );
          insert into public.ledger_entries (transaction_id, contract_id, milestone_id, account_user_id, account_type, direction, entry_type, amount_minor, currency, description, idempotency_key, created_at) values
            (tx_id, contract_id, milestone_id, null, 'platform', 'debit', 'refund', amount, currency_code, 'Refund from escrow (demo)', 'refund:' || tx_id || ':platform-debit', released_at),
            (tx_id, contract_id, milestone_id, pg_temp.sid('user:' || client_key), 'client', 'credit', 'refund', amount, currency_code, 'Client refund (demo)', 'refund:' || tx_id || ':client-credit', released_at);
        end if;
      end loop;

      contract_status := case when is_refund then 'cancelled' when any_open then 'active' else 'completed' end;
      insert into public.contracts (
        id, job_id, client_user_id, freelancer_user_id, company_id, title, contract_type, currency,
        total_value_minor, status, started_at, completed_at, created_at, updated_at, funding_status
      ) values (
        contract_id, job_id, pg_temp.sid('user:' || client_key), pg_temp.sid('user:' || freelancer_key), company,
        titles[1 + pg_temp.pick('title:' || key, array_length(titles, 1))] || ' (demo)', 'fixed', currency_code,
        total, contract_status, start_at,
        case when contract_status = 'completed' then start_at + make_interval(days => milestone_count * 12 + 12) end,
        start_at, least(as_of, start_at + make_interval(days => milestone_count * 12 + 12)), 'test_funded'
      );
    end loop;
  end loop;

  -- Two active hourly contracts with recent work diaries (projection inputs).
  for contract_index in 1..2 loop
    key := 'hourly-' || contract_index;
    client_key := case contract_index when 1 then 'c2' else 'c6' end;
    freelancer_key := case contract_index when 1 then 'f3' else 'f5' end;
    company := case contract_index when 1 then pg_temp.sid('company:atlas') else null end;
    contract_id := pg_temp.sid('contract:' || key);
    job_id := pg_temp.sid('job:' || key);
    insert into public.jobs (
      id, client_user_id, company_id, title, slug, description, category, experience_level, engagement_type,
      hourly_min_minor, hourly_max_minor, weekly_hours, currency, visibility, status, published_at, created_at, updated_at,
      is_demo, demo_key, demo_environment
    ) values (
      job_id, pg_temp.sid('user:' || client_key), company,
      case contract_index when 1 then 'Ongoing QA engineering (demo)' else 'Part-time bookkeeping support (demo)' end,
      'finance-demo-job-' || key, 'Financials demo hourly job.', 'Development & IT', 'intermediate', 'hourly',
      5000, 9000, case contract_index when 1 then 20 else 10 end, 'USD', 'private', 'filled',
      as_of - interval '70 days', as_of - interval '72 days', as_of - interval '60 days',
      true, 'goworkora-demo:finance:job:' || key, 'local'
    );
    insert into public.contracts (
      id, job_id, client_user_id, freelancer_user_id, company_id, title, contract_type, currency,
      hourly_rate_minor, status, started_at, created_at, updated_at, funding_status
    ) values (
      contract_id, job_id, pg_temp.sid('user:' || client_key), pg_temp.sid('user:' || freelancer_key), company,
      case contract_index when 1 then 'Ongoing QA engineering (demo)' else 'Part-time bookkeeping support (demo)' end,
      'hourly', 'USD', case contract_index when 1 then 7500 else 5500 end, 'active',
      as_of - interval '60 days', as_of - interval '60 days', as_of - interval '1 day', 'not_applicable'
    );
    for month_index in 1..24 loop
      insert into public.work_diary_entries (id, contract_id, freelancer_user_id, work_date, minutes, memo, billable, status, created_at)
      values (
        pg_temp.sid('diary:' || key || ':' || month_index), contract_id, pg_temp.sid('user:' || freelancer_key),
        (as_of at time zone 'UTC')::date - month_index, case contract_index when 1 then 240 else 150 end,
        'Demo work session', true, 'recorded', as_of - make_interval(days => month_index)
      );
    end loop;
  end loop;
end;
$seed$;

-- ---------------------------------------------------------------------------
-- GoSparks: welcome grants, monthly pack purchases, one refund
-- ---------------------------------------------------------------------------
do $sparks$
declare
  person record;
  month_index integer;
  purchase_index integer;
  buyer text;
  pack record;
  bought_at timestamptz;
  purchase_id uuid;
  freelancers text[] := array['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8'];
  buyer_joined timestamptz;
  new_balance integer;
begin
  for person in select seed.key, seed.joined from seed_people seed where seed.role = 'freelancer' loop
    insert into public.gospark_ledger (id, user_id, delta, balance_after, entry_type, description, idempotency_key, created_at)
    values (pg_temp.sid('spark:welcome:' || person.key), pg_temp.sid('user:' || person.key), 20, 20, 'welcome_grant',
      'Welcome GoSparks (demo)', 'finance-seed:welcome:' || person.key, person.joined::timestamptz);
    insert into public.gospark_accounts (user_id, balance, lifetime_awarded, lifetime_purchased, lifetime_spent, created_at)
    values (pg_temp.sid('user:' || person.key), 20, 20, 0, 0, person.joined::timestamptz);
  end loop;

  for month_index in 0..22 loop
    for purchase_index in 1..(1 + month_index / 3) loop
      buyer := freelancers[1 + pg_temp.pick('buyer:' || month_index || ':' || purchase_index, 8)];
      select seed.joined::timestamptz into buyer_joined from seed_people seed where seed.key = buyer;
      bought_at := (date '2025-01-01' + make_interval(months => month_index, days => 1 + pg_temp.pick('buyday:' || month_index || ':' || purchase_index, 27)))::timestamptz + interval '15 hours';
      continue when bought_at > now() or bought_at < buyer_joined;
      select * into pack from public.gospark_packs where is_active order by credits offset pg_temp.pick('pack:' || month_index || ':' || purchase_index, 3) limit 1;
      if not found then continue; end if;
      purchase_id := pg_temp.sid('purchase:' || month_index || ':' || purchase_index);
      insert into public.gospark_purchases (id, user_id, pack_id, credits, amount_minor, currency, status, idempotency_key, created_at, updated_at, completed_at)
      values (purchase_id, pg_temp.sid('user:' || buyer), pack.id, pack.credits, pack.amount_minor, pack.currency,
        case when month_index = 14 and purchase_index = 1 then 'refunded' else 'succeeded' end,
        'finance-seed:purchase:' || purchase_id, bought_at,
        case when month_index = 14 and purchase_index = 1 then bought_at + interval '3 days' else bought_at end, bought_at);
      update public.gospark_accounts
      set balance = balance + pack.credits, lifetime_purchased = lifetime_purchased + pack.credits
      where user_id = pg_temp.sid('user:' || buyer)
      returning gospark_accounts.balance into new_balance;
      insert into public.gospark_ledger (id, user_id, delta, balance_after, entry_type, description, purchase_id, idempotency_key, created_at)
      values (pg_temp.sid('spark:purchase:' || purchase_id), pg_temp.sid('user:' || buyer), pack.credits, new_balance, 'purchase',
        'GoSpark pack purchase (demo)', purchase_id, 'finance-seed:spark-purchase:' || purchase_id, bought_at);
    end loop;
  end loop;
end;
$sparks$;

-- One promotional account credit issued by the first active administrator.
insert into public.credit_accounts (id, user_id, credit_type, currency, created_at)
select pg_temp.sid('credit-account:c6'), pg_temp.sid('user:c6'), 'promotional', 'USD', '2026-06-01'
where exists (select 1 from public.admin_memberships where status = 'active');
insert into public.credit_ledger_entries (
  id, credit_account_id, direction, amount, reason_code, administrator_reason, source,
  idempotency_key, created_by_user_id, created_at
)
select pg_temp.sid('credit-entry:c6'), pg_temp.sid('credit-account:c6'), 'credit', 5000, 'goodwill',
  'Goodwill credit after a delayed milestone review (demo)', 'admin_control_center',
  'finance-seed:credit:c6', (select user_id from public.admin_memberships where status = 'active' order by created_at limit 1), '2026-06-03'
where exists (select 1 from public.admin_memberships where status = 'active');

-- ---------------------------------------------------------------------------
-- Manual operating expenses
-- ---------------------------------------------------------------------------
insert into public.finance_expenses (id, expense_date, category, vendor, description, amount_minor, currency, is_recurring, recurring_end_date, created_at, updated_at) values
  (pg_temp.sid('expense:hosting'), '2025-01-05', 'hosting', 'Supabase (demo)', 'Database, auth and storage', 2500, 'USD', true, null, '2025-01-05', '2025-01-05'),
  (pg_temp.sid('expense:pages'), '2025-01-05', 'hosting', 'Cloudflare (demo)', 'Pages and workers', 2000, 'USD', true, null, '2025-01-05', '2025-01-05'),
  (pg_temp.sid('expense:email'), '2025-03-10', 'software', 'Postmark (demo)', 'Transactional email', 1500, 'USD', true, null, '2025-03-10', '2025-03-10'),
  (pg_temp.sid('expense:design'), '2025-02-01', 'software', 'Figma (demo)', 'Design seats', 4500, 'USD', true, '2026-06-30', '2025-02-01', '2025-02-01'),
  (pg_temp.sid('expense:support'), '2026-04-15', 'salaries', 'Part-time support contractor (demo)', 'Member support, 10 hours a week', 120000, 'USD', true, null, '2026-04-15', '2026-04-15'),
  (pg_temp.sid('expense:launch-ads'), '2025-09-12', 'marketing', 'LinkedIn Ads (demo)', 'Client acquisition campaign', 85000, 'USD', false, null, '2025-09-12', '2025-09-12'),
  (pg_temp.sid('expense:search-ads'), '2026-10-03', 'marketing', 'Google Ads (demo)', 'Freelancer acquisition campaign', 64000, 'USD', false, null, '2026-10-03', '2026-10-03'),
  (pg_temp.sid('expense:legal'), '2025-02-20', 'legal', 'Harbor Legal (demo)', 'Terms of service and privacy review', 150000, 'USD', false, null, '2025-02-20', '2025-02-20'),
  (pg_temp.sid('expense:stripe'), '2026-11-02', 'payment_fees', 'Stripe (demo)', 'Monthly processing fees estimate from the Stripe dashboard', 18000, 'USD', false, null, '2026-11-02', '2026-11-02'),
  (pg_temp.sid('expense:aud-accounting'), '2026-01-31', 'other', 'Sydney bookkeeping (demo)', 'Australian GST filing', 45000, 'AUD', false, null, '2026-01-31', '2026-01-31');

commit;

\echo 'Financials demo seed loaded. Turn on "Include demo accounts" in Control Centre -> Financials to see it.'
