begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(24);

create or replace function pg_temp.set_claims(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user_id::text, ''), true);
  perform set_config('request.jwt.claim.role', case when p_user_id is null then 'anon' else 'authenticated' end, true);
  perform set_config(
    'request.jwt.claims',
    case when p_user_id is null then jsonb_build_object('role', 'anon')
    else jsonb_build_object(
      'sub', p_user_id::text,
      'role', 'authenticated',
      'aal', 'aal1',
      'amr', jsonb_build_array(jsonb_build_object('method', 'otp', 'timestamp', extract(epoch from now())::bigint))
    ) end::text,
    true
  );
end;
$$;

-- Local-only identities; everything is rolled back.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values
  ('00000000-0000-0000-0000-000000000000', 'e1000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'qa-client@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"QA Client"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'e2000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'qa-freelancer@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"freelancer","full_name":"QA Freelancer"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'e3000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'qa-other-client@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"QA Other Client"}',
   now(), now(), '', '', '', '');

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set account_status = 'active', email_verified_at = now(), onboarding_completed = true,
    profile_review_status = 'approved', location_visibility = 'country'
where id in ('e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001');
update public.profiles set country_code = 'NZ' where id = 'e2000000-0000-4000-8000-000000000001';
update public.profiles set country_code = 'AU' where id = 'e1000000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.companies (id, owner_user_id, name, slug, country_code, verification_status)
values ('e9000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001',
  'QA Harbour Studio', 'qa-harbour-studio', 'AU', 'unverified');

