-- M-1: milestones stay within the contract value, and the freelancer hears
-- about changes.
--
-- * Creating or editing a draft milestone is refused when the milestones that
--   still count (everything except cancelled and refunded ones) would total
--   more than a fixed or managed contract's value. Lowering an amount is
--   always allowed, so a contract that is already over can be brought back.
-- * Editing a draft milestone's title, amount, due date or description now
--   notifies the freelancer with what changed. Repeated edits to the same
--   milestone within 30 minutes update one unread notification, and emails
--   are batched per contract (see 20261126130100).

create or replace function public.assert_milestones_within_contract_value(
  p_contract_id uuid,
  p_milestone_id uuid,
  p_new_amount_minor bigint
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  contract_record public.contracts%rowtype;
  others_minor bigint;
  current_minor bigint := 0;
  planned_minor bigint;
begin
  select * into contract_record from public.contracts where id = p_contract_id;
  if not found or contract_record.contract_type = 'hourly'
    or coalesce(contract_record.total_value_minor, 0) <= 0 then
    return;
  end if;
  select coalesce(sum(milestone.amount_minor), 0) into others_minor
  from public.milestones as milestone
  where milestone.contract_id = p_contract_id
    and milestone.status not in ('cancelled', 'refunded')
    and milestone.id is distinct from p_milestone_id;
  if p_milestone_id is not null then
    select milestone.amount_minor into current_minor from public.milestones as milestone where milestone.id = p_milestone_id;
  end if;
  planned_minor := others_minor + p_new_amount_minor;
  if planned_minor > contract_record.total_value_minor
    and p_new_amount_minor > coalesce(current_minor, 0) then
    raise exception 'Milestones would total %, more than the contract value of %. Lower the amount or cancel another draft milestone.',
      public.notification_money(planned_minor, contract_record.currency),
      public.notification_money(contract_record.total_value_minor, contract_record.currency)
      using errcode = '23514', hint = 'milestones_exceed_contract_value';
  end if;
end;
$$;
revoke all on function public.assert_milestones_within_contract_value(uuid, uuid, bigint) from public, anon, authenticated;

create or replace function public.create_contract_milestone(
  p_contract_id uuid,
  p_title text,
  p_description text,
  p_amount_minor bigint,
  p_due_at timestamptz default null
)
returns public.milestones
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  contract_record public.contracts%rowtype;
  milestone_record public.milestones%rowtype;
  next_sequence integer;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into contract_record from public.contracts where id = p_contract_id for update;
  if not found then raise exception 'Contract not found' using errcode = 'P0002'; end if;
  if caller_id <> contract_record.client_user_id and not public.is_admin() then
    raise exception 'Only the contract client can create milestones' using errcode = '42501';
  end if;
  if contract_record.status not in ('pending_funding', 'active', 'paused') then
    raise exception 'This contract cannot accept new milestones' using errcode = '23514';
  end if;
  if length(trim(coalesce(p_title, ''))) not between 1 and 180 then
    raise exception 'Milestone title is required' using errcode = '23514';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'Milestone amount must be positive' using errcode = '23514';
  end if;
  if p_due_at is not null and p_due_at <= now() then
    raise exception 'Milestone due date must be in the future' using errcode = '23514';
  end if;
  perform public.assert_milestones_within_contract_value(p_contract_id, null, p_amount_minor);

  select coalesce(max(sequence), 0) + 1 into next_sequence
  from public.milestones where contract_id = p_contract_id;
  insert into public.milestones (
    contract_id, title, description, amount_minor, currency, due_at, sequence, status, funding_source
  ) values (
    p_contract_id, trim(p_title), coalesce(p_description, ''), p_amount_minor,
    contract_record.currency, p_due_at, next_sequence, 'draft', 'unfunded'
  ) returning * into milestone_record;
  insert into public.contract_events (contract_id, actor_user_id, event_type, to_status, metadata)
  values (p_contract_id, caller_id, 'milestone_created', 'draft',
    jsonb_build_object('milestone_id', milestone_record.id, 'title', milestone_record.title,
      'amount_minor', milestone_record.amount_minor, 'sequence', milestone_record.sequence));
  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (contract_record.freelancer_user_id, 'milestone_created', 'A milestone was added', milestone_record.title,
    '#contracts/' || p_contract_id::text,
    jsonb_build_object('contract_id', p_contract_id, 'milestone_id', milestone_record.id));
  return milestone_record;
end;
$$;

create or replace function public.update_draft_milestone(
  p_milestone_id uuid,
  p_title text,
  p_description text,
  p_amount_minor bigint,
  p_due_at timestamptz default null
)
returns public.milestones
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  before_record public.milestones%rowtype;
  milestone_record public.milestones%rowtype;
  contract_record public.contracts%rowtype;
  open_notice public.notifications%rowtype;
  baseline jsonb;
  changes text[] := array[]::text[];
  actor_name text;
  summary text;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into before_record from public.milestones where id = p_milestone_id for update;
  if not found then raise exception 'Milestone not found' using errcode = 'P0002'; end if;
  select * into contract_record from public.contracts where id = before_record.contract_id for update;
  if caller_id <> contract_record.client_user_id and not public.is_admin() then
    raise exception 'Only the contract client can edit this milestone' using errcode = '42501';
  end if;
  if before_record.status <> 'draft' then
    raise exception 'Only draft milestones can be edited' using errcode = '23514';
  end if;
  if contract_record.status not in ('pending_funding', 'active', 'paused') then
    raise exception 'This contract cannot edit milestones' using errcode = '23514';
  end if;
  if length(trim(coalesce(p_title, ''))) not between 1 and 180 or p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'Valid milestone title and amount are required' using errcode = '23514';
  end if;
  if p_due_at is not null and p_due_at <= now() then
    raise exception 'Milestone due date must be in the future' using errcode = '23514';
  end if;
  perform public.assert_milestones_within_contract_value(contract_record.id, p_milestone_id, p_amount_minor);

  update public.milestones
  set title = trim(p_title), description = coalesce(p_description, ''), amount_minor = p_amount_minor,
      due_at = p_due_at, updated_at = now()
  where id = p_milestone_id
  returning * into milestone_record;
  insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
  values (contract_record.id, caller_id, 'milestone_changed',
    jsonb_build_object('milestone_id', p_milestone_id, 'title', milestone_record.title,
      'amount_minor', milestone_record.amount_minor, 'due_at', milestone_record.due_at,
      'previous_title', before_record.title, 'previous_amount_minor', before_record.amount_minor,
      'previous_due_at', before_record.due_at));

  if (milestone_record.title, milestone_record.description, milestone_record.amount_minor, milestone_record.due_at)
    is not distinct from (before_record.title, before_record.description, before_record.amount_minor, before_record.due_at) then
    return milestone_record;
  end if;

  -- Fold rapid edits into the freelancer's unread notice for this milestone,
  -- describing the change from what they last saw.
  select * into open_notice
  from public.notifications as notice
  where notice.user_id = contract_record.freelancer_user_id
    and notice.notification_type = 'milestone_updated'
    and notice.data->>'milestone_id' = p_milestone_id::text
    and notice.read_at is null
    and notice.created_at > now() - interval '30 minutes'
  order by notice.created_at desc
  limit 1
  for update;

  baseline := coalesce(open_notice.data->'baseline', jsonb_build_object(
    'title', before_record.title,
    'description', before_record.description,
    'amount_minor', before_record.amount_minor,
    'due_at', before_record.due_at
  ));

  if baseline->>'title' is distinct from milestone_record.title then
    changes := changes || ('title “' || (baseline->>'title') || '” → “' || milestone_record.title || '”');
  end if;
  if (baseline->>'amount_minor')::bigint is distinct from milestone_record.amount_minor then
    changes := changes || ('amount ' || public.notification_money((baseline->>'amount_minor')::bigint, milestone_record.currency)
      || ' → ' || public.notification_money(milestone_record.amount_minor, milestone_record.currency));
  end if;
  if (baseline->>'due_at')::timestamptz is distinct from milestone_record.due_at then
    changes := changes || ('due date ' || coalesce(to_char((baseline->>'due_at')::timestamptz at time zone 'UTC', 'FMDD Mon YYYY'), 'none')
      || ' → ' || coalesce(to_char(milestone_record.due_at at time zone 'UTC', 'FMDD Mon YYYY'), 'none'));
  end if;
  if baseline->>'description' is distinct from milestone_record.description then
    changes := changes || 'description updated'::text;
  end if;

  actor_name := coalesce(public.notification_person_name(caller_id), 'The client');
  summary := case when cardinality(changes) = 0
    then actor_name || ' edited “' || milestone_record.title || '” and then changed it back.'
    else actor_name || ' changed “' || milestone_record.title || '”: ' || array_to_string(changes, '; ') || '.'
  end;

  if open_notice.id is not null then
    update public.notifications
    set body = left(summary, 1000),
        data = open_notice.data || jsonb_build_object('changes', to_jsonb(changes)),
        created_at = now()
    where id = open_notice.id;
    -- A single-event email still waiting to go out carries the latest summary.
    update public.notification_email_queue
    set template_data = template_data || jsonb_build_object('body', left(summary, 1000)), updated_at = now()
    where notification_id = open_notice.id
      and status = 'pending'
      and coalesce((template_data->>'batch_count')::integer, 1) = 1;
  else
    insert into public.notifications (user_id, notification_type, title, body, action_url, data)
    values (contract_record.freelancer_user_id, 'milestone_updated', 'Milestone updated', left(summary, 1000),
      '#contracts/' || contract_record.id::text,
      jsonb_build_object('contract_id', contract_record.id, 'milestone_id', p_milestone_id,
        'baseline', baseline, 'changes', to_jsonb(changes)));
  end if;
  return milestone_record;
end;
$$;
