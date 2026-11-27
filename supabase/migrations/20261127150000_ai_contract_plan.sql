-- AI contract planning: the ai-contract-plan Edge Function drafts milestones,
-- a "done means" checklist for each and the tasks behind them; the client
-- reviews the draft and applies it in one step with apply_contract_plan.
--
-- 1. milestones.acceptance_criteria: what "done" means for a milestone. It is
--    agreed with the plan, so like the other terms it locks once the
--    milestone leaves draft. The delivery check compares work against it.
-- 2. ai_requests: one row per AI call, for per-person limits and cost.
--    Only the service role reads or writes it.
-- 3. apply_contract_plan: creates the draft milestones through
--    create_contract_milestone (same checks as a manual milestone), then
--    their checklists and tasks, and tells the freelancer once.

alter table public.milestones
  add column if not exists acceptance_criteria text[] not null default '{}';
alter table public.milestones drop constraint if exists milestones_acceptance_criteria_check;
alter table public.milestones add constraint milestones_acceptance_criteria_check
  check (cardinality(acceptance_criteria) <= 10);

create or replace function public.guard_milestone_terms()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.contract_id is distinct from old.contract_id
    or new.currency is distinct from old.currency
    or (old.status <> 'draft' and (
      new.title is distinct from old.title
      or new.description is distinct from old.description
      or new.amount_minor is distinct from old.amount_minor
      or new.due_at is distinct from old.due_at
      or new.sequence is distinct from old.sequence
      or new.acceptance_criteria is distinct from old.acceptance_criteria
    )) then
    raise exception 'Funded or active milestone terms are immutable' using errcode = '42501';
  end if;
  if coalesce(current_setting('workora.allow_milestone_transition', true), '') <> 'on' and (
    new.funded_at is distinct from old.funded_at
    or new.submitted_at is distinct from old.submitted_at
    or new.approved_at is distinct from old.approved_at
    or new.released_at is distinct from old.released_at
    or new.funding_source is distinct from old.funding_source
  ) then
    raise exception 'Milestone funding and lifecycle fields are server-maintained' using errcode = '42501';
  end if;
  return new;
end;
$$;

create table if not exists public.ai_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  feature text not null check (feature in ('contract_plan', 'job_brief', 'progress_update', 'delivery_check')),
  contract_id uuid references public.contracts(id) on delete set null,
  model text not null,
  status text not null check (status in ('succeeded', 'failed', 'refused')),
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists ai_requests_user_feature_idx on public.ai_requests (user_id, feature, created_at desc);
alter table public.ai_requests enable row level security;
revoke all on public.ai_requests from anon, authenticated;
drop trigger if exists zz_guard_admin_view_session on public.ai_requests;
create trigger zz_guard_admin_view_session before insert or update or delete on public.ai_requests
  for each row execute function public.guard_admin_view_session_writes();

create or replace function public.apply_contract_plan(p_contract_id uuid, p_plan jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  contract_record public.contracts%rowtype;
  milestone_input jsonb;
  task_input jsonb;
  milestone_record public.milestones%rowtype;
  criteria text[];
  created integer := 0;
  task_sequence integer;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into contract_record from public.contracts where id = p_contract_id;
  if not found then raise exception 'Contract not found' using errcode = 'P0002'; end if;
  if caller_id <> contract_record.client_user_id then
    raise exception 'Only the contract client can apply a plan' using errcode = '42501';
  end if;
  if jsonb_typeof(p_plan -> 'milestones') <> 'array'
    or jsonb_array_length(p_plan -> 'milestones') not between 1 and 8 then
    raise exception 'A plan needs between one and eight milestones' using errcode = '22023';
  end if;

  for milestone_input in select value from jsonb_array_elements(p_plan -> 'milestones') loop
    select coalesce(array_agg(left(trim(item), 300)) filter (where length(trim(item)) >= 3), '{}')
    into criteria
    from jsonb_array_elements_text(coalesce(milestone_input -> 'done_means', '[]'::jsonb)) as item;
    if cardinality(criteria) > 10 then
      raise exception 'A milestone can have at most ten done-means items' using errcode = '22023';
    end if;
    if jsonb_array_length(coalesce(milestone_input -> 'tasks', '[]'::jsonb)) > 15 then
      raise exception 'A milestone can have at most fifteen tasks' using errcode = '22023';
    end if;

    milestone_record := public.create_contract_milestone(
      p_contract_id,
      milestone_input ->> 'title',
      left(coalesce(milestone_input ->> 'description', ''), 4000),
      (milestone_input ->> 'amount_minor')::bigint,
      nullif(milestone_input ->> 'due_at', '')::timestamptz
    );
    update public.milestones set acceptance_criteria = criteria where id = milestone_record.id;

    task_sequence := 0;
    for task_input in select value from jsonb_array_elements(coalesce(milestone_input -> 'tasks', '[]'::jsonb)) loop
      task_sequence := task_sequence + 1;
      insert into public.contract_tasks (contract_id, milestone_id, title, details, estimate_hours, sequence, created_by_user_id)
      values (
        p_contract_id, milestone_record.id, trim(task_input ->> 'title'),
        left(coalesce(trim(task_input ->> 'details'), ''), 2000),
        nullif(task_input ->> 'estimate_hours', '')::numeric,
        task_sequence, caller_id
      );
    end loop;
    created := created + 1;
  end loop;

  insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
  values (p_contract_id, caller_id, 'plan_applied', jsonb_build_object('milestones', created, 'source', 'ai_draft'));
  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (contract_record.freelancer_user_id, 'contract_plan_added', 'A delivery plan was added',
    created || ' milestones with tasks and done-means checklists. Review them before work starts.',
    '#contracts/' || p_contract_id::text,
    jsonb_build_object('contract_id', p_contract_id, 'email_group', 'contract-tasks:' || p_contract_id::text));
  return created;
end;
$$;

revoke all on function public.apply_contract_plan(uuid, jsonb) from public, anon;
grant execute on function public.apply_contract_plan(uuid, jsonb) to authenticated;
