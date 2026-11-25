-- M-5: one conversation per client, freelancer and job.
--
-- An invitation, the freelancer's proposal and the contract that follows are
-- one working relationship, so they now share one thread. Conversation
-- creation finds the existing thread for the same job and freelancer and links
-- the new invitation, proposal or contract to it instead of opening another.
--
-- Existing duplicates are merged into the oldest thread without deleting
-- anything: messages move (their attachments, reports and ids are untouched),
-- read state is combined so nothing unread is hidden, and the emptied thread
-- is archived with a pointer to the thread it was merged into. Archived
-- duplicates keep their members so attachment files stored under the old
-- conversation folder stay readable. Every moved message is logged so the
-- merge can be reversed by hand if ever needed.

alter table public.conversations
  add column if not exists thread_freelancer_user_id uuid references auth.users(id) on delete set null,
  add column if not exists merged_into_conversation_id uuid references public.conversations(id) on delete set null;

comment on column public.conversations.thread_freelancer_user_id is
  'Freelancer of a job or contract thread; with job_id it identifies the one thread per job and freelancer.';
comment on column public.conversations.merged_into_conversation_id is
  'Set when a duplicate thread was merged; the thread is archived and hidden from inboxes.';

create table if not exists public.conversation_merge_log (
  id bigint generated always as identity primary key,
  message_id uuid not null,
  from_conversation_id uuid not null,
  to_conversation_id uuid not null,
  merged_at timestamptz not null default now()
);
alter table public.conversation_merge_log enable row level security;
revoke all on public.conversation_merge_log from public, anon, authenticated;
comment on table public.conversation_merge_log is
  'Messages moved when duplicate job conversations were merged (internal audit, no client access).';

-- Fill the freelancer for job and contract threads from whatever they link to.
create or replace function public.set_conversation_thread_freelancer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.thread_freelancer_user_id is null
    and new.job_id is not null
    and new.conversation_type in ('job', 'contract') then
    select coalesce(
      (select contract.freelancer_user_id from public.contracts as contract where contract.id = new.contract_id),
      (select proposal.freelancer_user_id from public.proposals as proposal where proposal.id = new.proposal_id),
      (select invitation.freelancer_user_id from public.job_invitations as invitation where invitation.id = new.invitation_id)
    ) into new.thread_freelancer_user_id;
  end if;
  return new;
end;
$$;
revoke all on function public.set_conversation_thread_freelancer() from public, anon, authenticated;

drop trigger if exists aa_conversations_thread_freelancer on public.conversations;
create trigger aa_conversations_thread_freelancer
before insert or update of job_id, proposal_id, invitation_id, contract_id, conversation_type
on public.conversations
for each row execute function public.set_conversation_thread_freelancer();

update public.conversations as conversation
set thread_freelancer_user_id = coalesce(
  (select contract.freelancer_user_id from public.contracts as contract where contract.id = conversation.contract_id),
  (select proposal.freelancer_user_id from public.proposals as proposal where proposal.id = conversation.proposal_id),
  (select invitation.freelancer_user_id from public.job_invitations as invitation where invitation.id = conversation.invitation_id)
)
where conversation.thread_freelancer_user_id is null
  and conversation.job_id is not null
  and conversation.conversation_type in ('job', 'contract');

-- Merge existing duplicates (idempotent: merged threads drop out of the groups).
do $merge$
declare
  grp record;
  canonical public.conversations%rowtype;
  duplicate public.conversations%rowtype;
  member_user uuid;
  earliest_unread timestamptz;
  latest_read timestamptz;
  merged_groups integer := 0;
