-- A dispute puts the contract on hold (Upwork behaviour).
--
-- While any dispute on a contract is in an active state (opened, awaiting a
-- party, under review) the contract is moved to `disputed`. Milestone
-- funding, release, submission and approval are blocked in the database;
-- messaging is unaffected. When the last active dispute is resolved or
-- cancelled the contract returns to the state it had before the hold, or to
-- the outcome an administrator chose (completed / cancelled).

alter table public.contracts
  add column if not exists dispute_hold_previous_status text
  check (dispute_hold_previous_status is null or dispute_hold_previous_status in ('active', 'paused'));

comment on column public.contracts.dispute_hold_previous_status is
  'Status the contract had before an open dispute put it on hold; restored when the last active dispute ends.';

create or replace function public.dispute_status_holds_contract(p_status text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_status, '') in ('opened', 'awaiting_client', 'awaiting_freelancer', 'under_review')
$$;

revoke all on function public.dispute_status_holds_contract(text) from public, anon, authenticated;

-- Keeps the contract hold in step with dispute status, for every write path
-- (participant RPC, admin RPC, or a direct admin update allowed by RLS).
create or replace function public.sync_contract_dispute_hold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  contract_record public.contracts%rowtype;
  now_holding boolean := public.dispute_status_holds_contract(new.status);
  was_holding boolean := tg_op = 'UPDATE' and public.dispute_status_holds_contract(old.status);
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;

  select * into contract_record from public.contracts where id = new.contract_id for update;
  if not found then
    return new;
  end if;

  if now_holding and not was_holding then
    if contract_record.status in ('active', 'paused') then
      perform set_config('workora.allow_contract_transition', 'on', true);
      update public.contracts
      set status = 'disputed',
          dispute_hold_previous_status = contract_record.status,
          updated_at = now()
      where id = contract_record.id;
      insert into public.contract_events (contract_id, actor_user_id, event_type, from_status, to_status, metadata)
      values (contract_record.id, auth.uid(), 'contract_dispute_hold', contract_record.status, 'disputed',
        jsonb_build_object('dispute_id', new.id));
    end if;
    return new;
  end if;

  if was_holding and not now_holding
    and contract_record.status = 'disputed'
    and contract_record.dispute_hold_previous_status is not null
    and not exists (
      select 1 from public.disputes other
      where other.contract_id = new.contract_id
        and other.id <> new.id
        and public.dispute_status_holds_contract(other.status)
    )
  then
    -- admin_transition_dispute applies a completed/cancelled outcome itself.
    if coalesce(current_setting('workora.dispute_outcome_pending', true), '') = 'on' then
      return new;
    end if;
    perform set_config('workora.allow_contract_transition', 'on', true);
    update public.contracts
    set status = contract_record.dispute_hold_previous_status,
        dispute_hold_previous_status = null,
        updated_at = now()
    where id = contract_record.id;
    insert into public.contract_events (contract_id, actor_user_id, event_type, from_status, to_status, metadata)
    values (contract_record.id, auth.uid(), 'contract_dispute_hold_released', 'disputed',
      contract_record.dispute_hold_previous_status, jsonb_build_object('dispute_id', new.id, 'dispute_status', new.status));
    insert into public.notifications (user_id, notification_type, title, body, action_url, data)
    select participant, 'contract_resumed', 'Contract hold lifted', contract_record.title,
      '#contracts/' || contract_record.id::text,
      jsonb_build_object('contract_id', contract_record.id, 'status', contract_record.dispute_hold_previous_status)
    from unnest(array[contract_record.client_user_id, contract_record.freelancer_user_id]) as participant
    where participant is not null;
  end if;
  return new;
end;
$$;

revoke all on function public.sync_contract_dispute_hold() from public, anon, authenticated;

drop trigger if exists disputes_sync_contract_hold on public.disputes;
create trigger disputes_sync_contract_hold
after insert or update of status on public.disputes
for each row
execute function public.sync_contract_dispute_hold();

