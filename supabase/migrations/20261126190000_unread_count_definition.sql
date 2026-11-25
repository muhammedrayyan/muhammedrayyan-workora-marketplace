-- One definition of "unread" for every badge (round-2 QA).
--
-- Unread messages: messages from someone else, newer than the member's read
-- marker, in conversations the member has not left or muted. Platform system
-- notes ("Offer accepted…") are not counted: they are not from a person and
-- the same event already has its own notification. Threads merged into
-- another thread (20261126130000) are skipped.
-- Unread notifications: notifications with no read_at.
--
-- get_unread_counts() feeds the sidebar, top bar and the Messages panel; the
-- per-conversation unread_count in list_user_conversations() uses the same
-- message rule so the inbox rows add up to the Messages badge.

create or replace function public.get_unread_counts()
returns table(unread_messages bigint, unread_notifications bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
begin
  if caller_id is null then
    return query select 0::bigint, 0::bigint;
    return;
  end if;

  return query
  select
    (
      select count(*)
      from public.conversation_members as member
      join public.conversations as conversation on conversation.id = member.conversation_id
      join public.messages as message on message.conversation_id = member.conversation_id
      where member.user_id = caller_id
        and member.left_at is null
        and member.muted_at is null
        and conversation.merged_into_conversation_id is null
        and message.sender_user_id <> caller_id
        and message.message_type <> 'system'
        and message.created_at > coalesce(member.last_read_at, member.joined_at)
    ),
    (
      select count(*)
      from public.notifications as notification
      where notification.user_id = caller_id
        and notification.read_at is null
    );
end;
$$;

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
        and unread.message_type <> 'system'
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
