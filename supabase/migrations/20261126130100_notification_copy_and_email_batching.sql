-- M-9: notifications say who did what, where; and fewer, better emails.
--
-- Copy: a BEFORE INSERT trigger rewrites the generic titles and bodies that the
-- workflow functions write ("A marketplace contact sent you a message.") so
-- they name the person who acted and the job, contract or milestone involved.
-- Doing it in one trigger keeps every workflow function untouched.
--
-- Volume:
--   * nobody is emailed about something they just did themselves;
--   * "proposal accepted" is dropped when the same action hires the freelancer
--     (the "You were hired" notification covers it);
--   * "proposal viewed" stays in the app only;
--   * messages in one conversation and draft-milestone edits on one contract
--     are batched: while an email for the group is waiting or unread, later
--     events update that email instead of queueing another; messages are not
--     emailed while the recipient is active in the conversation or has it
--     muted; queued emails are dropped if everything they announce was read in
--     the app before they were sent;
--   * notification_preferences are still checked first.

alter table public.notification_email_queue
  add column if not exists coalesce_key text;

create index if not exists notification_email_queue_coalesce_idx
  on public.notification_email_queue (coalesce_key, created_at desc)
  where coalesce_key is not null;

create index if not exists notifications_email_group_unread_idx
  on public.notifications (user_id, (data->>'email_group'), created_at)
  where read_at is null and data ? 'email_group';