-- Participant-driven milestone progress is frozen while the contract is held.
-- Settlement of payments already in flight at Stripe (webhook-driven funded /
-- released) is allowed; new funding and release requests are blocked below.
create or replace function public.guard_milestone_dispute_hold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status
    and new.status in ('awaiting_funding', 'in_progress', 'submitted', 'revision_requested', 'approved', 'cancelled')
    and exists (select 1 from public.contracts c where c.id = new.contract_id and c.status = 'disputed')
    and not public.is_admin()
  then
    raise exception 'This contract is on hold while a dispute is open' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_milestone_dispute_hold() from public, anon, authenticated;

drop trigger if exists milestones_guard_dispute_hold on public.milestones;
create trigger milestones_guard_dispute_hold
before update of status on public.milestones
for each row
execute function public.guard_milestone_dispute_hold();

create or replace function public.guard_payment_dispute_hold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.contract_id is not null
    and new.transaction_type in ('funding', 'release')
    and exists (select 1 from public.contracts c where c.id = new.contract_id and c.status = 'disputed')
  then
    raise exception 'This contract is on hold while a dispute is open' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_payment_dispute_hold() from public, anon, authenticated;

drop trigger if exists payment_transactions_guard_dispute_hold on public.payment_transactions;
create trigger payment_transactions_guard_dispute_hold
before insert on public.payment_transactions
for each row
execute function public.guard_payment_dispute_hold();

-- Opening a dispute now tells the other party the contract is on hold.
create or replace function public.open_contract_dispute(p_contract_id uuid, p_milestone_id uuid, p_category text, p_description text, p_financial_references jsonb default '{}'::jsonb)
returns public.disputes
language plpgsql
security definer
set search_path = ''
as $$
declare caller_id uuid := auth.uid(); contract_record public.contracts%rowtype; dispute_record public.disputes%rowtype;
begin
  if caller_id is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if length(trim(coalesce(p_category, ''))) not between 3 and 100 then raise exception 'Choose a valid dispute category' using errcode = '22023'; end if;
  if length(trim(coalesce(p_description, ''))) not between 30 and 10000 then raise exception 'Dispute details must be between 30 and 10000 characters' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_financial_references, '{}'::jsonb)) <> 'object' then raise exception 'Financial references must be an object' using errcode = '22023'; end if;
  select * into contract_record from public.contracts where id = p_contract_id;
  if not found or caller_id not in (contract_record.client_user_id, contract_record.freelancer_user_id) then raise exception 'Not authorized to dispute this contract' using errcode = '42501'; end if;
  if contract_record.status not in ('active', 'paused', 'disputed') then raise exception 'This contract is not eligible for a dispute' using errcode = '23514'; end if;
  if p_milestone_id is not null and not exists (select 1 from public.milestones where id = p_milestone_id and contract_id = p_contract_id) then raise exception 'Milestone does not belong to this contract' using errcode = '23514'; end if;
  if exists (select 1 from public.disputes where contract_id = p_contract_id and coalesce(milestone_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_milestone_id, '00000000-0000-0000-0000-000000000000'::uuid) and status not in ('closed', 'cancelled')) then
    raise exception 'An active dispute already exists for this item' using errcode = '23505';
  end if;
  insert into public.disputes (contract_id, milestone_id, opened_by_user_id, category, reason, status, financial_references)
  values (p_contract_id, p_milestone_id, caller_id, trim(p_category), trim(p_description), 'opened', coalesce(p_financial_references, '{}'::jsonb))
  returning * into dispute_record;
  insert into public.dispute_events (dispute_id, actor_user_id, event_type, to_status, public_note)
  values (dispute_record.id, caller_id, 'dispute_opened', 'opened', 'Dispute opened by a contract participant. The contract is on hold until the dispute is resolved.');
  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (
    (case when caller_id = contract_record.client_user_id then contract_record.freelancer_user_id else contract_record.client_user_id end),
    'dispute_update', 'A contract dispute was opened',
    'The contract is on hold while GoWorkora reviews the dispute. Messaging stays available.',
    '#disputes/' || dispute_record.id::text, jsonb_build_object('dispute_id', dispute_record.id, 'contract_id', p_contract_id)
  );
  return dispute_record;
