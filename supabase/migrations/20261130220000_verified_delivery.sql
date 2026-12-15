-- Verified delivery: an agreed "definition of done" on each milestone, an
-- advisory delivery check when work is submitted, and automatic payout for
-- freelancers when a client does not review checked work in time.
--
-- What is stored (other modules, such as change requests and the evidence
-- panel, read these names; keep them stable):
--
-- * public.milestones (new columns)
--     acceptance_criteria            text[]  (existing) the "done means" checklist
--     criteria_source                text    'manual' | 'ai' | 'rules' | 'plan'
--     criteria_client_agreed_at/_by  when / who on the client side agreed
--     criteria_freelancer_agreed_at/_by  when / who on the freelancer side agreed
--   Changing the checklist (only possible while the milestone is a draft)
--   clears the freelancer's agreement and records the client's. A milestone
--   with a checklist cannot leave draft (request funding) until the
--   freelancer has agreed. A milestone without one can, after a prompt.
--
-- * public.milestone_delivery_checks (history; one row per check run)
--     milestone_id, contract_id, deliverable_id, version_number,
--     criteria text[]   (the checklist as it was checked)
--     results jsonb     [{ "criterion", "status": met|partly_met|not_met|unclear, "evidence" }]
--     overall text      'passed' | 'needs_attention'
--     summary text, source 'ai' | 'rules', model, requested_by_user_id (null = scheduler)
--   Written only by the ai-delivery-check and milestone-auto-release Edge
--   Functions (service role) through record_milestone_delivery_check. The
--   check is advisory: it never approves or rejects anything by itself.
--
-- * public.milestone_auto_releases (one row per milestone: the current plan)
--     status  awaiting_check | scheduled | not_eligible | paused | approved | released | closed
--     release_due_at, auto_release_days, deliverable_id, check_id,
--     reminder_sent_at, blocked_reason, last_error, attempts,
--     paused_at / paused_by_user_id / pause_reason (admin hold), approved_at, released_at
--
-- Automatic payout: if the client takes no action (approve, revision request
-- or dispute) for contracts.auto_release_days days (platform setting, default
-- 7, 0 switches it off) after a submission whose latest delivery check
-- passed, the contract is active, both sides agreed the checklist, funding is
-- verified and the freelancer's Stripe account can receive transfers, the
-- milestone-auto-release worker approves it here and pays it through the same
-- prepare_milestone_release / Stripe transfer / complete_milestone_release
-- path as a manual release. The client is reminded two days before and told
-- afterwards; the freelancer is told the date when the check passes. Every
-- step writes contract_events and audit_logs rows.
--
-- Admins with marketplace.read or finance.read see all of this per milestone
-- (admin_milestone_delivery); finance.adjust with a recent authenticator code
-- can pause or resume a milestone's automatic payout with a reason
-- (admin_set_milestone_auto_release_pause, audited).
--
-- Re-runnable: every statement is idempotent.

-- ---------------------------------------------------------------------------
-- 0. AI request log: the shared feature list (identical in every migration).
-- ---------------------------------------------------------------------------
do $$
begin
  alter table public.ai_requests drop constraint if exists ai_requests_feature_check;
  alter table public.ai_requests add constraint ai_requests_feature_check
    check (feature in ('contract_plan','job_brief','progress_update','delivery_check','proposal_review','hiring_assistant','talent_match','criteria_suggest','scope_check','dispute_summary'));
end $$;

-- ---------------------------------------------------------------------------
-- 1. Definition of done: who agreed, and when.
-- ---------------------------------------------------------------------------
alter table public.milestones
  add column if not exists criteria_source text,
  add column if not exists criteria_client_agreed_at timestamptz,
  add column if not exists criteria_client_agreed_by uuid references auth.users(id) on delete set null,
  add column if not exists criteria_freelancer_agreed_at timestamptz,
  add column if not exists criteria_freelancer_agreed_by uuid references auth.users(id) on delete set null;
alter table public.milestones drop constraint if exists milestones_criteria_source_check;
alter table public.milestones add constraint milestones_criteria_source_check
  check (criteria_source is null or criteria_source in ('manual', 'ai', 'rules', 'plan'));

-- Checklists created by an applied AI plan were drafted by the client.
-- (Allowed past the agreement guard below when this file is re-run.)
select set_config('workora.allow_criteria_agreement', 'on', true);
update public.milestones milestone
set criteria_source = 'plan'
where cardinality(milestone.acceptance_criteria) > 0 and milestone.criteria_source is null;
select set_config('workora.allow_criteria_agreement', '', true);

create or replace function public.guard_milestone_criteria_agreement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  client_id uuid;
  caller uuid := auth.uid();
  source_setting text := nullif(current_setting('workora.criteria_source', true), '');
begin
  if new.acceptance_criteria is distinct from old.acceptance_criteria then
    select contract.client_user_id into client_id from public.contracts contract where contract.id = new.contract_id;
    new.criteria_freelancer_agreed_at := null;
    new.criteria_freelancer_agreed_by := null;
    if cardinality(new.acceptance_criteria) > 0 and caller is not null and caller = client_id then
      new.criteria_client_agreed_at := now();
      new.criteria_client_agreed_by := caller;
    else
      new.criteria_client_agreed_at := null;
      new.criteria_client_agreed_by := null;
    end if;
    new.criteria_source := case
      when cardinality(new.acceptance_criteria) = 0 then null
      when source_setting in ('manual', 'ai', 'rules', 'plan') then source_setting
      else 'plan'
    end;
  elsif (new.criteria_client_agreed_at is distinct from old.criteria_client_agreed_at
      or new.criteria_client_agreed_by is distinct from old.criteria_client_agreed_by
      or new.criteria_freelancer_agreed_at is distinct from old.criteria_freelancer_agreed_at
      or new.criteria_freelancer_agreed_by is distinct from old.criteria_freelancer_agreed_by
      or new.criteria_source is distinct from old.criteria_source)
    and coalesce(current_setting('workora.allow_criteria_agreement', true), '') <> 'on' then
    raise exception 'Checklist agreement is recorded by agree_milestone_criteria' using errcode = '42501';
  end if;

  if old.status = 'draft' and new.status = 'awaiting_funding'
    and cardinality(new.acceptance_criteria) > 0 and new.criteria_freelancer_agreed_at is null then
    raise exception 'The freelancer must agree to the definition of done before this milestone can be funded'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_milestone_criteria_agreement() from public, anon, authenticated;

