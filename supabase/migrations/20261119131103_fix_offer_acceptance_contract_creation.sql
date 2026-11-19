-- Make a freelancer's offer acceptance create a working contract.
--
-- 20261026120000_job_proposal_hiring_flow moved contract creation into
-- respond_to_proposal_offer, which the freelancer calls from the browser, so
-- create_contract_atomically now runs with the freelancer's auth.uid(). Two
-- older triggers assumed the client was the caller:
--
-- 1. The company write-access trigger from
--    20260823150000_client_company_role_boundaries rejects every job UPDATE by
--    a caller who cannot manage the job, so accepting an offer always failed
--    with "Your company role cannot modify this job" when marking the job
--    filled, and no contract was created.
-- 2. The contract conversation trigger from
--    20260730210000_client_initiated_messaging_workflows only opened the
--    private contract conversation when the client inserted the contract, so
--    a contract created by offer acceptance had no conversation.
--
-- 1. The trigger now lets exactly one change through for such a caller: the
-- atomic fill transition (published/paused -> filled, only status and
-- updated_at changed) while create_contract_atomically holds the
-- transaction-local workora.allow_job_fill flag. guard_job_ownership_and_transition
-- still enforces the legal transition and the flag. All other behaviour is
-- unchanged from 20260823150000.

create or replace function public.enforce_job_company_write_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  caller_role text;
begin
  -- Trusted maintenance and service-role workflows do not carry an end-user
  -- JWT. Their authorization is handled by the invoking server process.
  if caller_id is null then
    return new;
  end if;

  caller_role := public.current_user_role();
  if public.current_active_user() is null or caller_role is null then
    raise exception 'A verified active account is required'
      using errcode = '42501';
  end if;

  if public.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if caller_role <> 'client' or new.client_user_id <> caller_id then
      raise exception 'Only the active client may create this job'
        using errcode = '42501';
    end if;

    if new.company_id is not null
       and not (
         exists (
           select 1
           from public.companies as company
           where company.id = new.company_id
             and company.owner_user_id = caller_id
         )
         or public.is_company_member(
           new.company_id,
           array['owner', 'admin', 'hiring_manager']::text[]
         )
       ) then
      raise exception 'Your company role cannot create jobs'
        using errcode = '42501';
    end if;
  elsif not public.can_manage_job(old.id) then
    if coalesce(current_setting('workora.allow_job_fill', true), '') = 'on'
       and old.status in ('published', 'paused')
       and new.status = 'filled'
       and (to_jsonb(new) - 'status' - 'updated_at')
         = (to_jsonb(old) - 'status' - 'updated_at') then
      return new;
    end if;
    raise exception 'Your company role cannot modify this job'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_job_company_write_access() from public, anon, authenticated;
grant all on function public.enforce_job_company_write_access() to service_role;

-- 2. Open the contract conversation when either contract party creates the
--    contract (the client through older flows, the freelancer by accepting an
--    offer). Calls without an end-user JWT, or by anyone else, still skip it.
create or replace function public.create_contract_offer_conversation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  conversation_id uuid;
begin
  if auth.uid() is null
     or auth.uid() not in (new.client_user_id, new.freelancer_user_id) then
    return new;
  end if;

  conversation_id := public.ensure_contract_conversation(new.id);

  insert into public.messages (
    conversation_id,
    sender_user_id,
    body,
    message_type,
    client_generated_id
  )
  values (
    conversation_id,
    -- The creating party authors the system notice; the message abuse-limit
    -- trigger requires sender_user_id = auth.uid().
    auth.uid(),
    'Contract offer created for “' || new.title
      || '”. Review the contract details before work begins.',
    'system',
    gen_random_uuid()
  );

  update public.conversations
  set last_message_at = now(),
      updated_at = now()
  where id = conversation_id;

  return new;
end;
$$;

revoke all on function public.create_contract_offer_conversation()
  from public, anon, authenticated;
