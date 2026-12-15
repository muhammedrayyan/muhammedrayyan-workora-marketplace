-- Verified track record, scope-change guard and evidence-based disputes.
--
-- 1. Verified track record. track_record_compute(user) counts only real work
--    done on GoWorkora: completed contracts, milestones the client accepted
--    (approved or released after a submission), how many were accepted on the
--    first submission (no revision request), on-time delivery against the
--    milestone due date, repeat clients, and the done-means items met in the
--    latest delivery check of each accepted milestone (when
--    public.milestone_delivery_checks exists; the
--    function looks for it at run time, so it works before and after that
--    table is added). New freelancers get has_history = false, which the app
--    shows as "New — no verified history yet", never as a bad record.
--
--    Readable through:
--      public.freelancer_track_record(p_user_id uuid) -> jsonb
--        signed-in members (not signed-out visitors), for freelancers whose
--        profile is public in the marketplace, and the freelancer themself.
--      public.freelancer_track_records(p_user_ids uuid[])
--        -> table(user_id uuid, track_record jsonb)
--        batch form for talent matching (up to 200 ids; signed-in members or
--        the service role). Same visibility rules.
--      public.admin_freelancer_track_record(p_user_id uuid) -> jsonb
--        administrators with users.read (User 360).
--
-- 2. Scope-change guard. When the client sends a message in a contract
--    conversation, the app asks the ai-scope-check Edge Function to compare it
--    with the agreed milestones and done-means checklists (Claude when AI is
--    configured, a rule-based check otherwise). Every check is stored in
--    contract_scope_checks (service role writes only). Only the freelancer on
--    the contract sees "may be new work" results, through
--    list_conversation_scope_checks; the client never sees that their message
--    was flagged. Administrators with communications.case_read can list them.
--
-- 3. Change requests (contract_change_requests). The freelancer proposes a
--    title, description, price, due date and done-means checklist; the client
--    accepts (a new draft milestone is created through
--    create_contract_milestone, so it then follows normal funding; on a
--    fixed-price contract the contract value grows by the agreed price) or
--    declines with a note. Both sides are notified and a system note is
--    posted in the contract conversation.
--
-- 4. Evidence-based disputes. dispute_evidence_timeline (participants) and
--    admin_dispute_evidence (trust.read) return one ordered timeline:
--    agreed criteria and who agreed, submissions and versions, delivery check
--    results, revision requests, change requests, case events and relevant
--    message excerpts. Admins see message excerpts and scope checks only with
--    communications.case_read. AI case summaries (dispute_ai_summaries) are
--    internal to administrators with trust.manage: admin_begin_dispute_summary
--    records the request in the audit history and hands the evidence to the
--    ai-dispute-summary Edge Function, which stores the result. Members never
--    see them.
--
-- Re-runnable: every statement is idempotent.

-- ---------------------------------------------------------------------------
-- 0. AI request log: the full feature list shared by every AI feature.
-- ---------------------------------------------------------------------------
do $$
begin
  alter table public.ai_requests drop constraint if exists ai_requests_feature_check;
  alter table public.ai_requests add constraint ai_requests_feature_check
    check (feature in ('contract_plan','job_brief','progress_update','delivery_check','proposal_review','hiring_assistant','talent_match','criteria_suggest','scope_check','dispute_summary'));
end $$;