insert into public.jobs (
  id, client_user_id, company_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status, published_at,
  allowed_countries
)
values
  ('e4000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001',
   'e9000000-0000-4000-8000-000000000001',
   'QA open job one', 'qa-open-job-one',
   'Local-only job used to test invitations, rejection reasons and the client summary.',
   'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'published', now(), '{}'),
  ('e4000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000001', null,
   'QA open job two', 'qa-open-job-two',
   'Local-only job used to test that closing a job expires open invitations.',
   'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'published', now(), '{}'),
  ('e4000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000001', null,
   'QA country job', 'qa-country-job',
   'Local-only job open only to freelancers based in Australia, for the country rule.',
   'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'published', now(), '{AU}'),
  ('e4000000-0000-4000-8000-000000000004', 'e1000000-0000-4000-8000-000000000001', null,
   'QA private draft', 'qa-private-draft',
   'Local-only private draft that must never reveal its state.',
   'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'private', 'draft', null, '{}');

-- Invitations for job one and job two (inserted directly; the RPC path is
-- covered by the existing talent tests).
insert into public.job_invitations (id, job_id, client_user_id, freelancer_user_id, message, status)
values
  ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001',
   'e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001',
   'Please consider this opportunity, it matches your profile.', 'pending'),
  ('e5000000-0000-4000-8000-000000000002', 'e4000000-0000-4000-8000-000000000002',
   'e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001',
   'Please consider this second opportunity as well, thank you.', 'viewed');

insert into public.proposals (id, job_id, freelancer_user_id, cover_letter, proposed_budget_minor, currency, status, submitted_at)
values
  ('e6000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001',
   'e2000000-0000-4000-8000-000000000001',
   'I have delivered several similar projects and can start next week without delay.', 150000, 'USD', 'draft', null),
  ('e6000000-0000-4000-8000-000000000003', 'e4000000-0000-4000-8000-000000000003',
   'e2000000-0000-4000-8000-000000000001',
   'I have delivered several similar projects and can start next week without delay.', 150000, 'USD', 'draft', null);

-- M-3: applying answers the invitation --------------------------------------
select pg_temp.set_claims('e2000000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok(
  $$select public.submit_proposal('e6000000-0000-4000-8000-000000000001')$$,
  'the invited freelancer submits a proposal'
);
reset role;
select is(
  (select status from public.job_invitations where id = 'e5000000-0000-4000-8000-000000000001'),
  'accepted', 'submitting a proposal closes the invitation as accepted'
);
select is(
  (select gosparks_spent from public.proposals where id = 'e6000000-0000-4000-8000-000000000001'),
  0, 'the invitation still makes the proposal free'
);

-- M-3: inviting an existing applicant is refused ----------------------------
-- Inserted at table level so the guard is tested whatever path creates it.
select pg_temp.set_claims(null);
select throws_like(
  $$insert into public.job_invitations (job_id, client_user_id, freelancer_user_id, message, status)
    values ('e4000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001',
      'e2000000-0000-4000-8000-000000000001', 'Another invitation for the same job, please apply.', 'pending')$$,
  '%already applied%', 'a freelancer who already applied cannot be invited again'
);

-- M-3: closing a job expires its open invitations ---------------------------
select pg_temp.set_claims('e1000000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok(
  $$select public.change_job_status('e4000000-0000-4000-8000-000000000002', 'closed')$$,
  'the client closes job two'
);
reset role;
select is(
  (select status from public.job_invitations where id = 'e5000000-0000-4000-8000-000000000002'),
  'expired', 'closing the job expires the open invitation'
);
select ok(
  exists (select 1 from public.notifications
          where user_id = 'e2000000-0000-4000-8000-000000000001' and notification_type = 'invitation_expired'),
  'the freelancer is told the invitation expired'
);

-- L-15: availability reasons --------------------------------------------------
select pg_temp.set_claims(null);
set local role anon;
select is(public.get_job_availability('qa-open-job-two'), 'closed', 'anonymous visitors see that a public job was closed');
select is(public.get_job_availability('qa-private-draft'), 'not_found', 'a private draft reads as not found');
select is(public.get_job_availability('e4000000-0000-4000-8000-000000000001'), 'available', 'an open job is available by id');
select is(public.get_job_availability('no-such-job'), 'not_found', 'a missing job reads as not found');
reset role;

-- L-15: country restriction on submit ---------------------------------------
select pg_temp.set_claims('e2000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_like(
  $$select public.submit_proposal('e6000000-0000-4000-8000-000000000003')$$,
  '%only open to freelancers based in AU%', 'a freelancer outside the allowed countries cannot submit'
);
reset role;

-- M-11: public client summary -------------------------------------------------
select pg_temp.set_claims(null);
set local role anon;
select is(
  (public.get_job_client_summary('e4000000-0000-4000-8000-000000000001') ->> 'company_name'),
  null, 'an unverified company name stays private'
);
select is(
  (public.get_job_client_summary('e4000000-0000-4000-8000-000000000001') ->> 'country_code'),
  'AU', 'the client country is shown when location is public'
);
select ok(
  not (public.get_job_client_summary('e4000000-0000-4000-8000-000000000001') ?| array['email', 'client_user_id', 'company_id', 'phone']),
  'the summary never includes emails or ids'
);
select is(
  public.get_job_client_summary('e4000000-0000-4000-8000-000000000004'),
  null, 'a job the viewer cannot see returns no summary'
);
reset role;
update public.companies set verification_status = 'verified' where id = 'e9000000-0000-4000-8000-000000000001';
select pg_temp.set_claims(null);
set local role anon;
select is(
  (public.get_job_client_summary('e4000000-0000-4000-8000-000000000001') ->> 'company_name'),
  'QA Harbour Studio', 'a verified company name is public'
);
select is(
  (public.get_job_client_summary('e4000000-0000-4000-8000-000000000001') ->> 'jobs_posted')::integer,
  3, 'jobs posted counts published jobs only'
);
reset role;

-- L-13: rejection reason ------------------------------------------------------
select pg_temp.set_claims('e3000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok(
  $$select public.reject_proposal('e6000000-0000-4000-8000-000000000001', 'Not a fit')$$,
  '42501', null, 'another client cannot decline the proposal'
);
reset role;

select pg_temp.set_claims('e1000000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok(
  $$select public.reject_proposal('e6000000-0000-4000-8000-000000000001', '  We chose someone with more retail experience.  ')$$,
  'the client declines with a reason'
);
reset role;
select is(
  (select status || '|' || rejection_reason from public.proposals where id = 'e6000000-0000-4000-8000-000000000001'),
  'rejected|We chose someone with more retail experience.', 'the reason is stored trimmed with the rejection'
);

select pg_temp.set_claims('e2000000-0000-4000-8000-000000000001');
set local role authenticated;
select is(
  (select rejection_reason from public.proposals where id = 'e6000000-0000-4000-8000-000000000001'),
  'We chose someone with more retail experience.', 'the freelancer can read the reason'
);
select throws_like(
  $$update public.proposals set rejection_reason = 'Edited' where id = 'e6000000-0000-4000-8000-000000000001'$$,
  '%rejection reason%', 'the reason cannot be edited directly'
);
reset role;

select pg_temp.set_claims(null);
set local role anon;
select throws_ok(
  $$select public.reject_proposal('e6000000-0000-4000-8000-000000000001', null)$$,
  '42501', null, 'anonymous callers cannot decline proposals'
);
reset role;

select * from finish();
rollback;
