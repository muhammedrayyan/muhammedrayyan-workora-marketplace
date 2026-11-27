begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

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
  ('d1000000-0000-4000-8000-000000000001'::uuid, 'plan-client@test.invalid', 'client', 'Plan Client'),
  ('d1000000-0000-4000-8000-000000000002'::uuid, 'plan-freelancer@test.invalid', 'freelancer', 'Plan Freelancer'),
  ('d1000000-0000-4000-8000-000000000003'::uuid, 'plan-outsider@test.invalid', 'freelancer', 'Plan Outsider')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_review_status = 'approved'
where id::text like 'd1000000-0000-4000-8000-00000000000%';
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.jobs (id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status, published_at)
values ('d3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001',
  'Plan job', 'plan-job', 'Local-only job used to test the contract work board permissions.',
  'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'published', now());
insert into public.proposals (id, job_id, freelancer_user_id, cover_letter, proposed_budget_minor, currency, status)
values ('d4000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002',
  'Local-only proposal for the contract work board test.', 150000, 'USD', 'submitted');
insert into public.contracts (id, job_id, proposal_id, client_user_id, freelancer_user_id, title,
  contract_type, currency, total_value_minor, platform_fee_rate_basis_points, status, funding_status)
values ('d5000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001',
  'd1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002',
  'Plan contract', 'fixed', 'USD', 150000, 1000, 'pending_funding', 'not_funded');
insert into public.milestones (id, contract_id, title, amount_minor, currency, sequence, status)
values ('d6000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'Discovery', 50000, 'USD', 1, 'draft');


-- A two-milestone plan for the 100000 left on the contract.
create temporary table plan_input as select jsonb_build_object('milestones', jsonb_build_array(
  jsonb_build_object('title', 'Wireframes', 'description', 'Key screens', 'amount_minor', 40000,
    'due_at', (now() + interval '7 days')::text, 'done_means', jsonb_build_array('A Figma link opens', 'x'),
    'tasks', jsonb_build_array(jsonb_build_object('title', 'Screen list', 'details', '', 'estimate_hours', 2),
                               jsonb_build_object('title', 'Sketches', 'details', 'Rough', 'estimate_hours', 6))),
  jsonb_build_object('title', 'Prototype', 'description', 'Clickable', 'amount_minor', 60000,
    'due_at', (now() + interval '21 days')::text, 'done_means', jsonb_build_array('Every screen is clickable'),
    'tasks', jsonb_build_array())
)) as plan;
grant select on plan_input to authenticated;

select pg_temp.set_claims('d1000000-0000-4000-8000-000000000002');
set local role authenticated;
select throws_ok($$select public.apply_contract_plan('d5000000-0000-4000-8000-000000000001', (select plan from plan_input))$$,
  '42501', 'Only the contract client can apply a plan', 'the freelancer cannot apply a plan');
reset role;

select pg_temp.set_claims('d1000000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.apply_contract_plan('d5000000-0000-4000-8000-000000000001', (select plan from plan_input)), 2, 'the client applies a two-milestone plan');
select throws_ok($$select public.apply_contract_plan('d5000000-0000-4000-8000-000000000001', (select plan from plan_input))$$,
  null, null, 'a second copy would exceed the contract value and is rejected as a whole');
select throws_ok($$select public.apply_contract_plan('d5000000-0000-4000-8000-000000000001', '{"milestones": []}')$$,
  '22023', 'A plan needs between one and eight milestones', 'empty plans are rejected');
select throws_ok($$select * from public.ai_requests$$, '42501', null, 'members cannot read the AI usage log');
reset role;

select is((select array_agg(title || ':' || amount_minor || ':' || status order by sequence) from public.milestones where contract_id = 'd5000000-0000-4000-8000-000000000001'),
  array['Discovery:50000:draft', 'Wireframes:40000:draft', 'Prototype:60000:draft'], 'plan milestones are added as drafts after the existing one');
select is((select acceptance_criteria from public.milestones where title = 'Wireframes' and contract_id = 'd5000000-0000-4000-8000-000000000001'),
  array['A Figma link opens'], 'done-means checks are stored and too-short ones dropped');
select is((select count(*)::int from public.contract_tasks t join public.milestones m on m.id = t.milestone_id where m.title = 'Wireframes' and t.contract_id = 'd5000000-0000-4000-8000-000000000001'),
  2, 'tasks are created under their milestone');

select set_config('workora.allow_milestone_transition', 'on', true);
update public.milestones set status = 'awaiting_funding' where title = 'Wireframes' and contract_id = 'd5000000-0000-4000-8000-000000000001';
select set_config('workora.allow_milestone_transition', 'off', true);
select throws_ok($$update public.milestones set acceptance_criteria = array['Anything'] where title = 'Wireframes' and contract_id = 'd5000000-0000-4000-8000-000000000001'$$,
  '42501', 'Funded or active milestone terms are immutable', 'done-means checks lock once the milestone leaves draft');

select * from finish();
rollback;