end;
$$;

revoke all on function public.open_contract_dispute(uuid, uuid, text, text, jsonb) from public, anon;
grant execute on function public.open_contract_dispute(uuid, uuid, text, text, jsonb) to authenticated;

-- Admin dispute transitions can now set the contract outcome in the same step.
drop function if exists public.admin_transition_dispute(uuid, text, text, text, text);
drop function if exists public.admin_transition_dispute(uuid, text, text, text, text, text);

create function public.admin_transition_dispute(
  p_dispute_id uuid,
  p_new_status text,
  p_public_note text,
  p_internal_note text,
  p_resolution_action text default null,
  p_contract_outcome text default null
)
returns public.disputes
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row public.disputes%rowtype;
  after_row public.disputes%rowtype;
  allowed boolean;
  -- 'restore' (the default) lifts the hold back to the pre-dispute status.
  outcome text := nullif(nullif(trim(coalesce(p_contract_outcome, '')), ''), 'restore');
  contract_record public.contracts%rowtype;
begin
  perform public.require_admin_permission('trust.manage', true);
  if length(trim(coalesce(p_internal_note, ''))) < 10 then
    raise exception 'An internal resolution reason is required' using errcode = '22023';
  end if;
  select * into before_row from public.disputes where id = p_dispute_id for update;
  if not found then raise exception 'Dispute not found' using errcode = 'P0002'; end if;
  allowed := case before_row.status
    when 'opened' then p_new_status in ('awaiting_client','awaiting_freelancer','under_review','cancelled')
    when 'awaiting_client' then p_new_status in ('awaiting_freelancer','under_review','cancelled')
    when 'awaiting_freelancer' then p_new_status in ('awaiting_client','under_review','cancelled')
    when 'under_review' then p_new_status in ('awaiting_client','awaiting_freelancer','resolved_client','resolved_freelancer','resolved_split','cancelled')
    when 'resolved_client' then p_new_status in ('closed','under_review')
    when 'resolved_freelancer' then p_new_status in ('closed','under_review')
    when 'resolved_split' then p_new_status in ('closed','under_review')
    else false end;
  if not allowed then
    raise exception 'Invalid dispute transition: % -> %', before_row.status, p_new_status
      using errcode = '23514';
  end if;

  if outcome is not null then
    if outcome not in ('active', 'completed', 'cancelled') then
      raise exception 'Choose a valid contract outcome' using errcode = '22023';
    end if;
    if not (public.dispute_status_holds_contract(before_row.status)
      and not public.dispute_status_holds_contract(p_new_status)) then
      raise exception 'A contract outcome can only be set when the dispute is resolved or cancelled' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.disputes other
      where other.contract_id = before_row.contract_id and other.id <> before_row.id
        and public.dispute_status_holds_contract(other.status)
    ) then
      raise exception 'Another dispute on this contract is still open, so the contract stays on hold' using errcode = '23514';
    end if;
  end if;

  if outcome in ('completed', 'cancelled') then
    perform set_config('workora.dispute_outcome_pending', 'on', true);
  end if;

  update public.disputes
  set status = p_new_status,
      resolution_notes = case when p_new_status like 'resolved_%' then trim(p_public_note) else resolution_notes end,
      resolution_action = case when p_new_status like 'resolved_%'
        then nullif(trim(coalesce(p_resolution_action, '')), '') else resolution_action end,
      resolved_by_user_id = case when p_new_status like 'resolved_%' or p_new_status = 'closed'
        then auth.uid() else resolved_by_user_id end,
      resolved_at = case when p_new_status like 'resolved_%' or p_new_status = 'closed'
        then coalesce(resolved_at, now()) else resolved_at end,
      closed_at = case when p_new_status = 'closed' then now() else closed_at end,
      updated_at = now()
  where id = p_dispute_id
  returning * into after_row;

  perform set_config('workora.dispute_outcome_pending', 'off', true);

  -- An explicit 'active' outcome resumes a contract that was paused before the hold.
  if outcome = 'active' then
    select * into contract_record from public.contracts where id = before_row.contract_id;
    if contract_record.status = 'paused' then
      perform public.change_contract_state(before_row.contract_id, 'active',
        'Dispute outcome: ' || left(trim(p_internal_note), 400));
    end if;
  end if;

  if outcome in ('completed', 'cancelled') then
    select * into contract_record from public.contracts where id = before_row.contract_id;
    if contract_record.status = 'disputed' then
      perform public.change_contract_state(before_row.contract_id, outcome,
        'Dispute outcome: ' || left(trim(p_internal_note), 400));
    end if;
  end if;

  insert into public.dispute_events (
    dispute_id, actor_user_id, event_type, from_status, to_status,
    public_note, internal_note, metadata
  ) values (
    p_dispute_id, auth.uid(), 'status_changed', before_row.status, p_new_status,
    left(coalesce(p_public_note, ''), 2000), trim(p_internal_note),
    jsonb_build_object('resolution_action', p_resolution_action, 'contract_outcome', coalesce(outcome, 'restore'))
  );
  perform public.append_admin_action(
    'dispute.status_changed', 'disputes', p_dispute_id, null,
    p_internal_note, to_jsonb(before_row), to_jsonb(after_row),
    jsonb_build_object('public_note', left(coalesce(p_public_note, ''), 2000),
      'contract_outcome', coalesce(outcome, 'restore'))
  );
  return after_row;
