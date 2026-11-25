begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(13);

create or replace function pg_temp.set_claims(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal1')::text, true);
end;
$$;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
  crypt('local-test-only', gen_salt('bf')), now(), now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('role', role, 'full_name', name),
  now(), now(), '', '', '', ''
from (values
  ('a7000000-0000-4000-8000-000000000001'::uuid, 'report-client@test.invalid', 'client', 'Report Client'),
  ('a7000000-0000-4000-8000-000000000002'::uuid, 'report-freelancer@test.invalid', 'freelancer', 'Report Freelancer'),
  ('a7000000-0000-4000-8000-000000000003'::uuid, 'report-pending@test.invalid', 'freelancer', 'Pending Account')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_review_status = 'approved'
where id in ('a7000000-0000-4000-8000-000000000001', 'a7000000-0000-4000-8000-000000000002');
update public.profiles set account_status = 'pending' where id = 'a7000000-0000-4000-8000-000000000003';
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.jobs (id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status, published_at)
values ('a7100000-0000-4000-8000-000000000001', 'a7000000-0000-4000-8000-000000000001',
  'Report test job', 'report-test-job', 'Local-only job used to test member safety reports.',
  'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'published', now());

-- Freelancer reports the job, the client behind it, and is limited sensibly.
select pg_temp.set_claims('a7000000-0000-4000-8000-000000000002');
set local role authenticated;
select lives_ok(
  $$select public.submit_user_report('job', 'a7100000-0000-4000-8000-000000000001', 'off_platform_payment',
    'The client asked me to move payment to a bank transfer outside GoWorkora.', 'https://example.com/screenshot.png')$$,
  'a freelancer can report a job'
);
select throws_like(
  $$select public.submit_user_report('job', 'a7100000-0000-4000-8000-000000000001', 'scam_fraud',
    'Reporting the same job again while the first report is open.')$$,
  '%already reported%', 'a second open report on the same subject is refused'
);
select lives_ok(
  $$select public.submit_user_report('job_client', 'a7100000-0000-4000-8000-000000000001', 'harassment',
    'The client sent abusive messages after I asked about the budget.')$$,
  'a freelancer can report the client behind a job'
);
select throws_like(
  $$select public.submit_user_report('freelancer', 'a7000000-0000-4000-8000-000000000002', 'other',
    'Trying to report my own profile should not be possible.')$$,
  '%cannot report yourself%', 'members cannot report themselves'
);
select throws_like(
  $$select public.submit_user_report('job', 'a7100000-0000-4000-8000-000000000001', 'spam', 'Unknown category text here, long enough.')$$,
  '%Choose what kind%', 'unknown categories are refused'
);
select throws_like(
  $$select public.submit_user_report('freelancer', 'a7000000-0000-4000-8000-000000000003', 'other', 'Too short')$$,
  '%20 to 2000%', 'details need at least 20 characters'
);
select throws_like(
  $$select public.submit_user_report('freelancer', 'a7000000-0000-4000-8000-000000000003', 'other',
    'Evidence links must be web addresses only.', 'javascript:alert(1)')$$,
  '%evidence link%', 'evidence links must be http(s) addresses'
);
reset role;

select is(
  (select description from public.user_reports where reporter_user_id = 'a7000000-0000-4000-8000-000000000002' and category = 'off_platform_payment'),
  E'The client asked me to move payment to a bank transfer outside GoWorkora.\n\nEvidence link: https://example.com/screenshot.png',
  'the evidence link is kept with the description'
);
select is(
  (select reported_user_id from public.user_reports where reporter_user_id = 'a7000000-0000-4000-8000-000000000002' and category = 'harassment'),
  'a7000000-0000-4000-8000-000000000001'::uuid, 'the client report names the job''s client'
);

-- Client reports a freelancer profile, but not their own job.
select pg_temp.set_claims('a7000000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok(
  $$select public.submit_user_report('freelancer', 'a7000000-0000-4000-8000-000000000002', 'fake_profile_or_job',
    'This profile uses portfolio work that belongs to another studio.')$$,
  'a client can report a freelancer profile'
);
select throws_like(
  $$select public.submit_user_report('job', 'a7100000-0000-4000-8000-000000000001', 'other', 'Reporting my own job should not be allowed.')$$,
  '%cannot report yourself%', 'clients cannot report their own job'
);
reset role;

-- Rate limit: ten reports a day.
insert into public.user_reports (reporter_user_id, reported_user_id, category, description, status)
select 'a7000000-0000-4000-8000-000000000001', 'a7000000-0000-4000-8000-000000000003', 'other', 'Earlier report number ' || n, 'resolved'
from generate_series(1, 9) as n;
select pg_temp.set_claims('a7000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_like(
  $$select public.submit_user_report('freelancer', 'a7000000-0000-4000-8000-000000000003', 'other', 'One report too many for today, should be refused.')$$,
  '%maximum number of reports%', 'more than ten reports a day are refused'
);
reset role;

-- Inactive accounts cannot report.
select pg_temp.set_claims('a7000000-0000-4000-8000-000000000003');
set local role authenticated;
select throws_ok(
  $$select public.submit_user_report('job', 'a7100000-0000-4000-8000-000000000001', 'other', 'A pending account should not be able to report.')$$,
  '42501', null, 'accounts that are not active cannot report'
);
reset role;

select * from finish();
rollback;