begin
  alter table public.messages disable trigger prevent_messages_mutation;

  for grp in
    select conversation.job_id, conversation.thread_freelancer_user_id
    from public.conversations as conversation
    where conversation.thread_freelancer_user_id is not null
      and conversation.merged_into_conversation_id is null
      and conversation.conversation_type in ('job', 'contract')
    group by conversation.job_id, conversation.thread_freelancer_user_id
    having count(*) > 1
  loop
    if (
      select count(distinct conversation.contract_id)
      from public.conversations as conversation
      where conversation.job_id = grp.job_id
        and conversation.thread_freelancer_user_id = grp.thread_freelancer_user_id
        and conversation.merged_into_conversation_id is null
    ) > 1 then
      -- Threads for different contracts are not duplicates; keep the oldest in
      -- the unique key and leave the others as they are.
      raise notice 'Skipping job % freelancer %: threads belong to different contracts', grp.job_id, grp.thread_freelancer_user_id;
      update public.conversations as conversation
      set thread_freelancer_user_id = null
      where conversation.job_id = grp.job_id
        and conversation.thread_freelancer_user_id = grp.thread_freelancer_user_id
        and conversation.merged_into_conversation_id is null
        and conversation.id <> (
          select oldest.id from public.conversations as oldest
          where oldest.job_id = grp.job_id
            and oldest.thread_freelancer_user_id = grp.thread_freelancer_user_id
            and oldest.merged_into_conversation_id is null
          order by oldest.created_at, oldest.id limit 1
        );
      continue;
    end if;

    select * into canonical
    from public.conversations as conversation
    where conversation.job_id = grp.job_id
      and conversation.thread_freelancer_user_id = grp.thread_freelancer_user_id
      and conversation.merged_into_conversation_id is null
    order by conversation.created_at, conversation.id
    limit 1;

    -- Combined read state per member, computed before any message moves:
    -- keep anything that was unread in either thread unread.
    for member_user in
      select distinct member.user_id
      from public.conversation_members as member
      join public.conversations as conversation on conversation.id = member.conversation_id
      where conversation.job_id = grp.job_id
        and conversation.thread_freelancer_user_id = grp.thread_freelancer_user_id
        and conversation.merged_into_conversation_id is null
    loop
      select min(message.created_at) into earliest_unread
      from public.conversation_members as member
      join public.conversations as conversation on conversation.id = member.conversation_id
      join public.messages as message on message.conversation_id = member.conversation_id
      where member.user_id = member_user
        and conversation.job_id = grp.job_id
        and conversation.thread_freelancer_user_id = grp.thread_freelancer_user_id
        and conversation.merged_into_conversation_id is null
        and message.sender_user_id <> member_user
        and message.created_at > coalesce(member.last_read_at, member.joined_at);

      select max(member.last_read_at) into latest_read
      from public.conversation_members as member
      join public.conversations as conversation on conversation.id = member.conversation_id
      where member.user_id = member_user
        and conversation.job_id = grp.job_id
        and conversation.thread_freelancer_user_id = grp.thread_freelancer_user_id
        and conversation.merged_into_conversation_id is null;

      insert into public.conversation_members (conversation_id, user_id, member_role, last_read_at, muted_at, joined_at, left_at)
      select canonical.id, member_user,
        (array_agg(member.member_role order by case member.member_role when 'owner' then 0 when 'member' then 1 else 2 end))[1],
        case when earliest_unread is not null then earliest_unread - interval '1 microsecond'
          else greatest(latest_read, max(member.joined_at)) end,
        max(member.muted_at),
        min(member.joined_at),
        case when bool_or(member.left_at is null) then null else max(member.left_at) end
      from public.conversation_members as member
      join public.conversations as conversation on conversation.id = member.conversation_id
      where member.user_id = member_user
        and conversation.job_id = grp.job_id
        and conversation.thread_freelancer_user_id = grp.thread_freelancer_user_id
        and conversation.merged_into_conversation_id is null
      on conflict on constraint conversation_members_pkey do update
      set last_read_at = excluded.last_read_at,
          muted_at = excluded.muted_at,
          joined_at = excluded.joined_at,
          left_at = excluded.left_at;

      insert into public.conversation_preferences (conversation_id, user_id, is_favorite, updated_at)
      select canonical.id, member_user, true, now()
      where exists (
        select 1 from public.conversation_preferences as preference
        join public.conversations as conversation on conversation.id = preference.conversation_id
        where preference.user_id = member_user and preference.is_favorite
          and conversation.job_id = grp.job_id
          and conversation.thread_freelancer_user_id = grp.thread_freelancer_user_id
          and conversation.merged_into_conversation_id is null
      )
      on conflict (conversation_id, user_id) do update set is_favorite = true, updated_at = now();
    end loop;

    for duplicate in
      select * from public.conversations as conversation
      where conversation.job_id = grp.job_id
        and conversation.thread_freelancer_user_id = grp.thread_freelancer_user_id
        and conversation.merged_into_conversation_id is null
        and conversation.id <> canonical.id
      order by conversation.created_at, conversation.id
    loop
      insert into public.conversation_merge_log (message_id, from_conversation_id, to_conversation_id)
      select message.id, duplicate.id, canonical.id
      from public.messages as message where message.conversation_id = duplicate.id;

      update public.messages set conversation_id = canonical.id where conversation_id = duplicate.id;
      update public.message_reports set conversation_id = canonical.id where conversation_id = duplicate.id;
      update public.notifications
      set data = jsonb_set(data, '{conversation_id}', to_jsonb(canonical.id::text)),
          action_url = '#messages/' || canonical.id::text
      where data->>'conversation_id' = duplicate.id::text;
      update public.conversation_preferences set is_favorite = false, updated_at = now()
      where conversation_id = duplicate.id and is_favorite;

      -- Free the duplicate's links first so the unique link indexes allow the move.
      update public.conversations
      set invitation_id = null, proposal_id = null, contract_id = null,
          conversation_type = 'job', status = 'archived',
          merged_into_conversation_id = canonical.id, updated_at = now()
      where id = duplicate.id;

      update public.conversations
      set invitation_id = coalesce(canonical.invitation_id, duplicate.invitation_id),
          proposal_id = coalesce(canonical.proposal_id, duplicate.proposal_id),
          contract_id = coalesce(canonical.contract_id, duplicate.contract_id),
          conversation_type = case when coalesce(canonical.contract_id, duplicate.contract_id) is not null then 'contract' else canonical.conversation_type end,
          status = 'active',
          last_message_at = greatest(canonical.last_message_at, duplicate.last_message_at),
          updated_at = now()
      where id = canonical.id
      returning * into canonical;
    end loop;

    merged_groups := merged_groups + 1;
  end loop;

  alter table public.messages enable trigger prevent_messages_mutation;
  raise notice 'Merged % duplicate job conversation group(s)', merged_groups;