end;
$$;

revoke all on function public.admin_transition_dispute(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_transition_dispute(uuid, text, text, text, text, text) to authenticated;

-- Contract transitions: participants can no longer put a contract on hold
-- without opening a dispute, and an admin cannot lift a hold while a dispute
-- is still open.
create or replace function public.change_contract_state(p_contract_id uuid, p_new_status text, p_reason text default null)
returns public.contracts
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  contract_record public.contracts%rowtype;
  caller_is_admin boolean;
  previous_status text;
  event_name text;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into contract_record from public.contracts where id = p_contract_id for update;
  if not found then raise exception 'Contract not found' using errcode = 'P0002'; end if;
  caller_is_admin := public.is_admin();
  previous_status := contract_record.status;
  if not caller_is_admin and caller_id not in (contract_record.client_user_id, contract_record.freelancer_user_id) then
    raise exception 'Not authorized to change this contract' using errcode = '42501';
  end if;

  if previous_status = 'pending_funding' and p_new_status = 'active' then
    raise exception 'Use a trusted funding integration or the explicit test activation action' using errcode = '42501';
  end if;
  if p_new_status = 'disputed' and not caller_is_admin then
    raise exception 'Open a dispute to put this contract on hold' using errcode = '42501';
  end if;
  if not (
    (previous_status = 'pending_funding' and p_new_status = 'cancelled' and (caller_is_admin or caller_id = contract_record.client_user_id))
    or (previous_status = 'active' and p_new_status in ('paused', 'disputed'))
    or (previous_status = 'active' and p_new_status in ('completed', 'cancelled') and (caller_is_admin or caller_id = contract_record.client_user_id))
    or (previous_status = 'paused' and p_new_status in ('active', 'disputed'))
    or (previous_status = 'paused' and p_new_status in ('completed', 'cancelled') and (caller_is_admin or caller_id = contract_record.client_user_id))
    or (previous_status = 'disputed' and p_new_status in ('active', 'completed', 'cancelled') and caller_is_admin)
  ) then
    raise exception 'Invalid contract transition: % -> %', previous_status, p_new_status using errcode = '23514';
  end if;
  if previous_status = 'disputed' and exists (
    select 1 from public.disputes d
    where d.contract_id = p_contract_id and public.dispute_status_holds_contract(d.status)
  ) then
    raise exception 'Resolve or cancel the open dispute before changing this contract' using errcode = '23514';
  end if;
  if p_new_status = 'completed' and exists (
    select 1 from public.milestones m
    where m.contract_id = p_contract_id
      and m.status not in ('approved', 'released', 'refunded', 'cancelled')
  ) then
    raise exception 'All milestones must be approved or otherwise resolved before completion' using errcode = '23514';
  end if;
  if p_new_status = 'cancelled' and not caller_is_admin and exists (
    select 1 from public.milestones m
    where m.contract_id = p_contract_id
      and m.status in ('funded', 'in_progress', 'submitted', 'approved', 'released', 'disputed')
  ) then
    raise exception 'This contract has committed milestone activity and cannot be cancelled directly' using errcode = '23514';
  end if;
  if p_new_status in ('cancelled', 'disputed') and length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'A short reason is required for this contract action' using errcode = '23514';
  end if;

  event_name := case p_new_status
    when 'paused' then 'contract_paused'
    when 'active' then 'contract_resumed'
    when 'completed' then 'contract_completed'
    when 'cancelled' then 'contract_cancelled'
    when 'disputed' then 'contract_disputed'
    else 'contract_status_changed'
  end;

  perform set_config('workora.allow_contract_transition', 'on', true);
  update public.contracts
  set status = p_new_status,
      started_at = case when p_new_status = 'active' and started_at is null then now() else started_at end,
      completed_at = case when p_new_status = 'completed' then now() else completed_at end,
      dispute_hold_previous_status = case when p_new_status = 'disputed' then dispute_hold_previous_status else null end,
      updated_at = now()
  where id = p_contract_id
  returning * into contract_record;

  if p_new_status = 'completed' then
    perform set_config('workora.allow_freelancer_system_update', 'on', true);
    update public.freelancer_profiles
    set completed_contracts_count = completed_contracts_count + 1,
        updated_at = now()
    where user_id = contract_record.freelancer_user_id;
  end if;

  insert into public.contract_events (contract_id, actor_user_id, event_type, from_status, to_status, metadata)
  values (p_contract_id, caller_id, event_name, previous_status, p_new_status,
    jsonb_build_object('reason', left(coalesce(p_reason, ''), 500)));
  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, new_values, context)
  values (caller_id, 'contract.status_change', 'contracts', p_contract_id,
    jsonb_build_object('status', p_new_status), jsonb_build_object('reason', left(coalesce(p_reason, ''), 500)));
  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  select participant, event_name, 'Contract ' || replace(p_new_status, '_', ' '), contract_record.title,
    '#contracts/' || p_contract_id::text,
    jsonb_build_object('contract_id', p_contract_id, 'status', p_new_status)
  from (values (contract_record.client_user_id), (contract_record.freelancer_user_id)) as parties(participant);
  return contract_record;
end;
$$;

revoke all on function public.change_contract_state(uuid, text, text) from public, anon;
grant execute on function public.change_contract_state(uuid, text, text) to authenticated;

-- Put contracts that already have an open dispute on hold.
do $$
declare
  held record;
begin
  perform set_config('workora.allow_contract_transition', 'on', true);
  for held in
    select c.id, c.status
    from public.contracts c
    where c.status in ('active', 'paused')
      and exists (
        select 1 from public.disputes d
        where d.contract_id = c.id and public.dispute_status_holds_contract(d.status)
      )
  loop
    update public.contracts
    set status = 'disputed', dispute_hold_previous_status = held.status, updated_at = now()
    where id = held.id;
    insert into public.contract_events (contract_id, event_type, from_status, to_status, metadata)
    values (held.id, 'contract_dispute_hold', held.status, 'disputed', jsonb_build_object('backfill', true));
  end loop;
  perform set_config('workora.allow_contract_transition', 'off', true);
end;
$$;
