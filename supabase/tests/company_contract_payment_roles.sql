begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(8);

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
  ('f1000000-0000-4000-8000-000000000001'::uuid, 'ccp-owner@test.invalid', 'client', 'Company Owner'),
  ('f1000000-0000-4000-8000-000000000002'::uuid, 'ccp-recruiter@test.invalid', 'client', 'Company Recruiter'),
  ('f1000000-0000-4000-8000-000000000003'::uuid, 'ccp-billing@test.invalid', 'client', 'Company Billing'),
  ('f1000000-0000-4000-8000-000000000004'::uuid, 'ccp-viewer@test.invalid', 'client', 'Company Viewer'),
  ('f1000000-0000-4000-8000-000000000005'::uuid, 'ccp-freelancer@test.invalid', 'freelancer', 'Contract Freelancer')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_review_status = 'approved'
where id::text like 'f1000000-0000-4000-8000-00000000000%';
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.companies (id, owner_user_id, name, slug, country_code, verification_status)
values ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'CCP Studio', 'ccp-studio', 'AU', 'verified');
insert into public.company_members (company_id, user_id, role, status)
values
  ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002', 'recruiter', 'active'),
  ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000003', 'billing', 'active'),
  ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000004', 'viewer', 'active')
on conflict do nothing;

insert into public.jobs (id, client_user_id, company_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status, published_at)
values ('f3000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001',
  'CCP contract job', 'ccp-contract-job', 'Local-only job used to test company contract visibility by role.',
  'Operations', 'intermediate', 'fixed', 100000, 200000, 'AUD', 'public', 'published', now());
insert into public.proposals (id, job_id, freelancer_user_id, cover_letter, proposed_budget_minor, currency, status)
values ('f4000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000005',
  'Local-only proposal for the company contract visibility test.', 150000, 'AUD', 'submitted');
insert into public.contracts (id, job_id, proposal_id, client_user_id, freelancer_user_id, company_id, title,
  contract_type, currency, total_value_minor, platform_fee_rate_basis_points, status, funding_status)
values ('f5000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001',
  'f1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000005', 'f2000000-0000-4000-8000-000000000001',
  'CCP contract', 'fixed', 'AUD', 150000, 1000, 'pending_funding', 'not_funded');

select pg_temp.set_claims('f1000000-0000-4000-8000-000000000001');
set local role authenticated;
select is((select count(*)::integer from public.contracts where id = 'f5000000-0000-4000-8000-000000000001'), 1, 'the company owner sees the company contract');
reset role;

select pg_temp.set_claims('f1000000-0000-4000-8000-000000000003');
set local role authenticated;
select is((select count(*)::integer from public.contracts where id = 'f5000000-0000-4000-8000-000000000001'), 1, 'a billing member sees the company contract');
select lives_ok($$select public.payment_contract_summary('f5000000-0000-4000-8000-000000000001')$$, 'a billing member can read the payment summary');
reset role;

select pg_temp.set_claims('f1000000-0000-4000-8000-000000000002');
set local role authenticated;
select is((select count(*)::integer from public.contracts where id = 'f5000000-0000-4000-8000-000000000001'), 0, 'a recruiter does not see company contracts');
select is((select count(*)::integer from public.milestones where contract_id = 'f5000000-0000-4000-8000-000000000001'), 0, 'a recruiter does not see company milestones');
select throws_ok($$select public.payment_contract_summary('f5000000-0000-4000-8000-000000000001')$$, '42501', null, 'a recruiter cannot read company payment summaries');
reset role;

select pg_temp.set_claims('f1000000-0000-4000-8000-000000000004');
set local role authenticated;
select is((select count(*)::integer from public.contracts where id = 'f5000000-0000-4000-8000-000000000001'), 0, 'a viewer does not see company contracts');
reset role;

select pg_temp.set_claims('f1000000-0000-4000-8000-000000000005');
set local role authenticated;
select is((select count(*)::integer from public.contracts where id = 'f5000000-0000-4000-8000-000000000001'), 1, 'the freelancer still sees their contract');
reset role;

select * from finish();
rollback;