-- ---------------------------------------------------------------------------
-- Shared: delivery check rows for a set of milestones, when the table exists.
-- Each row is returned as JSON with a normalised criteria_met / criteria_total.
-- ---------------------------------------------------------------------------
create or replace function public.delivery_checks_for_milestones(p_milestone_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  found_rows jsonb := '[]'::jsonb;
begin
  if to_regclass('public.milestone_delivery_checks') is null or coalesce(cardinality(p_milestone_ids), 0) = 0 then
    return '[]'::jsonb;
  end if;
  execute 'select coalesce(jsonb_agg(to_jsonb(c)), ''[]''::jsonb) from public.milestone_delivery_checks c where c.milestone_id = any($1)'
    into found_rows using p_milestone_ids;
  return coalesce((
    select jsonb_agg(item || jsonb_build_object(
      'criteria_total', coalesce(
        case when item->>'criteria_total' ~ '^\d+$' then (item->>'criteria_total')::int end,
        case when jsonb_typeof(item->'results') = 'array' then jsonb_array_length(item->'results') end,
        case when jsonb_typeof(item->'criteria') = 'array' then jsonb_array_length(item->'criteria') end,
        0),
      'criteria_met', coalesce(
        case when item->>'criteria_met' ~ '^\d+$' then (item->>'criteria_met')::int end,
        (select count(*)::int from jsonb_array_elements(case when jsonb_typeof(coalesce(item->'results', item->'criteria')) = 'array' then coalesce(item->'results', item->'criteria') else '[]'::jsonb end) result
          where lower(coalesce(result->>'status', result->>'verdict', result->>'result', '')) in ('met', 'pass', 'passed', 'yes')
             or lower(coalesce(result->>'met', '')) = 'true'),
        0),
      'checked_at', coalesce(item->>'created_at', item->>'checked_at')
    ))
    from jsonb_array_elements(found_rows) item
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.delivery_checks_for_milestones(uuid[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Verified track record.
-- ---------------------------------------------------------------------------
create or replace function public.track_record_compute(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  completed_contracts integer := 0;
  client_count integer := 0;
  repeat_count integer := 0;
  accepted integer := 0;
  first_pass integer := 0;
  dated integer := 0;
  on_time integer := 0;
  accepted_ids uuid[] := '{}';
  checks jsonb := '[]'::jsonb;
  checked integer := 0;
  met integer := 0;
  total integer := 0;
begin
  select count(*) filter (where contract.status = 'completed')
  into completed_contracts
  from public.contracts contract
  where contract.freelancer_user_id = p_user_id;

  select count(*), count(*) filter (where hires >= 2)
  into client_count, repeat_count
  from (
    select contract.client_user_id, count(*) as hires
    from public.contracts contract
    where contract.freelancer_user_id = p_user_id
      and contract.status in ('active', 'paused', 'completed', 'disputed')
    group by contract.client_user_id
  ) clients;

  with accepted_milestones as (
    select milestone.id, milestone.due_at,
      (select min(deliverable.created_at) from public.deliverables deliverable where deliverable.milestone_id = milestone.id) as first_submitted_at,
      exists (
        select 1 from public.contract_events event
        where event.contract_id = milestone.contract_id
          and event.event_type = 'milestone_revision_requested'
          and event.metadata->>'milestone_id' = milestone.id::text
      ) as had_revision
    from public.milestones milestone
    join public.contracts contract on contract.id = milestone.contract_id
    where contract.freelancer_user_id = p_user_id
      and milestone.status in ('approved', 'released')
      and exists (select 1 from public.deliverables deliverable where deliverable.milestone_id = milestone.id)
  )
  select count(*), count(*) filter (where not had_revision),
    count(*) filter (where due_at is not null),
    count(*) filter (where due_at is not null and first_submitted_at <= due_at),
    coalesce(array_agg(id), '{}')
  into accepted, first_pass, dated, on_time, accepted_ids
  from accepted_milestones;

  -- The latest delivery check of each accepted milestone (the work the client accepted).
  checks := public.delivery_checks_for_milestones(accepted_ids);
  select count(*), coalesce(sum((latest->>'criteria_met')::int), 0), coalesce(sum((latest->>'criteria_total')::int), 0)
  into checked, met, total
  from (
    select distinct on (item->>'milestone_id') item as latest
    from jsonb_array_elements(checks) item
    where (item->>'criteria_total')::int > 0
    order by item->>'milestone_id', item->>'checked_at' desc
  ) latest_checks;

  return jsonb_build_object(
    'user_id', p_user_id,
    'has_history', accepted > 0 or completed_contracts > 0,
    'completed_contracts', completed_contracts,
    'milestones_accepted', accepted,
    'first_pass_accepted', first_pass,
    'first_pass_rate', case when accepted > 0 then round(first_pass * 100.0 / accepted) end,
    'due_dated_milestones', dated,
    'on_time', on_time,
    'on_time_rate', case when dated > 0 then round(on_time * 100.0 / dated) end,
    'clients', client_count,
    'repeat_clients', repeat_count,
    'delivery_checks', case when checked > 0 then jsonb_build_object(
      'checked_submissions', checked, 'criteria_met', met, 'criteria_total', total,
      'rate', case when total > 0 then round(met * 100.0 / total) end) end,
    'method_version', 1,
    'computed_at', now()
  );
end;
$$;
revoke all on function public.track_record_compute(uuid) from public, anon, authenticated;

-- Whether the caller may read this freelancer's track record.
create or replace function public.can_view_track_record(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt()->>'role') = 'service_role', false)
    or (
      public.current_active_user() is not null
      and (
        p_user_id = public.current_active_user()
        or public.is_admin()
        or exists (select 1 from public.freelancer_public_profiles profile where profile.user_id = p_user_id)
      )
    )
$$;
revoke all on function public.can_view_track_record(uuid) from public, anon, authenticated;

create or replace function public.freelancer_track_record(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.current_active_user() is null then
    raise exception 'Sign in to see a verified track record' using errcode = '42501';
  end if;
  if not public.can_view_track_record(p_user_id) then
    raise exception 'This track record is not available' using errcode = '42501';
  end if;
  return public.track_record_compute(p_user_id);
end;
$$;
revoke all on function public.freelancer_track_record(uuid) from public, anon, authenticated;
grant execute on function public.freelancer_track_record(uuid) to authenticated;

create or replace function public.freelancer_track_records(p_user_ids uuid[])
returns table (user_id uuid, track_record jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.current_active_user() is null and coalesce((select auth.jwt()->>'role'), '') <> 'service_role' then
    raise exception 'Sign in to see verified track records' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_user_ids), 0) > 200 then
    raise exception 'Ask for up to 200 freelancers at a time' using errcode = '22023';
  end if;
  return query
  select ids.id, public.track_record_compute(ids.id)
  from (select distinct unnest(coalesce(p_user_ids, '{}'::uuid[])) as id) ids
  where public.can_view_track_record(ids.id)
    and exists (select 1 from public.freelancer_profiles profile where profile.user_id = ids.id);
end;
$$;
revoke all on function public.freelancer_track_records(uuid[]) from public, anon, authenticated;
grant execute on function public.freelancer_track_records(uuid[]) to authenticated, service_role;

create or replace function public.admin_freelancer_track_record(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('users.read', false);
  if not exists (select 1 from public.freelancer_profiles profile where profile.user_id = p_user_id) then
    return null;
  end if;
  return public.track_record_compute(p_user_id);
end;
$$;
revoke all on function public.admin_freelancer_track_record(uuid) from public, anon, authenticated;
grant execute on function public.admin_freelancer_track_record(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Scope checks on client messages in contract conversations.
-- ---------------------------------------------------------------------------
create table if not exists public.contract_scope_checks (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null unique references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  contract_id uuid not null references public.contracts(id) on delete cascade,
  client_user_id uuid not null,
  freelancer_user_id uuid not null,
  is_new_work boolean not null,
  confidence smallint not null check (confidence between 0 and 100),
  reasons jsonb not null default '[]'::jsonb check (jsonb_typeof(reasons) = 'array' and jsonb_array_length(reasons) <= 5),
  suggestion jsonb not null default '{}'::jsonb check (jsonb_typeof(suggestion) = 'object'),
  source text not null check (source in ('ai', 'rules')),
  status text not null default 'open' check (status in ('open', 'dismissed', 'converted')),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists contract_scope_checks_contract_idx on public.contract_scope_checks (contract_id, created_at desc);
create index if not exists contract_scope_checks_client_idx on public.contract_scope_checks (client_user_id, created_at desc);
alter table public.contract_scope_checks enable row level security;
alter table public.contract_scope_checks force row level security;
revoke all on public.contract_scope_checks from public, anon, authenticated;
grant all on public.contract_scope_checks to service_role;
-- Admin "view as user" sessions are read-only: dismissing a card is a write.
drop trigger if exists zz_guard_admin_view_session on public.contract_scope_checks;
create trigger zz_guard_admin_view_session before insert or update or delete on public.contract_scope_checks
  for each row execute function public.guard_admin_view_session_writes();
comment on table public.contract_scope_checks is 'Scope check of each client message in a contract conversation (ai-scope-check function). Freelancer-only results via list_conversation_scope_checks; admins with communications.case_read via admin_list_scope_checks.';

-- The freelancer's open "may be new work" cards for one conversation.
create or replace function public.list_conversation_scope_checks(p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
begin
  if caller_id is null or not public.can_access_conversation(p_conversation_id) then
    raise exception 'Not authorized for this conversation' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', check_row.id, 'message_id', check_row.message_id, 'contract_id', check_row.contract_id,
      'confidence', check_row.confidence, 'reasons', check_row.reasons, 'suggestion', check_row.suggestion,
      'source', check_row.source, 'status', check_row.status, 'created_at', check_row.created_at
    ) order by check_row.created_at)
    from public.contract_scope_checks check_row
    where check_row.conversation_id = p_conversation_id
      and check_row.freelancer_user_id = caller_id
      and check_row.is_new_work
      and check_row.status = 'open'
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.list_conversation_scope_checks(uuid) from public, anon, authenticated;
grant execute on function public.list_conversation_scope_checks(uuid) to authenticated;

create or replace function public.dismiss_scope_check(p_check_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  update public.contract_scope_checks
  set status = 'dismissed', resolved_at = now()
  where id = p_check_id and freelancer_user_id = caller_id and status = 'open';
  if not found then raise exception 'This suggestion is no longer open' using errcode = 'P0002'; end if;
end;
$$;
revoke all on function public.dismiss_scope_check(uuid) from public, anon, authenticated;
grant execute on function public.dismiss_scope_check(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Change requests.
-- ---------------------------------------------------------------------------
create table if not exists public.contract_change_requests (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  proposed_by_user_id uuid not null,
  scope_check_id uuid references public.contract_scope_checks(id) on delete set null,
  source_message_id uuid references public.messages(id) on delete set null,
  title text not null check (length(trim(title)) between 3 and 180),
  description text not null default '' check (length(description) <= 4000),
  amount_minor bigint not null check (amount_minor > 0 and amount_minor <= 100000000),
  currency text not null default 'USD',
  due_at timestamptz,
  done_means text[] not null default '{}' check (cardinality(done_means) <= 10),
  prefill_source text not null default 'manual' check (prefill_source in ('ai', 'rules', 'manual')),
  status text not null default 'proposed' check (status in ('proposed', 'accepted', 'declined', 'withdrawn')),
  response_note text check (response_note is null or length(response_note) <= 2000),
  responded_by_user_id uuid,
  responded_at timestamptz,
  milestone_id uuid references public.milestones(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- New contracts are USD only; the request uses its contract's currency so the
-- milestone it creates matches (a few early contracts predate USD-only).
alter table public.contract_change_requests drop constraint if exists contract_change_requests_currency_check;
alter table public.contract_change_requests add constraint contract_change_requests_currency_check check (currency ~ '^[A-Z]{3}$');
create index if not exists contract_change_requests_contract_idx on public.contract_change_requests (contract_id, created_at desc);
create index if not exists contract_change_requests_status_idx on public.contract_change_requests (status, created_at desc);
alter table public.contract_change_requests enable row level security;
alter table public.contract_change_requests force row level security;
revoke all on public.contract_change_requests from public, anon, authenticated;
grant select on public.contract_change_requests to authenticated;
grant all on public.contract_change_requests to service_role;

-- Participants only (the client side's company managers included); admins use admin_list_change_requests.
drop policy if exists contract_change_requests_select_participants on public.contract_change_requests;
create policy contract_change_requests_select_participants on public.contract_change_requests for select to authenticated
using (public.can_access_contract(contract_id) and not (select public.is_admin()));

drop trigger if exists zz_guard_admin_view_session on public.contract_change_requests;
create trigger zz_guard_admin_view_session before insert or update or delete on public.contract_change_requests
  for each row execute function public.guard_admin_view_session_writes();
comment on table public.contract_change_requests is 'Freelancer-proposed extra work on a contract. Accepting creates a draft milestone with the agreed terms.';

-- Posts a short platform note in the contract conversation; never blocks the action.
create or replace function public.post_contract_system_note(p_contract_id uuid, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  thread_id uuid;
begin
  thread_id := public.ensure_contract_conversation(p_contract_id);
  insert into public.messages (conversation_id, sender_user_id, body, message_type, client_generated_id)
  values (thread_id, auth.uid(), left(p_body, 2000), 'system', gen_random_uuid());
  update public.conversations set last_message_at = now(), updated_at = now() where id = thread_id;
exception when others then
  null;
end;
$$;
revoke all on function public.post_contract_system_note(uuid, text) from public, anon, authenticated;

create or replace function public.change_request_json(p_request public.contract_change_requests)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(p_request) || jsonb_build_object(
    'proposed_by_name', (select coalesce(nullif(profile.display_name, ''), profile.full_name) from public.profiles profile where profile.id = p_request.proposed_by_user_id),
    'responded_by_name', (select coalesce(nullif(profile.display_name, ''), profile.full_name) from public.profiles profile where profile.id = p_request.responded_by_user_id)
  )
$$;
revoke all on function public.change_request_json(public.contract_change_requests) from public, anon, authenticated;

create or replace function public.propose_contract_change_request(
  p_contract_id uuid,
  p_title text,
  p_description text,
  p_amount_minor bigint,
  p_due_at timestamptz,
  p_done_means text[],
  p_scope_check_id uuid default null,
  p_prefill_source text default 'manual'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  contract_record public.contracts%rowtype;
  check_record public.contract_scope_checks%rowtype;
  criteria text[];
  request_record public.contract_change_requests%rowtype;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into contract_record from public.contracts where id = p_contract_id for update;
  if not found then raise exception 'Contract not found' using errcode = 'P0002'; end if;
  if caller_id <> contract_record.freelancer_user_id then
    raise exception 'Only the freelancer on this contract can propose a change request' using errcode = '42501';
  end if;
  if contract_record.status not in ('pending_funding', 'active', 'paused') then
    raise exception 'This contract cannot take new work right now' using errcode = '23514';
  end if;
  if length(trim(coalesce(p_title, ''))) not between 3 and 180 then
    raise exception 'Give the change request a short title' using errcode = '23514';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 or p_amount_minor > 100000000 then
    raise exception 'Set a price for the extra work' using errcode = '23514';
  end if;
  if p_due_at is not null and p_due_at <= now() then
    raise exception 'The due date must be in the future' using errcode = '23514';
  end if;
  select coalesce(array_agg(left(trim(item), 300)) filter (where length(trim(item)) >= 3), '{}')
  into criteria from unnest(coalesce(p_done_means, '{}'::text[])) item;
  if cardinality(criteria) > 10 then
    raise exception 'Use at most ten done-means items' using errcode = '22023';
  end if;
  if (select count(*) from public.contract_change_requests where contract_id = p_contract_id and status = 'proposed') >= 5 then
    raise exception 'This contract already has five change requests waiting. Wait for the client to answer them first.' using errcode = '23514';
  end if;
  if p_scope_check_id is not null then
    select * into check_record from public.contract_scope_checks
    where id = p_scope_check_id and contract_id = p_contract_id and freelancer_user_id = caller_id;
    if not found then raise exception 'That suggestion does not belong to this contract' using errcode = '42501'; end if;
    update public.contract_scope_checks set status = 'converted', resolved_at = now() where id = p_scope_check_id;
  end if;

  insert into public.contract_change_requests (
    contract_id, proposed_by_user_id, scope_check_id, source_message_id, title, description,
    amount_minor, currency, due_at, done_means, prefill_source
  ) values (
    p_contract_id, caller_id, p_scope_check_id, check_record.message_id, trim(p_title), left(coalesce(trim(p_description), ''), 4000),
    p_amount_minor, contract_record.currency, p_due_at, criteria,
    case when p_prefill_source in ('ai', 'rules', 'manual') then p_prefill_source else 'manual' end
  ) returning * into request_record;

  insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
  values (p_contract_id, caller_id, 'change_request_proposed', jsonb_build_object(
    'change_request_id', request_record.id, 'title', request_record.title, 'amount_minor', request_record.amount_minor));
  perform public.notify_member_safely(contract_record.client_user_id, 'change_request_proposed', 'New change request',
    public.notification_person_name(caller_id) || ' proposed extra work: ' || request_record.title || ' for '
      || public.notification_money(request_record.amount_minor, request_record.currency) || '.',
    '#contracts/' || p_contract_id::text,
    jsonb_build_object('contract_id', p_contract_id, 'change_request_id', request_record.id));
  perform public.post_contract_system_note(p_contract_id, 'Change request sent: “' || request_record.title || '” for '
    || public.notification_money(request_record.amount_minor, request_record.currency) || '. The client can accept or decline it on the contract page.');
  return public.change_request_json(request_record);
end;
$$;
revoke all on function public.propose_contract_change_request(uuid, text, text, bigint, timestamptz, text[], uuid, text) from public, anon, authenticated;
grant execute on function public.propose_contract_change_request(uuid, text, text, bigint, timestamptz, text[], uuid, text) to authenticated;

create or replace function public.withdraw_contract_change_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  request_record public.contract_change_requests%rowtype;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  update public.contract_change_requests
  set status = 'withdrawn', responded_at = now(), responded_by_user_id = caller_id, updated_at = now()
  where id = p_request_id and proposed_by_user_id = caller_id and status = 'proposed'
  returning * into request_record;
  if not found then raise exception 'This change request can no longer be withdrawn' using errcode = 'P0002'; end if;
  insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
  values (request_record.contract_id, caller_id, 'change_request_withdrawn', jsonb_build_object('change_request_id', request_record.id, 'title', request_record.title));
  return public.change_request_json(request_record);
end;
$$;
revoke all on function public.withdraw_contract_change_request(uuid) from public, anon, authenticated;
grant execute on function public.withdraw_contract_change_request(uuid) to authenticated;

create or replace function public.respond_contract_change_request(p_request_id uuid, p_accept boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  request_record public.contract_change_requests%rowtype;
  contract_record public.contracts%rowtype;
  milestone_record public.milestones%rowtype;
  note text := nullif(left(trim(coalesce(p_note, '')), 2000), '');
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into request_record from public.contract_change_requests where id = p_request_id for update;
  if not found then raise exception 'Change request not found' using errcode = 'P0002'; end if;
  select * into contract_record from public.contracts where id = request_record.contract_id for update;
  if caller_id <> contract_record.client_user_id then
    raise exception 'Only the client on this contract can answer a change request' using errcode = '42501';
  end if;
  if request_record.status <> 'proposed' then
    raise exception 'This change request was already answered' using errcode = '23514';
  end if;

  if p_accept then
    if contract_record.status not in ('pending_funding', 'active', 'paused') then
      raise exception 'This contract cannot take new milestones right now' using errcode = '23514';
    end if;
    if request_record.due_at is not null and request_record.due_at <= now() then
      raise exception 'The proposed due date has passed. Decline with a note so the freelancer can send an updated change request.' using errcode = '23514';
    end if;
    -- Agreed extra work raises a fixed-price contract's value by its price.
    if contract_record.contract_type <> 'hourly' and coalesce(contract_record.total_value_minor, 0) > 0 then
      update public.contracts set total_value_minor = total_value_minor + request_record.amount_minor where id = contract_record.id;
    end if;
    milestone_record := public.create_contract_milestone(
      contract_record.id, request_record.title, request_record.description, request_record.amount_minor, request_record.due_at);
    perform set_config('workora.criteria_source', case when request_record.prefill_source = 'manual' then 'manual' else request_record.prefill_source end, true);
    update public.milestones set acceptance_criteria = request_record.done_means where id = milestone_record.id;
    -- The freelancer wrote this checklist and the client just accepted it, so
    -- both sides have agreed it (verified-delivery agreement columns, when present).
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'milestones' and column_name = 'criteria_freelancer_agreed_at')
      and cardinality(request_record.done_means) > 0 then
      perform set_config('workora.allow_criteria_agreement', 'on', true);
      execute 'update public.milestones set criteria_freelancer_agreed_at = $1, criteria_freelancer_agreed_by = $2 where id = $3'
        using request_record.created_at, request_record.proposed_by_user_id, milestone_record.id;
      perform set_config('workora.allow_criteria_agreement', '', true);
    end if;
    perform set_config('workora.criteria_source', '', true);
    update public.contract_change_requests
    set status = 'accepted', response_note = note, responded_by_user_id = caller_id, responded_at = now(),
        milestone_id = milestone_record.id, updated_at = now()
    where id = p_request_id returning * into request_record;
    insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
    values (contract_record.id, caller_id, 'change_request_accepted', jsonb_build_object(
      'change_request_id', request_record.id, 'milestone_id', milestone_record.id, 'title', request_record.title, 'amount_minor', request_record.amount_minor));
    perform public.notify_member_safely(contract_record.freelancer_user_id, 'change_request_accepted', 'Change request accepted',
      '“' || request_record.title || '” is now a draft milestone. Work starts once the client funds it.',
      '#contracts/' || contract_record.id::text,
      jsonb_build_object('contract_id', contract_record.id, 'change_request_id', request_record.id, 'milestone_id', milestone_record.id));
    perform public.post_contract_system_note(contract_record.id, 'Change request accepted: “' || request_record.title
      || '” was added as a draft milestone. Work starts once it is funded.');
  else
    if note is null or length(note) < 5 then
      raise exception 'Add a short note so the freelancer knows why' using errcode = '23514';
    end if;
    update public.contract_change_requests
    set status = 'declined', response_note = note, responded_by_user_id = caller_id, responded_at = now(), updated_at = now()
    where id = p_request_id returning * into request_record;
    insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
    values (contract_record.id, caller_id, 'change_request_declined', jsonb_build_object(
      'change_request_id', request_record.id, 'title', request_record.title, 'reason', note));
    perform public.notify_member_safely(contract_record.freelancer_user_id, 'change_request_declined', 'Change request declined',
      '“' || request_record.title || '”: ' || note,
      '#contracts/' || contract_record.id::text,
      jsonb_build_object('contract_id', contract_record.id, 'change_request_id', request_record.id));
    perform public.post_contract_system_note(contract_record.id, 'Change request declined: “' || request_record.title || '”. Note from the client: ' || note);
  end if;
  return public.change_request_json(request_record);
end;
$$;
revoke all on function public.respond_contract_change_request(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.respond_contract_change_request(uuid, boolean, text) to authenticated;

create or replace function public.list_contract_change_requests(p_contract_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.current_active_user() is null or not public.can_access_contract(p_contract_id) or public.is_admin() then
    raise exception 'Not authorized for this contract' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(public.change_request_json(request) order by request.created_at desc)
    from public.contract_change_requests request
    where request.contract_id = p_contract_id
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.list_contract_change_requests(uuid) from public, anon, authenticated;
grant execute on function public.list_contract_change_requests(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Evidence timeline for disputes.
-- ---------------------------------------------------------------------------
create table if not exists public.dispute_ai_summaries (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null references public.disputes(id) on delete cascade,
  summary jsonb not null check (jsonb_typeof(summary) = 'object'),
  source text not null check (source in ('ai', 'rules')),
  model text,
  requested_by_user_id uuid not null,
  admin_action_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists dispute_ai_summaries_dispute_idx on public.dispute_ai_summaries (dispute_id, created_at desc);
alter table public.dispute_ai_summaries enable row level security;
alter table public.dispute_ai_summaries force row level security;
revoke all on public.dispute_ai_summaries from public, anon, authenticated;
grant all on public.dispute_ai_summaries to service_role;
comment on table public.dispute_ai_summaries is 'Internal case summaries for administrators with trust.manage. Never shown to members.';

create or replace function public.dispute_evidence_build(p_dispute_id uuid, p_include_messages boolean, p_include_scope boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  dispute_record public.disputes%rowtype;
  contract_record public.contracts%rowtype;
  milestone_ids uuid[];
  checks jsonb;
  items jsonb := '[]'::jsonb;
  milestones jsonb;
  messages jsonb := '[]'::jsonb;
  scope jsonb := null;
  who text;
begin
  select * into dispute_record from public.disputes where id = p_dispute_id;
  if not found then return null; end if;
  select * into contract_record from public.contracts where id = dispute_record.contract_id;
  select coalesce(array_agg(id order by sequence), '{}') into milestone_ids from public.milestones where contract_id = contract_record.id;
  checks := public.delivery_checks_for_milestones(milestone_ids);

  -- Milestones with the terms both sides agreed to.
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', milestone.id, 'title', milestone.title, 'description', left(milestone.description, 1000),
    'amount_minor', milestone.amount_minor, 'currency', milestone.currency, 'status', milestone.status,
    'due_at', milestone.due_at, 'acceptance_criteria', to_jsonb(milestone.acceptance_criteria),
    'in_dispute', milestone.id = dispute_record.milestone_id,
    'created_at', milestone.created_at,
    'funded_at', milestone.funded_at,
    'submitted_at', milestone.submitted_at, 'approved_at', milestone.approved_at,
    'versions', (select count(*) from public.deliverables deliverable where deliverable.milestone_id = milestone.id),
    'agreed_by', jsonb_build_object(
      -- Done-means agreement columns come from the verified-delivery migration; read them as JSON so this works either way.
      'criteria_client', case when to_jsonb(milestone)->>'criteria_client_agreed_at' is not null then 'Client agreed the done-means on ' || to_char((to_jsonb(milestone)->>'criteria_client_agreed_at')::timestamptz at time zone 'UTC', 'DD Mon YYYY') end,
      'criteria_freelancer', case when to_jsonb(milestone)->>'criteria_freelancer_agreed_at' is not null then 'Freelancer agreed the done-means on ' || to_char((to_jsonb(milestone)->>'criteria_freelancer_agreed_at')::timestamptz at time zone 'UTC', 'DD Mon YYYY') end,
      'client', case when milestone.funded_at is not null then 'Funded on ' || to_char(milestone.funded_at at time zone 'UTC', 'DD Mon YYYY') else null end,
      'freelancer', (select 'Started work on ' || to_char(event.created_at at time zone 'UTC', 'DD Mon YYYY') from public.contract_events event
        where event.contract_id = contract_record.id and event.event_type = 'milestone_work_started' and event.metadata->>'milestone_id' = milestone.id::text
        order by event.created_at limit 1),
      'source', (select case when exists (select 1 from public.contract_change_requests request where request.milestone_id = milestone.id) then 'change_request'
        when exists (select 1 from public.contract_events event where event.contract_id = contract_record.id and event.event_type = 'plan_applied') then 'plan' else 'manual' end)
    )
  ) order by milestone.sequence), '[]'::jsonb)
  into milestones
  from public.milestones milestone where milestone.contract_id = contract_record.id;

  -- Contract events that show agreement, delivery and review.
  items := items || coalesce((
    select jsonb_agg(jsonb_build_object(
      'at', event.created_at,
      'kind', case
        when event.event_type in ('contract_created', 'plan_applied', 'milestone_created', 'milestone_payment_funded', 'milestone_work_started') then 'agreement'
        when event.event_type = 'milestone_revision_requested' then 'revision'
        when event.event_type in ('milestone_approved', 'milestone_payment_released') then 'acceptance'
        when event.event_type like 'change_request_%' then 'change_request'
        else 'contract' end,
      'actor', case when event.actor_user_id = contract_record.client_user_id then 'client'
        when event.actor_user_id = contract_record.freelancer_user_id then 'freelancer' else 'goworkora' end,
      'title', case event.event_type
        when 'contract_created' then 'Contract started from the accepted offer'
        when 'plan_applied' then 'Delivery plan with done-means checklists added'
        when 'milestone_created' then 'Milestone added: ' || coalesce(event.metadata->>'title', '')
        when 'milestone_payment_funded' then 'Client funded the milestone (agreeing to its terms)'
        when 'milestone_work_started' then 'Freelancer started work on the agreed terms'
        when 'milestone_revision_requested' then 'Client asked for changes'
        when 'milestone_approved' then 'Client approved the milestone'
        when 'milestone_payment_released' then 'Payment released'
        when 'milestone_cancelled' then 'Milestone cancelled'
        when 'milestone_payment_refunded' then 'Milestone refunded'
        when 'change_request_proposed' then 'Change request proposed: ' || coalesce(event.metadata->>'title', '')
        when 'change_request_accepted' then 'Change request accepted: ' || coalesce(event.metadata->>'title', '')
        when 'change_request_declined' then 'Change request declined: ' || coalesce(event.metadata->>'title', '')
        when 'change_request_withdrawn' then 'Change request withdrawn: ' || coalesce(event.metadata->>'title', '')
        when 'contract_dispute_hold' then 'Contract put on hold for the dispute'
        when 'contract_deadline_changed' then 'Contract deadline changed'
        else initcap(replace(event.event_type, '_', ' ')) end,
      'detail', left(coalesce(nullif(event.metadata->>'reason', ''), event.metadata->>'offer_terms', ''), 600),
      'milestone_id', event.metadata->>'milestone_id'
    ))
    from public.contract_events event
    where event.contract_id = contract_record.id
      and event.event_type in ('contract_created', 'plan_applied', 'milestone_created', 'milestone_payment_funded', 'milestone_work_started',
        'milestone_revision_requested', 'milestone_approved', 'milestone_payment_released', 'milestone_cancelled', 'milestone_payment_refunded',
        'change_request_proposed', 'change_request_accepted', 'change_request_declined', 'change_request_withdrawn',
        'contract_paused', 'contract_resumed', 'contract_deadline_changed', 'contract_dispute_hold')
  ), '[]'::jsonb);

  -- Each submitted version.
  items := items || coalesce((
    select jsonb_agg(jsonb_build_object(
      'at', deliverable.created_at, 'kind', 'submission',
      'actor', case when deliverable.submitted_by_user_id = contract_record.freelancer_user_id then 'freelancer' else 'client' end,
      'title', 'Submitted version ' || deliverable.version_number || ' of “' || milestone.title || '”',
      'detail', left(concat_ws(' · ', nullif(trim(deliverable.message), ''), case when deliverable.file_name is not null then 'File: ' || deliverable.file_name end), 600),
      'milestone_id', milestone.id
    ))
    from public.deliverables deliverable
    join public.milestones milestone on milestone.id = deliverable.milestone_id
    where milestone.contract_id = contract_record.id
  ), '[]'::jsonb);

  -- Delivery check results per submission.
  items := items || coalesce((
    select jsonb_agg(jsonb_build_object(
      'at', coalesce(item->>'checked_at', now()::text)::timestamptz, 'kind', 'delivery_check', 'actor', 'goworkora',
      'title', 'Delivery check: ' || (item->>'criteria_met') || ' of ' || (item->>'criteria_total') || ' done-means items met',
      'detail', left(coalesce(item->>'summary', item->>'overall', item->>'verdict', ''), 600),
      'source', coalesce(item->>'source', 'rules'),
      'milestone_id', item->>'milestone_id'
    ))
    from jsonb_array_elements(checks) item
  ), '[]'::jsonb);

  -- The dispute's own public record.
  items := items || coalesce((
    select jsonb_agg(jsonb_build_object(
      'at', event.created_at, 'kind', 'dispute',
      'actor', case when event.actor_user_id = contract_record.client_user_id then 'client'
        when event.actor_user_id = contract_record.freelancer_user_id then 'freelancer' else 'goworkora' end,
      'title', case when event.to_status is not null then 'Case ' || replace(event.to_status, '_', ' ') else initcap(replace(event.event_type, '_', ' ')) end,
      'detail', left(coalesce(event.public_note, ''), 600)
    ))
    from public.dispute_events event where event.dispute_id = p_dispute_id
  ), '[]'::jsonb);

  -- Message excerpts that talk about scope, delivery, dates or money.
  if p_include_messages then
    select coalesce(jsonb_agg(row_data order by (row_data->>'at')), '[]'::jsonb) into messages
    from (
      select jsonb_build_object(
        'at', message.created_at, 'kind', 'message',
        'actor', case when message.message_type = 'system' then 'goworkora' when message.sender_user_id = contract_record.client_user_id then 'client'
          when message.sender_user_id = contract_record.freelancer_user_id then 'freelancer' else 'goworkora' end,
        'title', case when message.message_type = 'system' then 'GoWorkora note' else 'Message' end,
        'detail', left(message.body, 320),
        'flagged_new_work', exists (select 1 from public.contract_scope_checks check_row where check_row.message_id = message.id and check_row.is_new_work)
      ) as row_data
      from public.messages message
      join public.conversations conversation on conversation.id = message.conversation_id
      where conversation.contract_id = contract_record.id
        and length(trim(message.body)) > 0
        and (
          exists (select 1 from public.contract_scope_checks check_row where check_row.message_id = message.id and check_row.is_new_work)
          or message.body ~* '(deadline|due|late|delay|revis|change|scope|extra|also|additional|refund|pay|paid|invoice|approve|accept|reject|missing|broken|bug|deliver|submit|done|finish|criteria|requirement|agreed|dispute)'
        )
      order by message.created_at desc
      limit 25
    ) recent;
    items := items || messages;
  end if;

  if p_include_scope then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', check_row.id, 'message_id', check_row.message_id, 'is_new_work', check_row.is_new_work,
      'confidence', check_row.confidence, 'reasons', check_row.reasons, 'source', check_row.source,
      'status', check_row.status, 'created_at', check_row.created_at,
      'contract_title', contract_record.title, 'message_excerpt', left(message.body, 280)
    ) order by check_row.created_at desc), '[]'::jsonb)
    into scope from public.contract_scope_checks check_row
    join public.messages message on message.id = check_row.message_id
    where check_row.contract_id = contract_record.id;
  end if;

  return jsonb_build_object(
    'dispute', jsonb_build_object('id', dispute_record.id, 'status', dispute_record.status, 'category', dispute_record.category,
      'reason', dispute_record.reason, 'milestone_id', dispute_record.milestone_id, 'created_at', dispute_record.created_at,
      'opened_by', case when dispute_record.opened_by_user_id = contract_record.client_user_id then 'client'
        when dispute_record.opened_by_user_id = contract_record.freelancer_user_id then 'freelancer' else 'goworkora' end),
    'contract', jsonb_build_object('id', contract_record.id, 'title', contract_record.title, 'contract_type', contract_record.contract_type,
      'status', contract_record.status, 'currency', contract_record.currency, 'total_value_minor', contract_record.total_value_minor,
      'started_at', contract_record.started_at, 'deadline_at', contract_record.deadline_at,
      'client_name', public.notification_person_name(contract_record.client_user_id),
      'freelancer_name', public.notification_person_name(contract_record.freelancer_user_id)),
    'milestones', milestones,
    'delivery_checks_available', to_regclass('public.milestone_delivery_checks') is not null,
    'change_requests', coalesce((select jsonb_agg(jsonb_build_object(
      'id', request.id, 'title', request.title, 'amount_minor', request.amount_minor, 'currency', request.currency,
      'status', request.status, 'due_at', request.due_at, 'done_means', to_jsonb(request.done_means),
      'response_note', request.response_note, 'milestone_id', request.milestone_id, 'created_at', request.created_at, 'responded_at', request.responded_at
    ) order by request.created_at) from public.contract_change_requests request where request.contract_id = contract_record.id), '[]'::jsonb),
    'timeline', coalesce((select jsonb_agg(item order by (item->>'at')::timestamptz) from jsonb_array_elements(items) item), '[]'::jsonb),
    'messages_included', p_include_messages,
    'scope_checks', scope
  );
end;
$$;
revoke all on function public.dispute_evidence_build(uuid, boolean, boolean) from public, anon, authenticated;

-- Participants: the shared record, without internal notes, scope checks or summaries.
create or replace function public.dispute_evidence_timeline(p_dispute_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  party boolean;
begin
  if caller_id is null or public.is_admin() or not public.can_access_dispute(p_dispute_id) then
    raise exception 'Not authorized for this dispute' using errcode = '42501';
  end if;
  select caller_id in (contract.client_user_id, contract.freelancer_user_id) into party
  from public.disputes dispute join public.contracts contract on contract.id = dispute.contract_id
  where dispute.id = p_dispute_id;
  return public.dispute_evidence_build(p_dispute_id, coalesce(party, false), false);
end;
$$;
revoke all on function public.dispute_evidence_timeline(uuid) from public, anon, authenticated;
grant execute on function public.dispute_evidence_timeline(uuid) to authenticated;

create or replace function public.admin_dispute_evidence(p_dispute_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  can_read_messages boolean;
  result jsonb;
begin
  perform public.require_admin_permission('trust.read', false);
  can_read_messages := public.admin_has_permission('communications.case_read');
  result := public.dispute_evidence_build(p_dispute_id, can_read_messages, can_read_messages);
  if result is null then return null; end if;
  return result || jsonb_build_object(
    'can_summarise', public.admin_has_permission('trust.manage'),
    'summaries', case when public.admin_has_permission('trust.manage') then coalesce((
      select jsonb_agg(jsonb_build_object('id', summary.id, 'summary', summary.summary, 'source', summary.source,
        'model', summary.model, 'created_at', summary.created_at,
        'requested_by', public.notification_person_name(summary.requested_by_user_id)) order by summary.created_at desc)
      from (select * from public.dispute_ai_summaries where dispute_id = p_dispute_id order by created_at desc limit 3) summary
    ), '[]'::jsonb) end
  );
end;
$$;
revoke all on function public.admin_dispute_evidence(uuid) from public, anon, authenticated;
grant execute on function public.admin_dispute_evidence(uuid) to authenticated;

-- Called by the ai-dispute-summary function as the administrator: checks
-- trust.manage, records the request in the audit history and returns the
-- evidence the summary is built from.
create or replace function public.admin_begin_dispute_summary(p_dispute_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  can_read_messages boolean;
  evidence jsonb;
  action_id uuid;
begin
  perform public.require_admin_permission('trust.manage', true);
  if not exists (select 1 from public.disputes where id = p_dispute_id) then
    raise exception 'Dispute not found' using errcode = 'P0002';
  end if;
  can_read_messages := public.admin_has_permission('communications.case_read');
  evidence := public.dispute_evidence_build(p_dispute_id, can_read_messages, false);
  action_id := public.append_admin_action('dispute.ai_summary_requested', 'disputes', p_dispute_id, null,
    'Generated an internal evidence summary to review this dispute case', null, null,
    jsonb_build_object('timeline_items', jsonb_array_length(evidence->'timeline'), 'messages_included', can_read_messages));
  return jsonb_build_object('admin_action_id', action_id, 'admin_user_id', auth.uid(), 'evidence', evidence);
end;
$$;
revoke all on function public.admin_begin_dispute_summary(uuid) from public, anon, authenticated;
grant execute on function public.admin_begin_dispute_summary(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Admin lists: change requests (marketplace.read), scope checks
--    (communications.case_read).
-- ---------------------------------------------------------------------------
create or replace function public.admin_list_change_requests(
  p_contract_id uuid default null, p_user_id uuid default null, p_status text default null,
  p_limit integer default 25, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  perform public.require_admin_permission('marketplace.read', false);
  with filtered as (
    select request.*, contract.title as contract_title, contract.client_user_id, contract.freelancer_user_id
    from public.contract_change_requests request
    join public.contracts contract on contract.id = request.contract_id
    where (p_contract_id is null or request.contract_id = p_contract_id)
      and (p_user_id is null or p_user_id in (contract.client_user_id, contract.freelancer_user_id))
      and (p_status is null or request.status = p_status)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'id', f.id, 'contract_id', f.contract_id, 'contract_title', f.contract_title, 'title', f.title,
      'amount_minor', f.amount_minor, 'currency', f.currency, 'due_at', f.due_at, 'status', f.status,
      'done_means', to_jsonb(f.done_means), 'prefill_source', f.prefill_source, 'response_note', f.response_note,
      'milestone_id', f.milestone_id, 'created_at', f.created_at, 'responded_at', f.responded_at,
      'client_name', public.notification_person_name(f.client_user_id),
      'freelancer_name', public.notification_person_name(f.freelancer_user_id)
    ) order by f.created_at desc) from (select * from filtered order by created_at desc limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) f), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.admin_list_change_requests(uuid, uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_change_requests(uuid, uuid, text, integer, integer) to authenticated;

create or replace function public.admin_list_scope_checks(
  p_contract_id uuid default null, p_user_id uuid default null, p_limit integer default 25, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  perform public.require_admin_permission('communications.case_read', false);
  with filtered as (
    select check_row.*, message.body, contract.title as contract_title
    from public.contract_scope_checks check_row
    join public.messages message on message.id = check_row.message_id
    join public.contracts contract on contract.id = check_row.contract_id
    where (p_contract_id is null or check_row.contract_id = p_contract_id)
      and (p_user_id is null or p_user_id in (check_row.client_user_id, check_row.freelancer_user_id))
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'new_work', (select count(*) from filtered where is_new_work),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'id', f.id, 'contract_id', f.contract_id, 'contract_title', f.contract_title, 'message_excerpt', left(f.body, 280),
      'is_new_work', f.is_new_work, 'confidence', f.confidence, 'reasons', f.reasons, 'source', f.source,
      'status', f.status, 'created_at', f.created_at
    ) order by f.created_at desc) from (select * from filtered order by created_at desc limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) f), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.admin_list_scope_checks(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_scope_checks(uuid, uuid, integer, integer) to authenticated;
