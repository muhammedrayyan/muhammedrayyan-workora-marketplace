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
  ('00000000-0000-0000-0000-000000000000', 'a1000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'moderation-client@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Moderation Client"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'a2000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'moderation-freelancer@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"freelancer","full_name":"Moderation Freelancer"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'a3000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'moderation-admin@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Moderation Administrator"}',
   now(), now(), '', '', '', '');

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set account_status = 'active', email_verified_at = now(), onboarding_completed = true
where id in ('a1000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001');
update public.profiles
set role = 'admin', account_status = 'active', email_verified_at = now(),
    onboarding_completed = true, profile_visibility = 'private'
where id = 'a3000000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('a3000000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;

insert into public.jobs (
  id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status, published_at
)
values (
  'a4000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001',
  'Moderation test job', 'moderation-test-job',
  'Local-only published job used to test administrator moderation.',
  'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'published', now()
);

-- Give the freelancer a skill the job requires so it is eligible for their feed.
insert into public.job_skills (job_id, skill_id)
select 'a4000000-0000-4000-8000-000000000001', id from public.skills order by name limit 1;
insert into public.freelancer_skills (freelancer_user_id, skill_id)
select 'a2000000-0000-4000-8000-000000000001', id from public.skills order by name limit 1
on conflict do nothing;

insert into public.contracts (
  id, job_id, client_user_id, freelancer_user_id, title, contract_type, currency,
  total_value_minor, status, funding_status
)
values (
  'a5000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001',
  'a1000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001',
  'Moderation test contract', 'fixed', 'USD', 150000, 'active', 'not_funded'
);

-- The freelancer sees the job in their feed before moderation ----------------

select pg_temp.set_claims('a2000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select ok(
  exists (select 1 from public.get_freelancer_job_feed(50) where id = 'a4000000-0000-4000-8000-000000000001'),
  'a visible matching job is in the freelancer feed'
);
reset role;

-- A recently verified administrator moderates the job -----------------------

select pg_temp.set_claims('a3000000-0000-4000-8000-000000000001', 'aal2', 'totp');
set local role authenticated;
select lives_ok(
  $$select public.admin_resource_action('job', 'a4000000-0000-4000-8000-000000000001', 'hide', 'Policy review of the job description')$$,
  'an administrator can hide a job through the control center action'
);
reset role;

select is(
  (select moderation_status || '|' || moderation_reason || '|' || moderated_by_user_id::text
   from public.jobs where id = 'a4000000-0000-4000-8000-000000000001'),
  'hidden|Policy review of the job description|a3000000-0000-4000-8000-000000000001',
  'hiding records the status, the reason and the moderating administrator'
);

select pg_temp.set_claims('a2000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select ok(
  not exists (select 1 from public.get_freelancer_job_feed(50) where id = 'a4000000-0000-4000-8000-000000000001'),
  'a hidden job leaves the freelancer feed'
);
select is(
  (select count(*)::integer from public.jobs where id = 'a4000000-0000-4000-8000-000000000001'),
  0,
  'a hidden job is not readable by an unrelated freelancer'
);
reset role;

select pg_temp.set_claims('a3000000-0000-4000-8000-000000000001', 'aal2', 'totp');
set local role authenticated;
select lives_ok(
  $$select public.admin_resource_action('job', 'a4000000-0000-4000-8000-000000000001', 'restore', 'Review complete, job is compliant')$$,
  'an administrator can restore a hidden job'
);
select lives_ok(
  $$select public.admin_resource_action('job', 'a4000000-0000-4000-8000-000000000001', 'pause', 'Temporarily pausing the job for review')$$,
  'an administrator can pause a published job'
);
reset role;
select is(
  (select status || '|' || moderation_status from public.jobs where id = 'a4000000-0000-4000-8000-000000000001'),
  'paused|visible',
  'restore and pause took effect'
);

select pg_temp.set_claims('a3000000-0000-4000-8000-000000000001', 'aal2', 'totp');
set local role authenticated;
select lives_ok(
  $$select public.admin_resource_action('job', 'a4000000-0000-4000-8000-000000000001', 'close', 'Closing the job after review')$$,
  'an administrator can close a paused job'
);
select lives_ok(
  $$select public.admin_resource_action('contract', 'a5000000-0000-4000-8000-000000000001', 'pause', 'Pausing the contract during a dispute review')$$,
  'an administrator can pause an active contract'
);
select lives_ok(
  $$select public.admin_resource_action('contract', 'a5000000-0000-4000-8000-000000000001', 'resume', 'Dispute review finished, resuming the contract')$$,
  'an administrator can resume a paused contract'
);
reset role;

select is(
  (select status from public.contracts where id = 'a5000000-0000-4000-8000-000000000001'),
  'active',
  'the contract is active again after pause and resume'
);
select is(
  (select string_agg(event_type, ',' order by created_at, event_type) from public.contract_events
   where contract_id = 'a5000000-0000-4000-8000-000000000001' and event_type like 'contract_admin_%'),
  'contract_admin_pause,contract_admin_resume',
  'administrator contract changes are written to the contract activity'
);

-- Outside the protected workflow the guards still hold -----------------------
select throws_ok(
  $$update public.jobs set moderation_status = 'hidden' where id = 'a4000000-0000-4000-8000-000000000001'$$,
  '42501',
  'Job moderation requires the protected administrative workflow',
  'direct moderation writes are still rejected'
);

select * from finish();
rollback;