end;
$merge$;

create unique index if not exists conversations_one_per_job_freelancer
  on public.conversations (job_id, thread_freelancer_user_id)
  where thread_freelancer_user_id is not null
    and merged_into_conversation_id is null;

-- The open thread for a job and freelancer, if any.
create or replace function public.find_job_conversation(p_job_id uuid, p_freelancer_user_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select conversation.id
  from public.conversations as conversation
  where conversation.job_id = p_job_id
    and conversation.thread_freelancer_user_id = p_freelancer_user_id
    and conversation.merged_into_conversation_id is null
  order by conversation.created_at, conversation.id
  limit 1
$$;
revoke all on function public.find_job_conversation(uuid, uuid) from public, anon, authenticated;

create or replace function public.ensure_invitation_conversation(p_invitation_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  invitation_record public.job_invitations%rowtype;
  job_record public.jobs%rowtype;
  conversation_id uuid;
begin
  select * into invitation_record from public.job_invitations where id = p_invitation_id;
  if not found then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;
  if invitation_record.status in ('withdrawn', 'expired') then
    raise exception 'This invitation can no longer start a conversation' using errcode = '23514';
  end if;
  if not public.is_active_workora_user(invitation_record.client_user_id)
    or not public.is_active_workora_user(invitation_record.freelancer_user_id) then
    raise exception 'A conversation participant is unavailable' using errcode = '42501';
  end if;
  select * into job_record from public.jobs where id = invitation_record.job_id;
  if not found then
    raise exception 'Job not found' using errcode = 'P0002';
  end if;

  select conversation.id into conversation_id
  from public.conversations as conversation
  where conversation.invitation_id = p_invitation_id;

  if conversation_id is null then
    perform pg_advisory_xact_lock(hashtext('job-thread:' || invitation_record.job_id::text || ':' || invitation_record.freelancer_user_id::text));
    conversation_id := public.find_job_conversation(invitation_record.job_id, invitation_record.freelancer_user_id);
    if conversation_id is not null then
      update public.conversations
      set invitation_id = p_invitation_id, updated_at = now()
      where id = conversation_id and invitation_id is null;
    else
      begin
        insert into public.conversations (created_by_user_id, job_id, invitation_id, subject, conversation_type)
        values (invitation_record.client_user_id, invitation_record.job_id, p_invitation_id, job_record.title, 'job')
        returning id into conversation_id;
      exception when unique_violation then
        select coalesce(
          (select conversation.id from public.conversations as conversation where conversation.invitation_id = p_invitation_id),
          public.find_job_conversation(invitation_record.job_id, invitation_record.freelancer_user_id)
        ) into conversation_id;
      end;
    end if;
  end if;

  insert into public.conversation_members (conversation_id, user_id, member_role)
  values
    (conversation_id, invitation_record.client_user_id, 'owner'),
    (conversation_id, invitation_record.freelancer_user_id, 'member')
  on conflict on constraint conversation_members_pkey do update
  set left_at = null, member_role = excluded.member_role;

  return conversation_id;
end;
$$;

create or replace function public.start_job_conversation(p_proposal_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  proposal_record public.proposals%rowtype;
  job_record public.jobs%rowtype;
  conversation_id uuid;
  caller_is_party boolean;
begin
  if caller_id is null then
    raise exception 'A verified active account is required' using errcode = '42501';
  end if;
  select * into proposal_record from public.proposals where id = p_proposal_id;
  if not found then
    raise exception 'Proposal not found' using errcode = 'P0002';
  end if;
  select * into job_record from public.jobs where id = proposal_record.job_id;
  if not found then
    raise exception 'Job not found' using errcode = 'P0002';
  end if;
  caller_is_party := caller_id = proposal_record.freelancer_user_id
    or public.can_manage_job(job_record.id)
    or public.is_admin();

  select conversation.id into conversation_id
  from public.conversations as conversation
  where conversation.proposal_id = p_proposal_id;

  if conversation_id is not null then
    if caller_id not in (job_record.client_user_id, proposal_record.freelancer_user_id)
      and not public.is_admin() then
      raise exception 'Not authorized to open this conversation' using errcode = '42501';
    end if;
    return conversation_id;
  end if;

  -- An existing thread with this freelancer for this job (for example from an
  -- invitation) continues; the proposal is linked to it.
  if caller_is_party then
    perform pg_advisory_xact_lock(hashtext('job-thread:' || job_record.id::text || ':' || proposal_record.freelancer_user_id::text));
    conversation_id := public.find_job_conversation(job_record.id, proposal_record.freelancer_user_id);
    if conversation_id is not null then
      update public.conversations
      set proposal_id = p_proposal_id, updated_at = now()
      where id = conversation_id and proposal_id is null;
    end if;
  end if;

  if conversation_id is null then
    -- A freelancer may reply after a client starts the conversation, but cannot
    -- create an unsolicited conversation from their own proposal.
    if not public.can_manage_job(job_record.id) then
      raise exception 'Only the job client may start this conversation' using errcode = '42501';
    end if;
    if not public.is_active_workora_user(proposal_record.freelancer_user_id) then
      raise exception 'The freelancer is unavailable' using errcode = '42501';
    end if;

    begin
      insert into public.conversations (created_by_user_id, job_id, proposal_id, subject, conversation_type)
      values (job_record.client_user_id, job_record.id, p_proposal_id, job_record.title, 'job')
      returning id into conversation_id;
    exception when unique_violation then
      select coalesce(
        (select conversation.id from public.conversations as conversation where conversation.proposal_id = p_proposal_id),
        public.find_job_conversation(job_record.id, proposal_record.freelancer_user_id)
      ) into conversation_id;
    end;
  end if;

  insert into public.conversation_members (conversation_id, user_id, member_role)
  values
    (conversation_id, job_record.client_user_id, 'owner'),
    (conversation_id, proposal_record.freelancer_user_id, 'member')
  on conflict on constraint conversation_members_pkey do update
  set left_at = null, member_role = excluded.member_role;

  return conversation_id;
end;
$$;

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

  if conversation_id is null then
    perform pg_advisory_xact_lock(hashtext('job-thread:' || contract_record.job_id::text || ':' || contract_record.freelancer_user_id::text));
    -- Continue the proposal thread, or any other open thread with this
    -- freelancer for this job, when it is not linked to another contract.
    select candidate.id into conversation_id
    from public.conversations as candidate
    where candidate.merged_into_conversation_id is null
      and candidate.conversation_type in ('job', 'contract')
      and (candidate.contract_id is null or candidate.contract_id = p_contract_id)
      and (
        (contract_record.proposal_id is not null and candidate.proposal_id = contract_record.proposal_id)
        or (candidate.job_id = contract_record.job_id and candidate.thread_freelancer_user_id = contract_record.freelancer_user_id)
      )
    order by (candidate.proposal_id is not distinct from contract_record.proposal_id) desc, candidate.created_at
    limit 1
    for update;

    if conversation_id is not null then
      update public.conversations
      set contract_id = p_contract_id,
          proposal_id = coalesce(proposal_id, case when contract_record.proposal_id is not null and not exists (
            select 1 from public.conversations c where c.proposal_id = contract_record.proposal_id
          ) then contract_record.proposal_id end),
          conversation_type = 'contract',
          status = 'active',
          updated_at = now()
      where id = conversation_id;
    end if;
  end if;

  if conversation_id is null then
    begin
      insert into public.conversations (created_by_user_id, job_id, contract_id, proposal_id, subject, conversation_type)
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
      where conversation.contract_id = p_contract_id and conversation.conversation_type = 'contract';
      if conversation_id is null then
        raise exception 'The contract conversation could not be created. Please try again.' using errcode = '40001';
      end if;
    end;
  end if;

  insert into public.conversation_members (conversation_id, user_id, member_role)
  values
    (conversation_id, contract_record.client_user_id, 'owner'),
    (conversation_id, contract_record.freelancer_user_id, 'member')
  on conflict on constraint conversation_members_pkey do update
  set left_at = null, member_role = excluded.member_role;

  return conversation_id;
end;
$$;

-- Merged duplicates are hidden from inboxes (their messages now live in the
-- thread they were merged into).
create or replace function public.list_user_conversations(p_limit integer default 30, p_offset integer default 0)
returns table(
  conversation_id uuid, subject text, conversation_type text, conversation_status text,
  job_id uuid, proposal_id uuid, contract_id uuid, invitation_id uuid, related_url text,
  other_user_id uuid, other_display_name text, other_avatar_path text, other_account_status text,
  last_message_body text, last_message_type text, last_message_sender_id uuid,
  last_message_created_at timestamptz, unread_count bigint, muted boolean, updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
begin
  if caller_id is null then
    raise exception 'A verified active account is required' using errcode = '42501';
  end if;

  return query
  select
    conversation.id,
    conversation.subject,
    conversation.conversation_type,
    conversation.status,
    conversation.job_id,
    conversation.proposal_id,
    conversation.contract_id,
    conversation.invitation_id,
    case
      when conversation.contract_id is not null then '#contracts/' || conversation.contract_id::text
      when conversation.job_id is not null then '#jobs/' || coalesce(job.slug, conversation.job_id::text)
      else null
    end,
    other_member.user_id,
    case
      when other_profile.account_status = 'active'
        then coalesce(nullif(other_profile.display_name, ''), nullif(other_profile.full_name, ''), 'GoWorkora member')
      else 'Unavailable member'
    end,
    case when other_profile.account_status = 'active' then other_profile.avatar_path else null end,
    other_profile.account_status,
    latest.body,
    latest.message_type,
    latest.sender_user_id,
    latest.created_at,
    (
      select count(*)
      from public.messages as unread
      where unread.conversation_id = conversation.id
        and unread.sender_user_id <> caller_id
        and unread.created_at > coalesce(member.last_read_at, member.joined_at)
    ),
    member.muted_at is not null,
    greatest(conversation.updated_at, coalesce(conversation.last_message_at, conversation.updated_at))
  from public.conversation_members as member
  join public.conversations as conversation on conversation.id = member.conversation_id
  left join public.jobs as job on job.id = conversation.job_id
  left join lateral (
    select candidate.user_id
    from public.conversation_members as candidate
    where candidate.conversation_id = conversation.id
      and candidate.user_id <> caller_id
      and candidate.left_at is null
    order by case candidate.member_role when 'owner' then 0 when 'member' then 1 else 2 end, candidate.joined_at
    limit 1
  ) as other_member on true
  left join public.profiles as other_profile on other_profile.id = other_member.user_id
  left join lateral (
    select message.body, message.message_type, message.sender_user_id, message.created_at
    from public.messages as message
    where message.conversation_id = conversation.id
    order by message.created_at desc, message.id desc
    limit 1
  ) as latest on true
  where member.user_id = caller_id
    and member.left_at is null
    and conversation.merged_into_conversation_id is null
  order by coalesce(conversation.last_message_at, conversation.updated_at) desc, conversation.id
  limit greatest(1, least(coalesce(p_limit, 30), 100))
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- Old links to a merged thread (e-mails already sent) resolve to the thread
-- that now holds its messages.
create or replace function public.resolve_conversation_id(p_conversation_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(conversation.merged_into_conversation_id, conversation.id)
  from public.conversations as conversation
  where conversation.id = p_conversation_id
    and public.can_access_conversation(conversation.id)
$$;
revoke all on function public.resolve_conversation_id(uuid) from public, anon;
grant execute on function public.resolve_conversation_id(uuid) to authenticated;

select public.attach_admin_view_session_guards();
