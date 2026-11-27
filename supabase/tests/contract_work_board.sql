begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(17);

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
  ('e1000000-0000-4000-8000-000000000001'::uuid, 'board-client@test.invalid', 'client', 'Board Client'),
  ('e1000000-0000-4000-8000-000000000002'::uuid, 'board-freelancer@test.invalid', 'freelancer', 'Board Freelancer'),
  ('e1000000-0000-4000-8000-000000000003'::uuid, 'board-outsider@test.invalid', 'freelancer', 'Board Outsider')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_review_status = 'approved'
where id::text like 'e1000000-0000-4000-8000-00000000000%';
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.jobs (id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status, published_at)
values ('e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001',
  'Board job', 'board-job', 'Local-only job used to test the contract work board permissions.',
  'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'published', now());
insert into public.proposals (id, job_id, freelancer_user_id, cover_letter, proposed_budget_minor, currency, status)
values ('e4000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002',
  'Local-only proposal for the contract work board test.', 150000, 'USD', 'submitted');
insert into public.contracts (id, job_id, proposal_id, client_user_id, freelancer_user_id, title,
  contract_type, currency, total_value_minor, platform_fee_rate_basis_points, status, funding_status)
values ('e5000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001',
  'e1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002',
  'Board contract', 'fixed', 'USD', 150000, 1000, 'pending_funding', 'not_funded');
insert into public.milestones (id, contract_id, title, amount_minor, currency, sequence, status)
values ('e6000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'Discovery', 150000, 'USD', 1, 'draft');

-- The client plans a task while the contract is still being funded.
select pg_temp.set_claims('e1000000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok($$select public.save_contract_task('e6000000-0000-4000-8000-000000000001', 'Interview five dispatchers', 'Record pain points.', 6)$$,
  'the client can add a task');
reset role;
select is((select count(*)::int from public.notifications where user_id = 'e1000000-0000-4000-8000-000000000002' and notification_type = 'contract_task_added'),
  1, 'the freelancer is told a task was added');

select pg_temp.set_claims('e1000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.set_contract_task_status((select id from public.contract_tasks where title = 'Interview five dispatchers'), 'done')$$,
  '42501', 'Only the freelancer updates task progress', 'the client cannot mark work done');
select throws_ok($$insert into public.contract_tasks (contract_id, milestone_id, title) values ('e5000000-0000-4000-8000-000000000001', 'e6000000-0000-4000-8000-000000000001', 'Direct insert')$$,
  '42501', null, 'tasks cannot be written directly');
reset role;

select pg_temp.set_claims('e1000000-0000-4000-8000-000000000003');
set local role authenticated;
select is((select count(*)::int from public.contract_tasks where contract_id = 'e5000000-0000-4000-8000-000000000001'), 0, 'outsiders cannot see the board');
select throws_ok($$select public.save_contract_task('e6000000-0000-4000-8000-000000000001', 'Sneaky task')$$,
  '42501', 'Not authorized to change this contract plan', 'outsiders cannot add tasks');
reset role;

-- Progress only moves while the contract is active.
select pg_temp.set_claims('e1000000-0000-4000-8000-000000000002');
set local role authenticated;
select throws_ok($$select public.set_contract_task_status((select id from public.contract_tasks where title = 'Interview five dispatchers'), 'in_progress')$$,
  '23514', 'Task progress can change while the contract is active', 'progress waits for an active contract');
select lives_ok($$select public.save_contract_task('e6000000-0000-4000-8000-000000000001', 'Map the current workflow', '', 4)$$,
  'the freelancer can add a task');
reset role;

select set_config('workora.allow_contract_transition', 'on', true);
update public.contracts set status = 'active', started_at = now() where id = 'e5000000-0000-4000-8000-000000000001';
select set_config('workora.allow_contract_transition', 'off', true);

-- Task progress waits for the milestone's money to be in escrow.
select pg_temp.set_claims('e1000000-0000-4000-8000-000000000002');
set local role authenticated;
select throws_ok($$select public.set_contract_task_status((select id from public.contract_tasks where title = 'Interview five dispatchers'), 'in_progress')$$,
  '23514', 'Task progress starts once this milestone is funded', 'progress waits for funding');
reset role;
select set_config('workora.allow_milestone_transition', 'on', true);
update public.milestones set status = 'funded', funding_source = 'verified', funded_at = now() where id = 'e6000000-0000-4000-8000-000000000001';
select set_config('workora.allow_milestone_transition', 'off', true);

select pg_temp.set_claims('e1000000-0000-4000-8000-000000000002');
set local role authenticated;
select is((public.set_contract_task_status((select id from public.contract_tasks where title = 'Interview five dispatchers'), 'in_progress')).status,
  'in_progress', 'the freelancer starts a task');
select is((public.set_contract_task_status((select id from public.contract_tasks where title = 'Interview five dispatchers'), 'done')).status,
  'done', 'the freelancer completes a task');
select throws_ok($$select public.delete_contract_task((select id from public.contract_tasks where title = 'Interview five dispatchers'))$$,
  '23514', 'Completed tasks stay on the record', 'completed tasks cannot be deleted');
select throws_ok($$select public.set_contract_task_status((select id from public.contract_tasks where title = 'Map the current workflow'), 'finished')$$,
  '22023', 'Unknown task status', 'unknown statuses are rejected');
reset role;

select ok((select completed_at is not null and started_at is not null from public.contract_tasks where title = 'Interview five dispatchers'),
  'start and finish times are recorded');
select is((select count(*)::int from public.notifications
  where user_id = 'e1000000-0000-4000-8000-000000000001' and notification_type = 'contract_task_completed'
    and data ->> 'email_group' = 'contract-tasks:e5000000-0000-4000-8000-000000000001'),
  1, 'the client is told, with emails grouped per contract');
select is((select count(*)::int from public.contract_events where contract_id = 'e5000000-0000-4000-8000-000000000001' and event_type = 'task_completed'),
  1, 'completion is added to the contract activity');

-- The client removes only tasks they added.
select pg_temp.set_claims('e1000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.delete_contract_task((select id from public.contract_tasks where title = 'Map the current workflow'))$$,
  '42501', 'Only the person who added this task can remove it', 'people remove only their own tasks');
reset role;

select * from finish();
rollback;
