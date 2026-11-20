-- Administrator job and contract moderation from the control center.
--
-- admin_resource_action updated jobs.moderation_status / jobs.status and
-- contracts.status directly, but the guard triggers on those tables only allow
-- such changes inside a protected workflow (workora.allow_admin_moderation,
-- workora.allow_job_transition, workora.allow_contract_transition). Every
-- Hide, Restore, Pause and Close on a job, and Pause/Resume on a contract,
-- therefore failed with 42501. This redefinition opts in to those flags for
-- the duration of the update, records who moderated a job and why, and logs
-- administrator contract changes to the contract's append-only activity.
-- Authorization is unchanged: require_admin_permission(..., true) still runs
-- first in every branch.

create or replace function public.admin_resource_action(p_resource text, p_resource_id uuid, p_action text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare before_value jsonb; after_value jsonb; affected_rows integer := 0;
begin
  if p_resource = 'company' then
    perform public.require_admin_permission('companies.manage', true);
    select to_jsonb(company) into before_value from public.companies company where id = p_resource_id for update;
    if before_value is null then raise exception 'Company was not found' using errcode = 'P0002'; end if;
    if p_action not in ('verify','reject','reset_verification') then raise exception 'Invalid company action' using errcode = '22023'; end if;
    update public.companies set verification_status = case p_action
      when 'verify' then 'verified' when 'reject' then 'rejected' else 'unverified' end,
      updated_at = now()
    where id = p_resource_id
      and verification_status is distinct from case p_action
        when 'verify' then 'verified' when 'reject' then 'rejected' else 'unverified' end;
  elsif p_resource = 'job' then
    perform public.require_admin_permission('marketplace.moderate', true);
    select to_jsonb(job) into before_value from public.jobs job where id = p_resource_id for update;
    if before_value is null then raise exception 'Job was not found' using errcode = 'P0002'; end if;
    if p_action not in ('hide','restore','pause','close') then raise exception 'Invalid job action' using errcode = '22023'; end if;
    -- The job guard triggers only accept moderation and status changes made inside a
    -- protected workflow; this function is that workflow, so it must say so.
    perform set_config('workora.allow_admin_moderation', 'on', true);
    perform set_config('workora.allow_job_transition', 'on', true);
    update public.jobs set
      moderation_status = case when p_action = 'hide' then 'hidden' when p_action = 'restore' then 'visible' else moderation_status end,
      moderation_reason = case when p_action = 'hide' then p_reason when p_action = 'restore' then null else moderation_reason end,
      moderated_at = case when p_action in ('hide','restore') then now() else moderated_at end,
      moderated_by_user_id = case when p_action in ('hide','restore') then auth.uid() else moderated_by_user_id end,
      status = case when p_action = 'pause' and status = 'published' then 'paused'
        when p_action = 'close' and status in ('published','paused') then 'closed' else status end,
      updated_at = now()
    where id = p_resource_id and (
      (p_action = 'hide' and moderation_status <> 'hidden')
      or (p_action = 'restore' and moderation_status <> 'visible')
      or (p_action = 'pause' and status = 'published')
      or (p_action = 'close' and status in ('published','paused'))
    );
  elsif p_resource = 'contract' then
    perform public.require_admin_permission('marketplace.moderate', true);
    select to_jsonb(contract) into before_value from public.contracts contract where id = p_resource_id for update;
    if before_value is null then raise exception 'Contract was not found' using errcode = 'P0002'; end if;
    perform set_config('workora.allow_contract_transition', 'on', true);
    if p_action = 'pause' then
      update public.contracts set status = 'paused', updated_at = now()
      where id = p_resource_id and status = 'active';
    elsif p_action = 'resume' then
      update public.contracts set status = 'active', updated_at = now()
      where id = p_resource_id and status = 'paused';
    else raise exception 'Invalid contract action' using errcode = '22023'; end if;
  elsif p_resource = 'work-diary' then
    perform public.require_admin_permission('marketplace.moderate', true);
    select to_jsonb(diary) into before_value from public.work_diary_entries diary where id = p_resource_id for update;
    if p_action <> 'void' then raise exception 'Invalid work diary action' using errcode = '22023'; end if;
    update public.work_diary_entries set status = 'void', updated_at = now()
    where id = p_resource_id and status <> 'void';
  elsif p_resource = 'message-report' then
    perform public.require_admin_permission('communications.report_manage', true);
    select to_jsonb(report) into before_value from public.message_reports report where id = p_resource_id for update;
    if p_action not in ('reviewing','resolved','dismissed') then raise exception 'Invalid message report action' using errcode = '22023'; end if;
    update public.message_reports set status = p_action,
      reviewed_at = case when p_action in ('resolved','dismissed') then now() else reviewed_at end,
      reviewed_by_user_id = auth.uid()
    where id = p_resource_id and status <> p_action;
  elsif p_resource = 'support' then
    perform public.require_admin_permission('support.manage', true);
    select to_jsonb(request) into before_value from public.support_requests request where id = p_resource_id for update;
    if p_action not in ('assign','in_progress','waiting_for_user','resolved','closed') then raise exception 'Invalid support action' using errcode = '22023'; end if;
    update public.support_requests set
      status = case when p_action = 'assign' then 'in_progress' else p_action end,
      assigned_admin_user_id = case when p_action = 'assign' then auth.uid() else assigned_admin_user_id end,
      updated_at = now()
    where id = p_resource_id and (
      (p_action = 'assign' and (assigned_admin_user_id is distinct from auth.uid() or status <> 'in_progress'))
      or (p_action <> 'assign' and status <> p_action)
    );
  elsif p_resource = 'content' then
    perform public.require_admin_permission('content.manage', true);
    select to_jsonb(skill) into before_value from public.skills skill where id = p_resource_id for update;
    if p_action not in ('activate','deactivate') then raise exception 'Invalid content action' using errcode = '22023'; end if;
    update public.skills set is_active = (p_action = 'activate'), updated_at = now()
    where id = p_resource_id and is_active is distinct from (p_action = 'activate');
  else
    raise exception 'Unsupported administrator resource action' using errcode = '22023';
  end if;
  if before_value is null then raise exception 'Resource was not found' using errcode = 'P0002'; end if;
  get diagnostics affected_rows = row_count;
  if affected_rows <> 1 then
    raise exception 'The requested action is not valid for the resource current state'
      using errcode = '23514';
  end if;
  after_value := case p_resource
    when 'company' then (select to_jsonb(company) from public.companies company where id = p_resource_id)
    when 'job' then (select to_jsonb(job) from public.jobs job where id = p_resource_id)
    when 'contract' then (select to_jsonb(contract) from public.contracts contract where id = p_resource_id)
    when 'work-diary' then (select to_jsonb(diary) from public.work_diary_entries diary where id = p_resource_id)
    when 'message-report' then (select to_jsonb(report) from public.message_reports report where id = p_resource_id)
    when 'support' then (select to_jsonb(request) from public.support_requests request where id = p_resource_id)
    when 'content' then (select to_jsonb(skill) from public.skills skill where id = p_resource_id)
  end;
  perform set_config('workora.allow_admin_moderation', 'off', true);
  perform set_config('workora.allow_job_transition', 'off', true);
  perform set_config('workora.allow_contract_transition', 'off', true);
  if p_resource = 'contract' then
    insert into public.contract_events (contract_id, actor_user_id, event_type, from_status, to_status, metadata)
    values (p_resource_id, auth.uid(), 'contract_admin_' || p_action, before_value ->> 'status', after_value ->> 'status',
      jsonb_build_object('reason', p_reason, 'source', 'administrator'));
  end if;
  perform public.append_admin_action(p_resource || '.' || p_action,
    replace(p_resource, '-', '_'), p_resource_id, null, p_reason,
    before_value, after_value);
  return after_value;
end;
$function$;
