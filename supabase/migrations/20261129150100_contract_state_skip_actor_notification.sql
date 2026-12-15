-- Pausing, resuming, completing or cancelling a contract notified both
-- parties, including the person who just did it. The client who completed a
-- contract got "GoWorkora completed the contract …" in their own bell.
--
-- change_contract_state now notifies only the other party. When an admin
-- changes the state (dispute decisions, support), the admin is not a party,
-- so both client and freelancer are still told. Everything else in the
-- function is unchanged.
--
-- Re-runnable: create or replace only.

create or replace function public.change_contract_state(p_contract_id uuid, p_new_status text, p_reason text DEFAULT NULL::text)
returns public.contracts
language plpgsql
security definer
set search_path = ''
as $function$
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
  from (values (contract_record.client_user_id), (contract_record.freelancer_user_id)) as parties(participant)
  where participant is distinct from caller_id;
  return contract_record;
end;
$function$;

revoke all on function public.change_contract_state(uuid, text, text) from public, anon;
grant execute on function public.change_contract_state(uuid, text, text) to authenticated, service_role;
