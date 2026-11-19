begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(10);

create or replace function pg_temp.set_authenticated_user(p_user_id uuid)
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

-- Deterministic local-only identity. The transaction is rolled back.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values (
  '00000000-0000-0000-0000-000000000000', '91000000-0000-4000-8000-000000000001',
  'authenticated', 'authenticated', 'hardening-round-2-client@test.invalid',
  crypt('local-test-only', gen_salt('bf')), now(), now(),
  '{"provider":"email","providers":["email"]}',
  '{"role":"client","full_name":"Hardening Round Two Client"}',
  now(), now(), '', '', '', ''
);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set account_status = 'active', email_verified_at = now(), onboarding_completed = true
where id = '91000000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.jobs (
  id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status
)
values (
  '94000000-0000-4000-8000-000000000001', '91000000-0000-4000-8000-000000000001',
  'Hardening round two job', 'hardening-round-two-job',
  'Local-only draft job used to test the GoSpark price guard.',
  'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'draft'
);

-- Browser sessions -----------------------------------------------------------

select pg_temp.set_authenticated_user('91000000-0000-4000-8000-000000000001');
set local role authenticated;

select lives_ok(
  $$insert into public.companies (id, owner_user_id, name, slug, verification_status)
    values ('93000000-0000-4000-8000-000000000001', '91000000-0000-4000-8000-000000000001',
      'Hardening Round Two Ltd', 'hardening-round-two-ltd', 'verified')$$,
  'clients can still create their company'
);
select is(
  (select verification_status from public.companies where id = '93000000-0000-4000-8000-000000000001'),
  'unverified',
  'a self-asserted verified status is reset to unverified on insert'
);
select throws_ok(
  $$update public.companies set verification_status = 'verified'
    where id = '93000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'clients cannot verify their own company'
);
select lives_ok(
  $$update public.companies set description = 'Updated by its owner.'
    where id = '93000000-0000-4000-8000-000000000001'$$,
  'clients can still edit other company details'
);
select throws_ok(
  $$update public.jobs set application_credit_cost = 0
    where id = '94000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'clients cannot change the GoSpark application price'
);
select throws_ok(
  $$select public.activate_contract_for_testing('00000000-0000-0000-0000-000000000000')$$,
  '42501',
  null,
  'simulated contract activation is not callable from the browser'
);
select throws_ok(
  $$select public.fund_milestone_for_testing('00000000-0000-0000-0000-000000000000')$$,
  '42501',
  null,
  'simulated milestone funding is not callable from the browser'
);

reset role;

select ok(
  not has_function_privilege('authenticated', 'public.ensure_gospark_account(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.ensure_gospark_account(uuid)', 'execute'),
  'ensure_gospark_account is not executable by API roles'
);

-- GoSpark webhook retries ----------------------------------------------------
-- An event that failed earlier must be processed again when Stripe retries
-- it, rather than being acknowledged as a duplicate.

insert into public.gospark_webhook_events (provider_event_id, event_type, object_id, livemode, payload, status)
values ('evt_hardening_round_two', 'checkout.session.completed', 'cs_test_round_two', false, '{}'::jsonb, 'failed');

select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

select is(
  public.process_gospark_webhook_event(
    'evt_hardening_round_two', 'checkout.session.completed', 'cs_test_round_two', false, '{}'::jsonb
  ) ->> 'duplicate',
  'false',
  'a previously failed GoSpark event is reprocessed on retry'
);
select is(
  (select status from public.gospark_webhook_events where provider_event_id = 'evt_hardening_round_two'),
  'ignored',
  'the retried event reaches a terminal status'
);

select * from finish();
rollback;
