-- Accepting an offer continues the existing proposal conversation (Upwork
-- behaviour) instead of opening a second thread. The proposal conversation is
-- linked to the contract and becomes its contract conversation, so earlier
-- messages stay in one place. When no proposal conversation exists, a new
-- contract conversation is created as before.

create or replace function public.ensure_contract_conversation(p_contract_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  contract_record public.contracts%rowtype;
  conversation_id uuid;
begin
  select * into contract_record from public.contracts where id = p_contract_id;
  if not found then
    raise exception 'Contract not found' using errcode = 'P0002';
  end if;

  if not public.is_active_workora_user(contract_record.client_user_id)
    or not public.is_active_workora_user(contract_record.freelancer_user_id) then
    raise exception 'A conversation participant is unavailable' using errcode = '42501';
  end if;

  select conversation.id into conversation_id
  from public.conversations as conversation
  where conversation.contract_id = p_contract_id
    and conversation.conversation_type = 'contract';

  -- Continue the proposal thread when one exists and is not linked elsewhere.
  if conversation_id is null and contract_record.proposal_id is not null then
    update public.conversations as conversation
    set contract_id = p_contract_id,
        conversation_type = 'contract',
        status = 'active',
        updated_at = now()
    where conversation.id = (
      select candidate.id from public.conversations as candidate
      where candidate.proposal_id = contract_record.proposal_id
        and candidate.conversation_type in ('job', 'contract')
        and (candidate.contract_id is null or candidate.contract_id = p_contract_id)
      order by candidate.created_at
      limit 1
      for update
    )
    returning conversation.id into conversation_id;
  end if;

  if conversation_id is null then
    begin
      insert into public.conversations (
        created_by_user_id, job_id, contract_id, proposal_id, subject, conversation_type
      )
      values (
        contract_record.client_user_id, contract_record.job_id, p_contract_id,
        case when contract_record.proposal_id is not null and not exists (
          select 1 from public.conversations c where c.proposal_id = contract_record.proposal_id
        ) then contract_record.proposal_id else null end,
        contract_record.title, 'contract'
      )
      returning id into conversation_id;
    exception when unique_violation then
      select conversation.id into conversation_id
      from public.conversations as conversation
      where conversation.contract_id = p_contract_id
        and conversation.conversation_type = 'contract';
    end;
  end if;

  insert into public.conversation_members (conversation_id, user_id, member_role)
  values
    (conversation_id, contract_record.client_user_id, 'owner'),
    (conversation_id, contract_record.freelancer_user_id, 'member')
  on conflict on constraint conversation_members_pkey do update
  set left_at = null,
      member_role = excluded.member_role;

  return conversation_id;
end;
$$;

revoke all on function public.ensure_contract_conversation(uuid) from public, anon, authenticated;

create or replace function public.create_contract_offer_conversation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  thread_id uuid;
  continued boolean;
begin
  if auth.uid() is null
     or auth.uid() not in (new.client_user_id, new.freelancer_user_id) then
    return new;
  end if;

  thread_id := public.ensure_contract_conversation(new.id);
  select exists (
    select 1 from public.messages m
    where m.conversation_id = thread_id
  ) into continued;

  insert into public.messages (conversation_id, sender_user_id, body, message_type, client_generated_id)
  values (
    thread_id,
    -- The creating party authors the system notice; the message abuse-limit
    -- trigger requires sender_user_id = auth.uid().
    auth.uid(),
    case when continued
      then 'Offer accepted. The contract “' || new.title
        || '” now continues in this conversation; earlier messages stay here.'
      else 'Contract offer created for “' || new.title
        || '”. Review the contract details before work begins.'
    end,
    'system',
    gen_random_uuid()
  );

  update public.conversations
  set last_message_at = now(), updated_at = now()
  where id = thread_id;

  return new;
end;
$$;

revoke all on function public.create_contract_offer_conversation() from public, anon, authenticated;