create or replace function public.notification_person_name(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(nullif(btrim(profile.display_name), ''), nullif(btrim(profile.full_name), ''))
  from public.profiles as profile
  where profile.id = p_user_id
$$;
revoke all on function public.notification_person_name(uuid) from public, anon, authenticated;

create or replace function public.notification_money(p_amount_minor bigint, p_currency text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_amount_minor is null then null
    else coalesce(nullif(upper(p_currency), ''), 'USD') || ' '
      || btrim(to_char(p_amount_minor / 100.0, 'FM999,999,999,990.00'))
  end
$$;

create or replace function public.describe_notification_context()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  kind text := new.notification_type;
  payload jsonb := coalesce(new.data, '{}'::jsonb);
  actor uuid := auth.uid();
  who text;
  context_title text;
  conversation_record public.conversations%rowtype;
  contract_record public.contracts%rowtype;
  milestone_record public.milestones%rowtype;
  message_kind text;
  milestone_line text;
begin
  -- Hiring creates "You were hired"; the parallel "proposal accepted" would
  -- only repeat it.
  if kind = 'proposal_accepted'
    and coalesce(current_setting('workora.allow_proposal_accept', true), '') = 'on' then
    return null;
  end if;

  if actor is not null and actor <> new.user_id then
    who := public.notification_person_name(actor);
  end if;

  -- Context: the contract, else the job, the notification is about.
  if payload ? 'conversation_id' then
    select * into conversation_record from public.conversations
    where id = nullif(payload->>'conversation_id', '')::uuid;
    if found then
      if conversation_record.contract_id is not null then
        payload := payload || jsonb_build_object('contract_id', conversation_record.contract_id::text);
      elsif conversation_record.job_id is not null then
        payload := payload || jsonb_build_object('job_id', conversation_record.job_id::text);
      end if;
    end if;
  end if;
  if payload ? 'milestone_id' then
    select * into milestone_record from public.milestones
    where id = nullif(payload->>'milestone_id', '')::uuid;
  end if;
  if payload ? 'contract_id' then
    select * into contract_record from public.contracts
    where id = nullif(payload->>'contract_id', '')::uuid;
    context_title := contract_record.title;
  end if;
  if context_title is null and payload ? 'job_id' then
    select job.title into context_title from public.jobs as job
    where job.id = nullif(payload->>'job_id', '')::uuid;
  end if;
  if context_title is null and payload ? 'proposal_id' then
    select job.title into context_title
    from public.proposals as proposal join public.jobs as job on job.id = proposal.job_id
    where proposal.id = nullif(payload->>'proposal_id', '')::uuid;
  end if;
  context_title := nullif(btrim(context_title), '');

  if kind = 'new_message' and who is not null then
    select message.message_type into message_kind from public.messages as message
    where message.id = nullif(payload->>'message_id', '')::uuid;
    new.title := 'New message from ' || who;
    new.body := who || case when message_kind = 'file' then ' sent you a file' else ' sent you a message' end
      || coalesce(' about “' || context_title || '”', '') || '.';
  elsif kind = 'proposal_submitted' and who is not null then
    new.title := 'New proposal from ' || who;
    new.body := who || ' applied to “' || coalesce(context_title, 'your job') || '”. Review the proposal to shortlist, message or hire.';
  elsif kind = 'proposal_viewed' and who is not null then
    new.title := who || ' viewed your proposal';
    new.body := 'Your proposal for “' || coalesce(context_title, 'the job') || '” was opened by ' || who || '.';
  elsif kind = 'proposal_shortlisted' then
    new.title := 'Your proposal was shortlisted';
    new.body := coalesce(who, 'The client') || ' shortlisted your proposal for “' || coalesce(context_title, 'the job') || '”.';
  elsif kind = 'proposal_rejected' then
    -- Often a side effect of someone else being hired, so no actor is named.
    new.title := 'Proposal not selected';
    new.body := 'Your proposal for “' || coalesce(context_title, 'the job') || '” was not selected this time.';
  elsif kind = 'proposal_withdrawn' and who is not null then
    new.title := who || ' withdrew a proposal';
    new.body := who || ' withdrew their proposal for “' || coalesce(context_title, 'your job') || '”.';
  elsif kind = 'new_invitation' and who is not null then
    new.title := who || ' invited you to a job';
    new.body := who || ' invited you to apply to “' || coalesce(context_title, 'a job') || '”. Open the invitation to read the brief and reply.';
  elsif kind in ('invitation_accepted', 'invitation_declined') and who is not null then
    new.title := who || ' ' || replace(kind, 'invitation_', '') || ' your invitation';
    new.body := who || ' ' || replace(kind, 'invitation_', '') || ' your invitation to “' || coalesce(context_title, 'your job') || '”.';
  elsif kind in ('invitation_withdrawn', 'invitation_expired') then
    new.title := 'Invitation ' || replace(kind, 'invitation_', '');
    new.body := 'The invitation to “' || coalesce(context_title, 'the job') || '” was ' || replace(kind, 'invitation_', '')
      || coalesce(' by ' || who, '') || '.';
  elsif kind = 'proposal_offer_received' and who is not null then
    new.title := who || ' sent you an offer';
    new.body := who || ' sent you an offer for “' || coalesce(context_title, 'a job') || '”. Review the terms, then accept or decline.';
  elsif kind = 'proposal_offer_declined' and who is not null then
    new.title := who || ' declined your offer';
    new.body := who || ' declined your offer for “' || coalesce(context_title, 'your job') || '”.';
  elsif kind = 'proposal_offer_withdrawn' and who is not null then
    new.title := who || ' withdrew their offer';
  elsif kind = 'proposal_interview_scheduled' and who is not null then
    new.title := who || ' proposed an interview time';
    new.body := who || ' proposed an interview for “' || coalesce(context_title, 'a job') || '”. Confirm or decline the time.';
  elsif kind = 'proposal_interview_response' and who is not null then
    new.title := who || case when payload->>'response' = 'confirmed' then ' confirmed the interview' else ' declined the interview' end;
    new.body := who || case when payload->>'response' = 'confirmed' then ' confirmed' else ' declined' end
      || ' the interview for “' || coalesce(context_title, 'your job') || '”.';
  elsif kind = 'contract_created' and contract_record.id is not null then
    if who is not null and new.user_id = contract_record.client_user_id then
      new.title := who || ' accepted your offer';
      new.body := 'The contract “' || contract_record.title || '” is ready. Add and fund the first milestone so work can start.';
    elsif who is not null then
      new.title := 'You were hired by ' || who;
      new.body := 'The contract “' || contract_record.title || '” is ready. Work starts once the first milestone is funded.';
    else
      new.body := 'The contract “' || contract_record.title || '” is ready.';
    end if;
  elsif kind in ('contract_paused', 'contract_resumed', 'contract_completed', 'contract_cancelled', 'contract_activated')
    and contract_record.id is not null then
    new.body := coalesce(who, 'GoWorkora') || ' '
      || case kind when 'contract_activated' then 'activated' else replace(kind, 'contract_', '') end
      || ' the contract “' || contract_record.title || '”.';
  elsif kind like 'milestone\_%' and milestone_record.id is not null and contract_record.id is not null then
    milestone_line := '“' || milestone_record.title || '” on “' || contract_record.title || '”';
    if kind = 'milestone_created' then
      new.title := 'New milestone on “' || contract_record.title || '”';
      new.body := coalesce(who, 'The client') || ' added “' || milestone_record.title || '” ('
        || public.notification_money(milestone_record.amount_minor, milestone_record.currency)
        || coalesce(', due ' || to_char(milestone_record.due_at at time zone 'UTC', 'FMDD Mon YYYY'), '') || ').';
    elsif kind = 'milestone_updated' then
      new.title := 'Milestone updated on “' || contract_record.title || '”';
    elsif kind = 'milestone_funding_requested' then
      new.body := coalesce(who, 'The client') || ' requested funding for ' || milestone_line || '.';
    elsif kind in ('milestone_funded', 'milestone_test_funded') then
      new.body := milestone_line || ' is funded ('
        || public.notification_money(milestone_record.amount_minor, milestone_record.currency) || '). You can start work.';
    elsif kind = 'milestone_work_started' then
      new.body := coalesce(who, 'The freelancer') || ' started work on ' || milestone_line || '.';
    elsif kind = 'milestone_work_submitted' then
      new.body := coalesce(who, 'The freelancer') || ' submitted work for ' || milestone_line
        || '. Review it, then approve or request a revision.';
    elsif kind = 'milestone_revision_requested' then
      new.body := coalesce(who, 'The client') || ' requested a revision on ' || milestone_line || '.';
    elsif kind = 'milestone_approved' then
      new.body := coalesce(who, 'The client') || ' approved ' || milestone_line || '.';
    elsif kind = 'milestone_released' then
      new.body := 'Payment for ' || milestone_line || ' was released ('
        || public.notification_money(milestone_record.amount_minor, milestone_record.currency) || ').';
    elsif kind = 'milestone_refunded' then
      new.body := milestone_line || ' was refunded.';
    elsif kind = 'milestone_cancelled' then
      new.body := coalesce(who, 'GoWorkora') || ' cancelled ' || milestone_line || '.';
    elsif kind = 'milestone_disputed' then
      new.body := coalesce(who, 'A participant') || ' opened a dispute on ' || milestone_line || '.';
    end if;
  end if;

  -- Grouping key for email batching.
  if kind = 'new_message' and payload ? 'conversation_id' then
    payload := payload || jsonb_build_object('email_group', 'messages:' || (payload->>'conversation_id'));
  elsif kind in ('milestone_created', 'milestone_updated') and payload ? 'contract_id' then
    payload := payload || jsonb_build_object('email_group', 'milestones:' || (payload->>'contract_id'));
  end if;
  if actor is not null then
    payload := payload || jsonb_build_object('actor_user_id', actor::text);
  end if;
  if who is not null then
    payload := payload || jsonb_build_object('actor_name', who);
  end if;
  if context_title is not null then
    payload := payload || jsonb_build_object('context_title', context_title);
  end if;
  new.data := payload;
  new.title := left(new.title, 200);
  new.body := left(new.body, 1000);
  return new;
end;
$$;
revoke all on function public.describe_notification_context() from public, anon, authenticated;

drop trigger if exists aac_notifications_describe_context on public.notifications;
create trigger aac_notifications_describe_context
before insert on public.notifications
for each row execute function public.describe_notification_context();

create or replace function public.queue_notification_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  queue_key text;
  safe_action_url text;
  action_label text;
  email_group text := nullif(new.data->>'email_group', '');
  group_key text;
  waiting public.notification_email_queue%rowtype;
  batch_count integer;
  actor_name text := nullif(new.data->>'actor_name', '');
  context_title text := nullif(new.data->>'context_title', '');
begin
  if not public.notification_email_allowed(new.user_id, new.notification_type) then return new; end if;
  -- People are not emailed about what they just did themselves.
  if auth.uid() is not null and new.user_id = auth.uid() then return new; end if;
  -- Low-value signals stay in the app.
  if new.notification_type = 'proposal_viewed' then return new; end if;

  safe_action_url := case when new.action_url is null or new.action_url ~ '^#[A-Za-z0-9_/?=&.-]+$' then new.action_url else null end;
  action_label := case
    when new.notification_type = 'new_message' then 'Open conversation'
    when new.notification_type like 'milestone%' or new.notification_type like 'contract%' then 'Open contract'
    when new.notification_type like '%offer%' then 'Review offer'
    when new.notification_type like '%interview%' then 'View interview'
    when new.notification_type like '%invitation%' then 'View invitation'
    when new.notification_type like 'proposal%' then 'View proposal'
    when new.notification_type like '%dispute%' then 'Open dispute'
    else 'Open GoWorkora'
  end;

  if email_group is not null then
    group_key := new.user_id::text || ':' || email_group;
    perform pg_advisory_xact_lock(hashtext('email-group:' || group_key));

    if new.notification_type = 'new_message' and exists (
      select 1 from public.conversation_members as member
      where member.conversation_id = nullif(new.data->>'conversation_id', '')::uuid
        and member.user_id = new.user_id
        and (member.muted_at is not null or member.last_read_at > now() - interval '5 minutes')
    ) then
      -- Muted, or the recipient is in the conversation right now.
      return new;
    end if;

    select * into waiting
    from public.notification_email_queue as queue
    where queue.coalesce_key = group_key
      and queue.created_at > now() - interval '30 minutes'
      and queue.status <> 'suppressed'
    order by queue.created_at desc
    limit 1;

    -- An email for this group already announced things that are still unread:
    -- fold this event into it rather than sending another.
    if found and exists (
      select 1 from public.notifications as earlier
      where earlier.user_id = new.user_id
        and earlier.data->>'email_group' = email_group
        and earlier.read_at is null
        and earlier.created_at >= waiting.created_at
        and earlier.id <> new.id
    ) then
      if waiting.status = 'pending' then
        batch_count := coalesce((waiting.template_data->>'batch_count')::integer, 1) + 1;
        update public.notification_email_queue
        set template_data = waiting.template_data || jsonb_build_object(
              'batch_count', batch_count,
              'title', case when new.notification_type = 'new_message'
                then 'New messages' || coalesce(' from ' || actor_name, '')
                else 'Milestones updated' || coalesce(' on “' || context_title || '”', '') end,
              'body', case when new.notification_type = 'new_message'
                then coalesce(actor_name, 'Your contact') || ' sent you ' || batch_count || ' messages'
                  || coalesce(' about “' || context_title || '”', '') || '.'
                else coalesce(actor_name, 'The client') || ' made ' || batch_count || ' milestone changes'
                  || coalesce(' on “' || context_title || '”', '') || '. Review the latest titles, amounts and due dates.' end
            ),
            updated_at = now()
        where id = waiting.id;
      end if;
      return new;
    end if;
  end if;

  queue_key := case when group_key is not null then 'group:' || group_key || ':' || new.id::text
    else 'notification:' || new.id::text end;
  insert into public.notification_email_queue (
    notification_id, user_id, notification_type, template_data, dedupe_key, available_at, coalesce_key
  ) values (
    new.id, new.user_id, new.notification_type,
    jsonb_build_object(
      'title', new.title,
      'body', new.body,
      'action_url', safe_action_url,
      'action_label', action_label,
      'email_group', email_group,
      'batch_count', 1
    ),
    queue_key,
    case
      when new.notification_type = 'new_message' then now() + interval '2 minutes'
      when email_group is not null then now() + interval '10 minutes'
      else now()
    end,
    group_key
  ) on conflict (dedupe_key) do nothing;
  return new;
end;
$$;

-- Drop batched emails whose every notification was read in the app before
-- they went out, then claim as before.
create or replace function public.claim_notification_email_queue(p_limit integer default 25)
returns setof public.notification_email_queue
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.notification_email_queue as queue
  set status = 'suppressed', last_error = 'Read in GoWorkora before the email was sent', updated_at = now()
  where queue.status = 'pending'
    and queue.coalesce_key is not null
    and queue.available_at <= now()
    and not exists (
      select 1 from public.notifications as notification
      where notification.user_id = queue.user_id
        and notification.data->>'email_group' = queue.template_data->>'email_group'
        and notification.read_at is null
        and notification.created_at >= queue.created_at
    );

  return query
  with claimed as (
    select queue.id
    from public.notification_email_queue queue
    where queue.status in ('pending', 'failed')
      and queue.available_at <= now()
      and queue.attempts < 5
    order by queue.available_at, queue.created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 25), 100))
  )
  update public.notification_email_queue queue
  set status = 'processing', attempts = queue.attempts + 1, updated_at = now()
  from claimed
  where queue.id = claimed.id
  returning queue.*;
end;
$$;
