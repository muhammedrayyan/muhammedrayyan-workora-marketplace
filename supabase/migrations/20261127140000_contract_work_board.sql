-- Contract work board: tasks under each milestone so the client can see what
-- is done, what is in progress and what is left, live.
--
-- Either party can plan tasks; only the freelancer (or an administrator)
-- moves them between to do, in progress and done. Everyone who can open the
-- contract can read them. Writes go through the functions below only.
-- When the freelancer finishes a task the client is notified; emails for one
-- contract are batched through the existing email_group mechanism.

create table if not exists public.contract_tasks (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  milestone_id uuid not null references public.milestones(id) on delete cascade,
  title text not null check (length(trim(title)) between 2 and 160),
  details text not null default '' check (length(details) <= 2000),
  status text not null default 'todo' check (status in ('todo', 'in_progress', 'done')),
  estimate_hours numeric(6, 2) check (estimate_hours is null or (estimate_hours > 0 and estimate_hours <= 1000)),
  sequence integer not null default 1,
  created_by_user_id uuid references auth.users(id) on delete set null,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists contract_tasks_contract_idx on public.contract_tasks (contract_id, milestone_id, sequence);

alter table public.contract_tasks enable row level security;

drop policy if exists contract_tasks_select_parties on public.contract_tasks;
create policy contract_tasks_select_parties on public.contract_tasks
  for select to authenticated using (public.can_access_contract(contract_id));

revoke all on public.contract_tasks from anon, authenticated;
grant select on public.contract_tasks to authenticated;

drop trigger if exists set_contract_tasks_updated_at on public.contract_tasks;
create trigger set_contract_tasks_updated_at before update on public.contract_tasks
  for each row execute function public.set_updated_at();
drop trigger if exists zz_guard_admin_view_session on public.contract_tasks;
create trigger zz_guard_admin_view_session before insert or update or delete on public.contract_tasks
  for each row execute function public.guard_admin_view_session_writes();

-- Shared checks: returns the contract and milestone after confirming the
-- caller is a party and the plan can still change.
create or replace function public.contract_task_scope(p_milestone_id uuid, p_caller uuid)
returns public.contracts
language plpgsql
security definer
set search_path = ''
as $$
declare
  milestone_record public.milestones%rowtype;
  contract_record public.contracts%rowtype;
begin
  if p_caller is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into milestone_record from public.milestones where id = p_milestone_id;
  if not found then raise exception 'Milestone not found' using errcode = 'P0002'; end if;
  select * into contract_record from public.contracts where id = milestone_record.contract_id;
  if not public.is_admin() and p_caller not in (contract_record.client_user_id, contract_record.freelancer_user_id) then
    raise exception 'Not authorized to change this contract plan' using errcode = '42501';
  end if;
  if contract_record.status not in ('pending_funding', 'active', 'paused') then
    raise exception 'This contract no longer accepts task changes' using errcode = '23514';
  end if;
  if milestone_record.status in ('released', 'refunded', 'cancelled') then
    raise exception 'This milestone is closed' using errcode = '23514';
  end if;
  return contract_record;
end;
$$;

revoke all on function public.contract_task_scope(uuid, uuid) from public, anon, authenticated;

create or replace function public.save_contract_task(
  p_milestone_id uuid,
  p_title text,
  p_details text default '',
  p_estimate_hours numeric default null,
  p_task_id uuid default null
)
returns public.contract_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  contract_record public.contracts%rowtype;
  task_record public.contract_tasks%rowtype;
  other_party uuid;
begin
  contract_record := public.contract_task_scope(p_milestone_id, caller_id);

  if p_task_id is null then
    insert into public.contract_tasks (contract_id, milestone_id, title, details, estimate_hours, sequence, created_by_user_id)
    values (
      contract_record.id, p_milestone_id, trim(p_title), coalesce(trim(p_details), ''), p_estimate_hours,
      coalesce((select max(sequence) + 1 from public.contract_tasks where milestone_id = p_milestone_id), 1),
      caller_id
    )
    returning * into task_record;

    other_party := case when caller_id = contract_record.client_user_id then contract_record.freelancer_user_id
      when caller_id = contract_record.freelancer_user_id then contract_record.client_user_id end;
    if other_party is not null then
      insert into public.notifications (user_id, notification_type, title, body, action_url, data)
      values (other_party, 'contract_task_added', 'Task added to the plan', task_record.title,
        '#contracts/' || contract_record.id::text,
        jsonb_build_object('contract_id', contract_record.id, 'milestone_id', p_milestone_id, 'task_id', task_record.id,
          'email_group', 'contract-tasks:' || contract_record.id::text));
    end if;
  else
    update public.contract_tasks
    set title = trim(p_title), details = coalesce(trim(p_details), ''), estimate_hours = p_estimate_hours
    where id = p_task_id and milestone_id = p_milestone_id
    returning * into task_record;
    if not found then raise exception 'Task not found' using errcode = 'P0002'; end if;
  end if;
  return task_record;
end;
$$;

create or replace function public.set_contract_task_status(p_task_id uuid, p_status text)
returns public.contract_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  task_record public.contract_tasks%rowtype;
  contract_record public.contracts%rowtype;
  milestone_title text;
begin
  select * into task_record from public.contract_tasks where id = p_task_id for update;
  if not found then raise exception 'Task not found' using errcode = 'P0002'; end if;
  contract_record := public.contract_task_scope(task_record.milestone_id, caller_id);
  if not public.is_admin() and caller_id <> contract_record.freelancer_user_id then
    raise exception 'Only the freelancer updates task progress' using errcode = '42501';
  end if;
  if p_status not in ('todo', 'in_progress', 'done') then
    raise exception 'Unknown task status' using errcode = '22023';
  end if;
  if contract_record.status <> 'active' then
    raise exception 'Task progress can change while the contract is active' using errcode = '23514';
  end if;
  -- Work starts once the milestone's money is in escrow.
  if not exists (
    select 1 from public.milestones
    where id = task_record.milestone_id and status in ('funded', 'in_progress', 'revision_requested', 'submitted')
  ) then
    raise exception 'Task progress starts once this milestone is funded' using errcode = '23514';
  end if;
  if p_status = task_record.status then return task_record; end if;

  update public.contract_tasks
  set status = p_status,
      started_at = case when p_status = 'in_progress' then coalesce(started_at, now()) else started_at end,
      completed_at = case when p_status = 'done' then now() else null end
  where id = p_task_id
  returning * into task_record;

  if p_status = 'done' then
    select title into milestone_title from public.milestones where id = task_record.milestone_id;
    insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
    values (contract_record.id, caller_id, 'task_completed',
      jsonb_build_object('task_id', task_record.id, 'milestone_id', task_record.milestone_id, 'reason', task_record.title));
    insert into public.notifications (user_id, notification_type, title, body, action_url, data)
    values (contract_record.client_user_id, 'contract_task_completed', 'Task completed',
      task_record.title || ' · ' || coalesce(milestone_title, 'milestone'),
      '#contracts/' || contract_record.id::text,
      jsonb_build_object('contract_id', contract_record.id, 'milestone_id', task_record.milestone_id, 'task_id', task_record.id,
        'email_group', 'contract-tasks:' || contract_record.id::text));
  end if;
  return task_record;
end;
$$;

create or replace function public.delete_contract_task(p_task_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  task_record public.contract_tasks%rowtype;
begin
  select * into task_record from public.contract_tasks where id = p_task_id for update;
  if not found then raise exception 'Task not found' using errcode = 'P0002'; end if;
  perform public.contract_task_scope(task_record.milestone_id, caller_id);
  if task_record.status = 'done' then
    raise exception 'Completed tasks stay on the record' using errcode = '23514';
  end if;
  if not public.is_admin() and task_record.created_by_user_id is distinct from caller_id then
    raise exception 'Only the person who added this task can remove it' using errcode = '42501';
  end if;
  delete from public.contract_tasks where id = p_task_id;
end;
$$;

revoke all on function public.save_contract_task(uuid, text, text, numeric, uuid) from public, anon;
revoke all on function public.set_contract_task_status(uuid, text) from public, anon;
revoke all on function public.delete_contract_task(uuid) from public, anon;
grant execute on function public.save_contract_task(uuid, text, text, numeric, uuid) to authenticated;
grant execute on function public.set_contract_task_status(uuid, text) to authenticated;
grant execute on function public.delete_contract_task(uuid) to authenticated;

-- The contract page subscribes to its own tasks so the board moves live.
-- Realtime applies the select policy above, so only parties receive changes.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'contract_tasks'
    ) then
    alter publication supabase_realtime add table public.contract_tasks;
  end if;
end;
$$;