drop trigger if exists milestones_guard_criteria_agreement on public.milestones;
create trigger milestones_guard_criteria_agreement
before update on public.milestones
for each row execute function public.guard_milestone_criteria_agreement();

-- The client writes the checklist on a draft milestone.
create or replace function public.set_milestone_criteria(p_milestone_id uuid, p_criteria text[], p_source text default 'manual')
returns public.milestones
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  milestone_record public.milestones%rowtype;
  contract_record public.contracts%rowtype;
  cleaned text[];
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if coalesce(p_source, 'manual') not in ('manual', 'ai', 'rules') then
    raise exception 'Unknown checklist source' using errcode = '22023';
  end if;
  select * into milestone_record from public.milestones where id = p_milestone_id for update;
  if not found then raise exception 'Milestone not found' using errcode = 'P0002'; end if;
  select * into contract_record from public.contracts where id = milestone_record.contract_id;
  if caller_id <> contract_record.client_user_id then
    raise exception 'Only the contract client can change the definition of done' using errcode = '42501';
  end if;
  if contract_record.status not in ('pending_funding', 'active', 'paused') then
    raise exception 'This contract cannot accept milestone changes' using errcode = '23514';
  end if;
  if milestone_record.status <> 'draft' then
    raise exception 'The definition of done is locked once a milestone leaves draft' using errcode = '23514';
  end if;

  select coalesce(array_agg(item order by position), '{}') into cleaned
  from (
    select left(regexp_replace(trim(raw), '\s+', ' ', 'g'), 300) as item, min(ordinality) as position
    from unnest(coalesce(p_criteria, '{}'::text[])) with ordinality as list(raw, ordinality)
    where length(trim(coalesce(raw, ''))) >= 3
    group by 1
  ) items;
  if cardinality(cleaned) > 10 then
    raise exception 'A milestone can have at most ten done-means items' using errcode = '22023';
  end if;
  if cleaned = milestone_record.acceptance_criteria then return milestone_record; end if;

  perform set_config('workora.criteria_source', coalesce(p_source, 'manual'), true);
  update public.milestones set acceptance_criteria = cleaned, updated_at = now()
  where id = p_milestone_id returning * into milestone_record;
  perform set_config('workora.criteria_source', '', true);

  insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
  values (contract_record.id, caller_id, 'milestone_criteria_updated',
    jsonb_build_object('milestone_id', p_milestone_id, 'items', cardinality(cleaned), 'source', coalesce(p_source, 'manual')));
  if cardinality(cleaned) > 0 then
    insert into public.notifications (user_id, notification_type, title, body, action_url, data)
    values (contract_record.freelancer_user_id, 'milestone_criteria_updated',
      'Agree to the definition of done',
      'The client set what “done” means for “' || milestone_record.title || '”. Check the list and agree to it, or message the client to change it. It can be funded once you agree.',
      '#contracts/' || contract_record.id::text,
      jsonb_build_object('contract_id', contract_record.id, 'milestone_id', p_milestone_id,
        'email_group', 'milestone-criteria:' || contract_record.id::text));
  end if;
  return milestone_record;
end;
$$;
revoke all on function public.set_milestone_criteria(uuid, text[], text) from public, anon, authenticated;
grant execute on function public.set_milestone_criteria(uuid, text[], text) to authenticated;

-- The freelancer signs off on the checklist.
create or replace function public.agree_milestone_criteria(p_milestone_id uuid)
returns public.milestones
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  milestone_record public.milestones%rowtype;
  contract_record public.contracts%rowtype;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into milestone_record from public.milestones where id = p_milestone_id for update;
  if not found then raise exception 'Milestone not found' using errcode = 'P0002'; end if;
  select * into contract_record from public.contracts where id = milestone_record.contract_id;
  if caller_id <> contract_record.freelancer_user_id then
    raise exception 'Only the freelancer on this contract can agree to the definition of done' using errcode = '42501';
  end if;
  if contract_record.status not in ('pending_funding', 'active', 'paused') then
    raise exception 'This contract cannot accept milestone changes' using errcode = '23514';
  end if;
  if milestone_record.status not in ('draft', 'awaiting_funding', 'funded', 'in_progress', 'revision_requested', 'submitted') then
    raise exception 'This milestone is already closed' using errcode = '23514';
  end if;
  if cardinality(milestone_record.acceptance_criteria) = 0 then
    raise exception 'There is no definition of done to agree to yet' using errcode = '23514';
  end if;
  if milestone_record.criteria_freelancer_agreed_at is not null then return milestone_record; end if;

  perform set_config('workora.allow_criteria_agreement', 'on', true);
  update public.milestones
  set criteria_freelancer_agreed_at = now(), criteria_freelancer_agreed_by = caller_id
  where id = p_milestone_id returning * into milestone_record;
  perform set_config('workora.allow_criteria_agreement', '', true);

  insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
  values (contract_record.id, caller_id, 'milestone_criteria_agreed',
    jsonb_build_object('milestone_id', p_milestone_id, 'items', cardinality(milestone_record.acceptance_criteria)));
  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (contract_record.client_user_id, 'milestone_criteria_agreed',
    'Definition of done agreed',
    'The freelancer agreed to what “done” means for “' || milestone_record.title || '”.'
      || case when milestone_record.status = 'draft' then ' You can request funding now.' else '' end,
    '#contracts/' || contract_record.id::text,
    jsonb_build_object('contract_id', contract_record.id, 'milestone_id', p_milestone_id,
      'email_group', 'milestone-criteria:' || contract_record.id::text));
  return milestone_record;
