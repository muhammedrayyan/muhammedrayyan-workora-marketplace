-- Wording: a posted piece of work is now called a "task" in everything users
-- read. This re-creates describe_notification_context() exactly as defined in
-- 20261126130100_notification_copy_and_email_batching.sql (its only
-- definition) with "job" changed to "task" in the notification text. The
-- trigger that calls it is unchanged.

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
    new.body := who || ' applied to “' || coalesce(context_title, 'your task') || '”. Review the proposal to shortlist, message or hire.';
  elsif kind = 'proposal_viewed' and who is not null then
    new.title := who || ' viewed your proposal';
    new.body := 'Your proposal for “' || coalesce(context_title, 'the task') || '” was opened by ' || who || '.';
  elsif kind = 'proposal_shortlisted' then
    new.title := 'Your proposal was shortlisted';
    new.body := coalesce(who, 'The client') || ' shortlisted your proposal for “' || coalesce(context_title, 'the task') || '”.';
  elsif kind = 'proposal_rejected' then
    -- Often a side effect of someone else being hired, so no actor is named.
    new.title := 'Proposal not selected';
    new.body := 'Your proposal for “' || coalesce(context_title, 'the task') || '” was not selected this time.';
  elsif kind = 'proposal_withdrawn' and who is not null then
    new.title := who || ' withdrew a proposal';
    new.body := who || ' withdrew their proposal for “' || coalesce(context_title, 'your task') || '”.';
  elsif kind = 'new_invitation' and who is not null then
    new.title := who || ' invited you to a task';
    new.body := who || ' invited you to apply to “' || coalesce(context_title, 'a task') || '”. Open the invitation to read the brief and reply.';
  elsif kind in ('invitation_accepted', 'invitation_declined') and who is not null then
    new.title := who || ' ' || replace(kind, 'invitation_', '') || ' your invitation';
    new.body := who || ' ' || replace(kind, 'invitation_', '') || ' your invitation to “' || coalesce(context_title, 'your task') || '”.';
  elsif kind in ('invitation_withdrawn', 'invitation_expired') then
    new.title := 'Invitation ' || replace(kind, 'invitation_', '');
    new.body := 'The invitation to “' || coalesce(context_title, 'the task') || '” was ' || replace(kind, 'invitation_', '')
      || coalesce(' by ' || who, '') || '.';
  elsif kind = 'proposal_offer_received' and who is not null then
    new.title := who || ' sent you an offer';
    new.body := who || ' sent you an offer for “' || coalesce(context_title, 'a task') || '”. Review the terms, then accept or decline.';
  elsif kind = 'proposal_offer_declined' and who is not null then
    new.title := who || ' declined your offer';
    new.body := who || ' declined your offer for “' || coalesce(context_title, 'your task') || '”.';
  elsif kind = 'proposal_offer_withdrawn' and who is not null then
    new.title := who || ' withdrew their offer';
  elsif kind = 'proposal_interview_scheduled' and who is not null then
    new.title := who || ' proposed an interview time';
    new.body := who || ' proposed an interview for “' || coalesce(context_title, 'a task') || '”. Confirm or decline the time.';
  elsif kind = 'proposal_interview_response' and who is not null then
    new.title := who || case when payload->>'response' = 'confirmed' then ' confirmed the interview' else ' declined the interview' end;
    new.body := who || case when payload->>'response' = 'confirmed' then ' confirmed' else ' declined' end
      || ' the interview for “' || coalesce(context_title, 'your task') || '”.';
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
  -- Fixed titles written by older triggers that this function does not rewrite.
  new.title := case new.title
    when 'You received a job invitation' then 'You received a task invitation'
    when 'A job is no longer accepting proposals' then 'A task is no longer accepting proposals'
    when 'You received a job offer' then 'You received an offer'
    when 'Your job post is hidden' then 'Your task post is hidden'
    when 'Your job post is visible again' then 'Your task post is visible again'
    else new.title end;
  new.data := payload;
  new.title := left(new.title, 200);
  new.body := left(new.body, 1000);
  return new;
end;
$$;

revoke all on function public.describe_notification_context() from public, anon, authenticated;