end;
$$;
revoke all on function public.agree_milestone_criteria(uuid) from public, anon, authenticated;
grant execute on function public.agree_milestone_criteria(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Delivery checks (history) and the automatic payout plan.
-- ---------------------------------------------------------------------------
create table if not exists public.milestone_delivery_checks (
  id uuid primary key default gen_random_uuid(),
  milestone_id uuid not null references public.milestones(id) on delete cascade,
  contract_id uuid not null references public.contracts(id) on delete cascade,
  deliverable_id uuid not null references public.deliverables(id) on delete cascade,
  version_number integer not null,
  criteria text[] not null default '{}',
  results jsonb not null default '[]'::jsonb check (jsonb_typeof(results) = 'array' and jsonb_array_length(results) <= 10),
  overall text not null check (overall in ('passed', 'needs_attention')),
  summary text not null default '' check (length(summary) <= 600),
  source text not null check (source in ('ai', 'rules')),
  model text,
  requested_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists milestone_delivery_checks_milestone_idx on public.milestone_delivery_checks (milestone_id, created_at desc);
create index if not exists milestone_delivery_checks_deliverable_idx on public.milestone_delivery_checks (deliverable_id);
alter table public.milestone_delivery_checks enable row level security;
alter table public.milestone_delivery_checks force row level security;
revoke all on public.milestone_delivery_checks from public, anon, authenticated;
grant select on public.milestone_delivery_checks to authenticated;
grant all on public.milestone_delivery_checks to service_role;
drop policy if exists milestone_delivery_checks_select_parties on public.milestone_delivery_checks;
create policy milestone_delivery_checks_select_parties on public.milestone_delivery_checks for select to authenticated
using ((select public.can_access_contract(contract_id)));

create table if not exists public.milestone_auto_releases (
  milestone_id uuid primary key references public.milestones(id) on delete cascade,
  contract_id uuid not null references public.contracts(id) on delete cascade,
  deliverable_id uuid references public.deliverables(id) on delete set null,
  check_id uuid references public.milestone_delivery_checks(id) on delete set null,
  status text not null check (status in ('awaiting_check', 'scheduled', 'not_eligible', 'paused', 'approved', 'released', 'closed')),
  auto_release_days integer not null default 7 check (auto_release_days between 0 and 60),
  release_due_at timestamptz,
  reminder_sent_at timestamptz,
  blocked_reason text,
  last_error text,
  attempts integer not null default 0,
  paused_at timestamptz,
  paused_by_user_id uuid references auth.users(id) on delete set null,
  pause_reason text,
  approved_at timestamptz,
  released_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists milestone_auto_releases_due_idx on public.milestone_auto_releases (status, release_due_at);
create index if not exists milestone_auto_releases_contract_idx on public.milestone_auto_releases (contract_id);
alter table public.milestone_auto_releases enable row level security;
alter table public.milestone_auto_releases force row level security;
revoke all on public.milestone_auto_releases from public, anon, authenticated;
grant select on public.milestone_auto_releases to authenticated;
grant all on public.milestone_auto_releases to service_role;
drop policy if exists milestone_auto_releases_select_parties on public.milestone_auto_releases;
create policy milestone_auto_releases_select_parties on public.milestone_auto_releases for select to authenticated
using ((select public.can_access_contract(contract_id)));

insert into public.platform_settings (key, value, description, is_public)
values ('contracts.auto_release_days', '7'::jsonb,
  'Days a client has to review submitted milestone work before it is approved and paid automatically (only when the delivery check passed). 0 switches automatic payout off. Maximum 30.',
  true)
on conflict (key) do nothing;

create or replace function public.milestone_auto_release_days()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when jsonb_typeof(setting.value) = 'number' then least(30, greatest(0, floor((setting.value #>> '{}')::numeric)::integer))
    when jsonb_typeof(setting.value) = 'string' and (setting.value #>> '{}') ~ '^\d{1,2}$' then least(30, (setting.value #>> '{}')::integer)
    else 7
  end
  from (select 1) base
  left join public.platform_settings setting on setting.key = 'contracts.auto_release_days'
$$;
revoke all on function public.milestone_auto_release_days() from public, anon;
grant execute on function public.milestone_auto_release_days() to authenticated, service_role;

-- Writes a check for the latest submission and works out the payout plan.
create or replace function public.record_milestone_delivery_check(
  p_milestone_id uuid,
  p_deliverable_id uuid,
  p_results jsonb,
  p_overall text,
  p_summary text,
  p_source text,
  p_model text default null,
  p_requested_by uuid default null
)
returns public.milestone_delivery_checks
language plpgsql
security definer
set search_path = ''
as $$
declare
  milestone_record public.milestones%rowtype;
  contract_record public.contracts%rowtype;
  deliverable_record public.deliverables%rowtype;
  check_record public.milestone_delivery_checks%rowtype;
  plan public.milestone_auto_releases%rowtype;
  days integer := public.milestone_auto_release_days();
  first_check boolean;
  next_status text;
  reason text;
  due timestamptz;
  failing integer;
begin
  select * into milestone_record from public.milestones where id = p_milestone_id for update;
  if not found then raise exception 'Milestone not found' using errcode = 'P0002'; end if;
  select * into contract_record from public.contracts where id = milestone_record.contract_id;
  select * into deliverable_record from public.deliverables
  where milestone_id = p_milestone_id order by version_number desc limit 1;
  if not found or deliverable_record.id <> p_deliverable_id then
    raise exception 'Only the latest submission can be checked' using errcode = '23514';
  end if;
  if p_overall not in ('passed', 'needs_attention') or p_source not in ('ai', 'rules')
    or jsonb_typeof(p_results) <> 'array' then
    raise exception 'Invalid delivery check' using errcode = '22023';
  end if;

  select not exists (select 1 from public.milestone_delivery_checks where deliverable_id = p_deliverable_id) into first_check;
  insert into public.milestone_delivery_checks (
    milestone_id, contract_id, deliverable_id, version_number, criteria, results, overall, summary, source, model, requested_by_user_id
  ) values (
    p_milestone_id, contract_record.id, p_deliverable_id, deliverable_record.version_number,
    milestone_record.acceptance_criteria, p_results, p_overall, left(coalesce(p_summary, ''), 600),
    p_source, left(p_model, 80), p_requested_by
  ) returning * into check_record;
  select count(*) into failing from jsonb_array_elements(p_results) item where item->>'status' <> 'met';

  insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
  values (contract_record.id, p_requested_by, 'milestone_delivery_checked',
    jsonb_build_object('milestone_id', p_milestone_id, 'check_id', check_record.id, 'deliverable_id', p_deliverable_id,
      'version_number', deliverable_record.version_number, 'overall', p_overall, 'source', p_source));

  -- The payout plan only follows a check while the work waits for review.
  if milestone_record.status <> 'submitted' then return check_record; end if;

  select * into plan from public.milestone_auto_releases where milestone_id = p_milestone_id for update;
  reason := case
    when days = 0 then 'auto_release_off'
    when p_overall <> 'passed' then 'check_needs_attention'
    when contract_record.status <> 'active' then 'contract_not_active'
    when cardinality(milestone_record.acceptance_criteria) = 0 then 'no_criteria'
    when milestone_record.criteria_freelancer_agreed_at is null or milestone_record.criteria_client_agreed_at is null then 'criteria_not_agreed'
    when milestone_record.funding_source <> 'verified' then 'not_funded'
    else null
  end;
  due := coalesce(milestone_record.submitted_at, now()) + make_interval(days => days);
  next_status := case when reason is not null then 'not_eligible' when plan.paused_at is not null then 'paused' else 'scheduled' end;

  insert into public.milestone_auto_releases as existing (
    milestone_id, contract_id, deliverable_id, check_id, status, auto_release_days, release_due_at, blocked_reason, updated_at
  ) values (
    p_milestone_id, contract_record.id, p_deliverable_id, check_record.id, next_status, days,
    case when reason is null then due end, reason, now()
  )
  on conflict (milestone_id) do update
  set deliverable_id = excluded.deliverable_id,
      check_id = excluded.check_id,
      status = excluded.status,
      auto_release_days = excluded.auto_release_days,
      -- A re-run for the same submission keeps the date already announced.
      release_due_at = case when existing.deliverable_id = excluded.deliverable_id and existing.release_due_at is not null
        and excluded.release_due_at is not null then existing.release_due_at else excluded.release_due_at end,
      reminder_sent_at = case when existing.deliverable_id = excluded.deliverable_id then existing.reminder_sent_at end,
      blocked_reason = excluded.blocked_reason,
      last_error = null,
      updated_at = now()
  returning * into plan;

  -- Tell the freelancer once per submission (re-runs stay quiet unless the result changes).
  if first_check or not exists (
    select 1 from public.milestone_delivery_checks earlier
    where earlier.deliverable_id = p_deliverable_id and earlier.id <> check_record.id and earlier.overall = p_overall
  ) then
    insert into public.notifications (user_id, notification_type, title, body, action_url, data)
    values (contract_record.freelancer_user_id, 'milestone_delivery_checked',
      case when p_overall = 'passed' then 'Delivery check passed' else 'Delivery check: ' || failing || ' item' || case when failing = 1 then '' else 's' end || ' to look at' end,
      case
        when p_overall = 'passed' and plan.status = 'scheduled' then
          'Your work on “' || milestone_record.title || '” covers the definition of done. If the client doesn''t review it, it pays out automatically on '
          || to_char(plan.release_due_at at time zone 'UTC', 'FMDD Mon YYYY') || '.'
        when p_overall = 'passed' then
          'Your work on “' || milestone_record.title || '” covers the definition of done. The client will review it.'
        else
          'Some items on “' || milestone_record.title || '” may not be covered yet. You can submit a new version before the client reviews it.'
      end,
      '#contracts/' || contract_record.id::text,
      jsonb_build_object('contract_id', contract_record.id, 'milestone_id', p_milestone_id, 'check_id', check_record.id));
  end if;
  return check_record;
end;
$$;
revoke all on function public.record_milestone_delivery_check(uuid, uuid, jsonb, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.record_milestone_delivery_check(uuid, uuid, jsonb, text, text, text, text, uuid) to service_role;

-- A new submission waits for its own check.
create or replace function public.track_milestone_submission_for_auto_release()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  contract_value uuid;
begin
  select milestone.contract_id into contract_value from public.milestones milestone where milestone.id = new.milestone_id;
  insert into public.milestone_auto_releases as existing (milestone_id, contract_id, deliverable_id, status, auto_release_days, updated_at)
  values (new.milestone_id, contract_value, new.id, 'awaiting_check', public.milestone_auto_release_days(), now())
  on conflict (milestone_id) do update
  set deliverable_id = excluded.deliverable_id, check_id = null,
      status = case when existing.status in ('approved', 'released') then existing.status else 'awaiting_check' end,
      release_due_at = case when existing.status in ('approved', 'released') then existing.release_due_at end,
      reminder_sent_at = null, blocked_reason = null, last_error = null, updated_at = now();
  return new;
end;
$$;
revoke all on function public.track_milestone_submission_for_auto_release() from public, anon, authenticated;

drop trigger if exists deliverables_track_auto_release on public.deliverables;
create trigger deliverables_track_auto_release
after insert on public.deliverables
for each row execute function public.track_milestone_submission_for_auto_release();

-- Any review action by a person ends the plan for that submission.
create or replace function public.close_auto_release_on_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status and old.status = 'submitted'
    and coalesce(current_setting('workora.auto_release_approval', true), '') <> 'on' then
    update public.milestone_auto_releases
    set status = 'closed', blocked_reason = 'reviewed_' || new.status, release_due_at = null, updated_at = now()
    where milestone_id = new.id and status in ('awaiting_check', 'scheduled', 'not_eligible', 'paused');
  end if;
  if new.status is distinct from old.status and new.status = 'released' then
    update public.milestone_auto_releases
    set status = case when status = 'approved' then 'released' else status end,
        released_at = case when status = 'approved' then now() else released_at end, updated_at = now()
    where milestone_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.close_auto_release_on_review() from public, anon, authenticated;

drop trigger if exists milestones_close_auto_release on public.milestones;
create trigger milestones_close_auto_release
after update of status on public.milestones
for each row execute function public.close_auto_release_on_review();

-- ---------------------------------------------------------------------------
-- 3. The scheduler's database side (service role only).
-- ---------------------------------------------------------------------------

-- Why a planned milestone cannot be paid automatically right now, or null.
create or replace function public.auto_release_blocker(p_milestone_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  milestone_record public.milestones%rowtype;
  contract_record public.contracts%rowtype;
  plan public.milestone_auto_releases%rowtype;
  latest_deliverable uuid;
  latest_check public.milestone_delivery_checks%rowtype;
  account_record public.stripe_connected_accounts%rowtype;
begin
  select * into plan from public.milestone_auto_releases where milestone_id = p_milestone_id;
  select * into milestone_record from public.milestones where id = p_milestone_id;
  if not found or plan.milestone_id is null then return 'not_found'; end if;
  select * into contract_record from public.contracts where id = milestone_record.contract_id;
  if milestone_record.status <> 'submitted' then return 'not_submitted'; end if;
  if public.milestone_auto_release_days() = 0 then return 'auto_release_off'; end if;
  if plan.paused_at is not null then return 'paused'; end if;
  if exists (select 1 from public.disputes dispute where dispute.contract_id = contract_record.id
      and dispute.status in ('opened', 'awaiting_client', 'awaiting_freelancer', 'under_review')) then
    return 'dispute_open';
  end if;
  if contract_record.status <> 'active' then return 'contract_not_active'; end if;
  select id into latest_deliverable from public.deliverables where milestone_id = p_milestone_id order by version_number desc limit 1;
  select * into latest_check from public.milestone_delivery_checks
  where milestone_id = p_milestone_id order by created_at desc limit 1;
  if latest_check.id is null or latest_check.deliverable_id <> latest_deliverable or plan.deliverable_id <> latest_deliverable then
    return 'check_out_of_date';
  end if;
  if latest_check.overall <> 'passed' then return 'check_needs_attention'; end if;
  if cardinality(milestone_record.acceptance_criteria) = 0
    or milestone_record.criteria_freelancer_agreed_at is null or milestone_record.criteria_client_agreed_at is null then
    return 'criteria_not_agreed';
  end if;
  if milestone_record.funding_source <> 'verified' or not exists (
    select 1 from public.payment_transactions funding
    where funding.milestone_id = p_milestone_id and funding.transaction_type = 'funding'
      and funding.status = 'succeeded' and funding.stripe_charge_id is not null
  ) then
    return 'not_funded';
  end if;
  select * into account_record from public.stripe_connected_accounts where user_id = contract_record.freelancer_user_id;
  if account_record.user_id is null or account_record.account_status <> 'enabled'
    or account_record.payouts_enabled is not true or account_record.transfers_capability <> 'active' then
    return 'stripe_not_ready';
  end if;
  return null;
end;
$$;
revoke all on function public.auto_release_blocker(uuid) from public, anon, authenticated;
grant execute on function public.auto_release_blocker(uuid) to service_role;

-- Reminders, approvals and the list of milestones to pay. The worker pays
-- each through the Stripe release path and reports back with
-- finish_milestone_auto_release.
create or replace function public.run_milestone_auto_release(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  plan record;
  blocker text;
  reminded integer := 0;
  approved integer := 0;
  held integer := 0;
  milestone_record public.milestones%rowtype;
  contract_record public.contracts%rowtype;
  release_list jsonb;
  check_list jsonb;
begin
  -- 1. Two days before: remind the client.
  for plan in
    select release.*, milestone.title, contract.client_user_id
    from public.milestone_auto_releases release
    join public.milestones milestone on milestone.id = release.milestone_id
    join public.contracts contract on contract.id = release.contract_id
    where release.status = 'scheduled' and release.reminder_sent_at is null
      and release.release_due_at > p_now and release.release_due_at - interval '2 days' <= p_now
    for update of release skip locked
  loop
    insert into public.notifications (user_id, notification_type, title, body, action_url, data)
    values (plan.client_user_id, 'milestone_auto_release_reminder',
      'Review “' || left(plan.title, 120) || '” by ' || to_char(plan.release_due_at at time zone 'UTC', 'FMDD Mon'),
      'The submitted work passed the delivery check. It is approved and paid automatically on '
        || to_char(plan.release_due_at at time zone 'UTC', 'FMDD Mon YYYY')
        || ' unless you approve it, ask for a revision or open a dispute first.',
      '#contracts/' || plan.contract_id::text,
      jsonb_build_object('contract_id', plan.contract_id, 'milestone_id', plan.milestone_id));
    update public.milestone_auto_releases set reminder_sent_at = p_now, updated_at = now() where milestone_id = plan.milestone_id;
    reminded := reminded + 1;
  end loop;

  -- 2. Due: approve when every condition still holds.
  for plan in
    select release.* from public.milestone_auto_releases release
    where release.status = 'scheduled' and release.release_due_at <= p_now
    for update skip locked
  loop
    blocker := public.auto_release_blocker(plan.milestone_id);
    if blocker is not null then
      -- Waiting conditions keep the plan; anything else ends it.
      if blocker in ('stripe_not_ready', 'contract_not_active', 'paused') then
        if plan.last_error is distinct from blocker and blocker = 'stripe_not_ready' then
          insert into public.notifications (user_id, notification_type, title, body, action_url, data)
          select contract.freelancer_user_id, 'milestone_auto_release_waiting', 'Finish payout setup to get paid',
            'Your work is due to be paid automatically, but your Stripe payout account is not ready. Finish setup in Earnings.',
            '#payments', jsonb_build_object('contract_id', plan.contract_id, 'milestone_id', plan.milestone_id)
          from public.contracts contract where contract.id = plan.contract_id;
        end if;
        update public.milestone_auto_releases set last_error = blocker, updated_at = now() where milestone_id = plan.milestone_id;
      else
        update public.milestone_auto_releases
        set status = 'closed', blocked_reason = blocker, last_error = null, release_due_at = null, updated_at = now()
        where milestone_id = plan.milestone_id;
      end if;
      insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, context)
      values (null, 'milestone.auto_release_skipped', 'milestones', plan.milestone_id,
        jsonb_build_object('reason', blocker, 'contract_id', plan.contract_id, 'due_at', plan.release_due_at));
      held := held + 1;
      continue;
    end if;

    select * into milestone_record from public.milestones where id = plan.milestone_id for update;
    select * into contract_record from public.contracts where id = plan.contract_id;
    perform set_config('workora.allow_milestone_transition', 'on', true);
    perform set_config('workora.auto_release_approval', 'on', true);
    update public.milestones set status = 'approved', approved_at = now(), updated_at = now() where id = plan.milestone_id;
    perform set_config('workora.auto_release_approval', '', true);
    update public.milestone_auto_releases
    set status = 'approved', approved_at = now(), last_error = null, updated_at = now()
    where milestone_id = plan.milestone_id;
    insert into public.contract_events (contract_id, actor_user_id, event_type, from_status, to_status, metadata)
    values (plan.contract_id, null, 'milestone_auto_approved', 'submitted', 'approved',
      jsonb_build_object('milestone_id', plan.milestone_id, 'check_id', plan.check_id, 'deliverable_id', plan.deliverable_id,
        'days', plan.auto_release_days, 'reason', 'No client review within ' || plan.auto_release_days || ' days of a submission that passed the delivery check.'));
    insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, old_values, new_values, context)
    values (null, 'milestone.auto_approved', 'milestones', plan.milestone_id,
      jsonb_build_object('status', 'submitted'), jsonb_build_object('status', 'approved'),
      jsonb_build_object('contract_id', plan.contract_id, 'check_id', plan.check_id, 'deliverable_id', plan.deliverable_id,
        'due_at', plan.release_due_at, 'days', plan.auto_release_days));
    approved := approved + 1;
  end loop;

  -- 3. What the worker pays now, and submissions still waiting for a check.
  select coalesce(jsonb_agg(jsonb_build_object('milestone_id', release.milestone_id, 'client_user_id', contract.client_user_id)), '[]'::jsonb)
  into release_list
  from public.milestone_auto_releases release
  join public.milestones milestone on milestone.id = release.milestone_id
  join public.contracts contract on contract.id = release.contract_id
  where release.status = 'approved' and milestone.status = 'approved' and release.attempts < 10;

  select coalesce(jsonb_agg(release.milestone_id), '[]'::jsonb) into check_list
  from public.milestone_auto_releases release
  join public.milestones milestone on milestone.id = release.milestone_id
  where release.status = 'awaiting_check' and milestone.status = 'submitted'
    and release.updated_at < p_now - interval '2 minutes';

  return jsonb_build_object('reminded', reminded, 'approved', approved, 'held', held, 'release', release_list, 'checks', check_list);
end;
$$;
revoke all on function public.run_milestone_auto_release(timestamptz) from public, anon, authenticated;
grant execute on function public.run_milestone_auto_release(timestamptz) to service_role;

create or replace function public.finish_milestone_auto_release(p_milestone_id uuid, p_succeeded boolean, p_error text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  plan public.milestone_auto_releases%rowtype;
  milestone_record public.milestones%rowtype;
  contract_record public.contracts%rowtype;
begin
  select * into plan from public.milestone_auto_releases where milestone_id = p_milestone_id for update;
  if not found then return; end if;
  select * into milestone_record from public.milestones where id = p_milestone_id;
  select * into contract_record from public.contracts where id = plan.contract_id;
  if p_succeeded and milestone_record.status = 'released' then
    if plan.status = 'released' and plan.last_error = 'notice_sent' then return; end if;
    update public.milestone_auto_releases
    set status = 'released', released_at = coalesce(released_at, now()), last_error = 'notice_sent', updated_at = now()
    where milestone_id = p_milestone_id;
    insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, new_values, context)
    values (null, 'milestone.auto_released', 'milestones', p_milestone_id, jsonb_build_object('status', 'released'),
      jsonb_build_object('contract_id', plan.contract_id, 'amount_minor', milestone_record.amount_minor, 'currency', milestone_record.currency));
    insert into public.notifications (user_id, notification_type, title, body, action_url, data)
    values (contract_record.client_user_id, 'milestone_auto_released',
      'Milestone paid automatically',
      '“' || milestone_record.title || '” was approved and paid automatically: it passed the delivery check and was not reviewed within '
        || plan.auto_release_days || ' days. If something is wrong, message the freelancer or open a dispute.',
      '#contracts/' || plan.contract_id::text,
      jsonb_build_object('contract_id', plan.contract_id, 'milestone_id', p_milestone_id));
  else
    update public.milestone_auto_releases
    set attempts = attempts + 1, last_error = left(coalesce(p_error, 'release_failed'), 300), updated_at = now()
    where milestone_id = p_milestone_id;
    insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, context)
    values (null, 'milestone.auto_release_failed', 'milestones', p_milestone_id,
      jsonb_build_object('contract_id', plan.contract_id, 'error', left(coalesce(p_error, 'release_failed'), 300), 'attempt', plan.attempts + 1));
  end if;
end;
$$;
revoke all on function public.finish_milestone_auto_release(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.finish_milestone_auto_release(uuid, boolean, text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Administrators.
-- ---------------------------------------------------------------------------
create or replace function public.admin_milestone_delivery(p_milestone_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ids uuid[] := coalesce(p_milestone_ids, '{}'::uuid[]);
  result jsonb;
begin
  if not (public.admin_has_permission('marketplace.read') or public.admin_has_permission('finance.read')) then
    raise exception 'Administrator permission is required' using errcode = '42501';
  end if;
  if cardinality(ids) > 100 then raise exception 'Send up to 100 records at a time' using errcode = '22023'; end if;
  select coalesce(jsonb_object_agg(milestone.id, jsonb_build_object(
    'criteria', to_jsonb(milestone.acceptance_criteria),
    'criteria_source', milestone.criteria_source,
    'client_agreed_at', milestone.criteria_client_agreed_at,
    'freelancer_agreed_at', milestone.criteria_freelancer_agreed_at,
    'checks', (select count(*) from public.milestone_delivery_checks c where c.milestone_id = milestone.id),
    'latest_check', (
      select jsonb_build_object('id', c.id, 'overall', c.overall, 'summary', c.summary, 'source', c.source,
        'version_number', c.version_number, 'results', c.results, 'created_at', c.created_at)
      from public.milestone_delivery_checks c where c.milestone_id = milestone.id order by c.created_at desc limit 1
    ),
    'auto_release', (
      select jsonb_build_object('status', r.status, 'release_due_at', r.release_due_at, 'days', r.auto_release_days,
        'reminder_sent_at', r.reminder_sent_at, 'blocked_reason', r.blocked_reason, 'last_error', r.last_error,
        'attempts', r.attempts, 'paused_at', r.paused_at, 'pause_reason', r.pause_reason,
        'approved_at', r.approved_at, 'released_at', r.released_at)
      from public.milestone_auto_releases r where r.milestone_id = milestone.id
    )
  )), '{}'::jsonb)
  into result
  from public.milestones milestone
  where milestone.id = any(ids);
  return result;
end;
$$;
revoke all on function public.admin_milestone_delivery(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_milestone_delivery(uuid[]) to authenticated;

create or replace function public.admin_set_milestone_auto_release_pause(p_milestone_id uuid, p_paused boolean, p_reason text)
returns public.milestone_auto_releases
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row public.milestone_auto_releases%rowtype;
  after_row public.milestone_auto_releases%rowtype;
  milestone_record public.milestones%rowtype;
  contract_record public.contracts%rowtype;
begin
  perform public.require_admin_permission('finance.adjust', true);
  if length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Give a reason of at least 10 characters' using errcode = '22023';
  end if;
  select * into milestone_record from public.milestones where id = p_milestone_id;
  if not found then raise exception 'Milestone not found' using errcode = 'P0002'; end if;
  select * into contract_record from public.contracts where id = milestone_record.contract_id;
  if milestone_record.status in ('approved', 'released', 'refunded', 'cancelled') then
    raise exception 'This milestone is already closed' using errcode = '23514';
  end if;

  select * into before_row from public.milestone_auto_releases where milestone_id = p_milestone_id for update;
  if p_paused then
    insert into public.milestone_auto_releases as existing (milestone_id, contract_id, status, auto_release_days, paused_at, paused_by_user_id, pause_reason, updated_at)
    values (p_milestone_id, contract_record.id,
      case when milestone_record.status = 'submitted' then 'awaiting_check' else 'not_eligible' end,
      public.milestone_auto_release_days(), now(), auth.uid(), left(trim(p_reason), 500), now())
    on conflict (milestone_id) do update
    set paused_at = now(), paused_by_user_id = auth.uid(), pause_reason = left(trim(p_reason), 500),
        status = case when existing.status = 'scheduled' then 'paused' else existing.status end, updated_at = now()
    returning * into after_row;
  else
    if before_row.milestone_id is null or before_row.paused_at is null then
      raise exception 'Automatic payout is not paused for this milestone' using errcode = '23514';
    end if;
    update public.milestone_auto_releases
    set paused_at = null, paused_by_user_id = null, pause_reason = null,
        status = case when status <> 'paused' then status when release_due_at is not null then 'scheduled' else 'awaiting_check' end,
        -- Give the client at least a day after a hold is lifted.
        release_due_at = case when release_due_at is not null then greatest(release_due_at, now() + interval '1 day') end,
        reminder_sent_at = case when release_due_at is not null and release_due_at < now() + interval '2 days' then null else reminder_sent_at end,
        updated_at = now()
    where milestone_id = p_milestone_id
    returning * into after_row;
  end if;

  perform public.append_admin_action(
    case when p_paused then 'milestone.auto_release_paused' else 'milestone.auto_release_resumed' end,
    'milestones', p_milestone_id, contract_record.freelancer_user_id, p_reason,
    to_jsonb(before_row), to_jsonb(after_row), jsonb_build_object('contract_id', contract_record.id)
  );
  insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
  values (contract_record.id, auth.uid(), case when p_paused then 'milestone_auto_release_paused' else 'milestone_auto_release_resumed' end,
    jsonb_build_object('milestone_id', p_milestone_id));
  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  select participant,
    case when p_paused then 'milestone_auto_release_paused' else 'milestone_auto_release_resumed' end,
    case when p_paused then 'Automatic payout paused' else 'Automatic payout resumed' end,
    case when p_paused
      then 'GoWorkora paused the automatic payout for “' || milestone_record.title || '” while it takes a look. The client can still review the work.'
      else 'GoWorkora resumed the automatic payout for “' || milestone_record.title || '”.' end,
    '#contracts/' || contract_record.id::text,
    jsonb_build_object('contract_id', contract_record.id, 'milestone_id', p_milestone_id)
  from (values (contract_record.client_user_id), (contract_record.freelancer_user_id)) parties(participant);
  return after_row;
end;
$$;
revoke all on function public.admin_set_milestone_auto_release_pause(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_set_milestone_auto_release_pause(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Submissions: Markdown and CSV files (readable by the delivery check),
--    and a new version may replace one the client has not reviewed yet.
-- ---------------------------------------------------------------------------
update storage.buckets
set allowed_mime_types = (
  select array_agg(distinct mime) from unnest(coalesce(allowed_mime_types, '{}'::text[]) || array['text/markdown', 'text/csv']) mime
)
where id = 'contract-deliverables' and not (allowed_mime_types @> array['text/markdown', 'text/csv']);

drop policy if exists workora_contract_deliverables_insert on storage.objects;
create policy workora_contract_deliverables_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'contract-deliverables'
  and split_part(name, '/', 3) = auth.uid()::text
  and lower(storage.extension(name)) in ('pdf', 'doc', 'docx', 'xls', 'xlsx', 'zip', 'txt', 'md', 'csv', 'jpg', 'jpeg', 'png', 'webp')
  and exists (
    select 1
    from public.milestones milestone
    join public.contracts contract on contract.id = milestone.contract_id
    where contract.id::text = split_part(name, '/', 1)
      and milestone.id::text = split_part(name, '/', 2)
      and contract.freelancer_user_id = auth.uid()
      and contract.status = 'active'
      and milestone.status in ('funded', 'in_progress', 'revision_requested', 'submitted')
  )
);

create or replace function public.submit_milestone_work(p_milestone_id uuid, p_message text DEFAULT ''::text, p_file_path text DEFAULT NULL::text, p_file_name text DEFAULT NULL::text, p_content_type text DEFAULT NULL::text, p_size_bytes bigint DEFAULT NULL::bigint)
 RETURNS public.deliverables
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller_id uuid := auth.uid();
  milestone_record public.milestones%rowtype;
  contract_record public.contracts%rowtype;
  deliverable_record public.deliverables%rowtype;
  next_version integer;
  allowed_content_types text[] := array[
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/zip', 'text/plain', 'text/markdown', 'text/csv', 'image/jpeg', 'image/png', 'image/webp'
  ];
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into milestone_record from public.milestones where id = p_milestone_id for update;
  if not found then raise exception 'Milestone not found' using errcode = 'P0002'; end if;
  select * into contract_record from public.contracts where id = milestone_record.contract_id for update;
  if caller_id <> contract_record.freelancer_user_id and not public.is_admin() then
    raise exception 'Only the assigned freelancer can submit work' using errcode = '42501';
  end if;
  if contract_record.status <> 'active' then
    raise exception 'Work can only be submitted to an active contract' using errcode = '23514';
  end if;
  -- 'submitted': the freelancer may replace a submission before the client
  -- reviews it (for example after the delivery check found gaps).
  if milestone_record.status not in ('in_progress', 'revision_requested', 'submitted') then
    raise exception 'This milestone is not ready for submission' using errcode = '23514';
  end if;
  if length(trim(coalesce(p_message, ''))) = 0 and p_file_path is null then
    raise exception 'A submission message or deliverable file is required' using errcode = '23514';
  end if;
  if length(coalesce(p_message, '')) > 10000 then
    raise exception 'Submission message is too long' using errcode = '22001';
  end if;
  if p_file_path is not null then
    if p_file_path not like contract_record.id::text || '/' || p_milestone_id::text || '/' || caller_id::text || '/%' then
      raise exception 'Deliverable file path is not owned by this submission' using errcode = '42501';
    end if;
    if p_content_type is null or not (p_content_type = any(allowed_content_types)) then
      raise exception 'Unsupported deliverable file type' using errcode = '23514';
    end if;
    if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 26214400 then
      raise exception 'Deliverable file must be between 1 byte and 25 MB' using errcode = '23514';
    end if;
    if not exists (
      select 1 from storage.objects object
      where object.bucket_id = 'contract-deliverables'
        and object.name = p_file_path
        and object.owner_id = caller_id::text
    ) then
      raise exception 'The uploaded deliverable could not be verified' using errcode = '42501';
    end if;
  end if;
  select coalesce(max(version_number), 0) + 1 into next_version
  from public.deliverables where milestone_id = p_milestone_id;
  insert into public.deliverables (
    milestone_id, submitted_by_user_id, message, file_path, file_name, content_type, size_bytes, version_number
  ) values (
    p_milestone_id, caller_id, coalesce(p_message, ''), p_file_path,
    p_file_name, p_content_type, p_size_bytes, next_version
  ) returning * into deliverable_record;

  perform set_config('workora.allow_milestone_transition', 'on', true);
  update public.milestones
  set status = 'submitted', submitted_at = now(), updated_at = now()
  where id = p_milestone_id;
  insert into public.contract_events (contract_id, actor_user_id, event_type, from_status, to_status, metadata)
  values (contract_record.id, caller_id, 'milestone_work_submitted', milestone_record.status, 'submitted',
    jsonb_build_object('milestone_id', p_milestone_id, 'deliverable_id', deliverable_record.id,
      'version_number', next_version, 'has_file', p_file_path is not null, 'file_name', p_file_name));
  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (contract_record.client_user_id, 'milestone_work_submitted', 'Work submitted for review', milestone_record.title,
    '#contracts/' || contract_record.id::text,
    jsonb_build_object('contract_id', contract_record.id, 'milestone_id', p_milestone_id,
      'deliverable_id', deliverable_record.id, 'version_number', next_version));
  return deliverable_record;
end;
$function$;
revoke all on function public.submit_milestone_work(uuid, text, text, text, text, bigint) from public, anon;
grant execute on function public.submit_milestone_work(uuid, text, text, text, text, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Scheduled worker: a Vault secret and an every-15-minutes job.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'goworkora_auto_release_worker_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'goworkora_auto_release_worker_secret',
      'Authenticates scheduled calls to the milestone-auto-release Edge Function.'
    );
  end if;
end;
$$;

create or replace function public.verify_worker_secret(p_name text, p_candidate text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  stored text;
begin
  if p_name not in ('goworkora_push_worker_secret', 'goworkora_email_worker_secret', 'goworkora_auto_release_worker_secret')
    or p_candidate is null or length(p_candidate) not between 32 and 256 then
    return false;
  end if;
  select decrypted_secret into stored from vault.decrypted_secrets where name = p_name;
  if stored is null then
    return false;
  end if;
  -- Compare fixed-length digests rather than the raw values.
  return extensions.digest(p_candidate, 'sha256') = extensions.digest(stored, 'sha256');
end;
$$;
revoke all on function public.verify_worker_secret(text, text) from public, anon, authenticated;
grant execute on function public.verify_worker_secret(text, text) to service_role;

select cron.unschedule(jobid) from cron.job where jobname = 'goworkora-milestone-auto-release';
select cron.schedule(
  'goworkora-milestone-auto-release',
  '*/15 * * * *',
  $job$
    select net.http_post(
      url := 'https://zjkoravrmiieclneepiy.supabase.co/functions/v1/milestone-auto-release',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-workora-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'goworkora_auto_release_worker_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    );
  $job$
);

comment on table public.milestone_delivery_checks is 'Advisory delivery checks: each submission version compared with the milestone''s definition of done (met / partly met / not met / unclear per item). Written by the ai-delivery-check and milestone-auto-release functions.';
comment on table public.milestone_auto_releases is 'Automatic payout plan per milestone: approved and paid when the client does not review checked work within contracts.auto_release_days days.';
