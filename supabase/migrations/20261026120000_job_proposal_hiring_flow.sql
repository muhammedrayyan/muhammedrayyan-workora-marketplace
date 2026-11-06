-- Complete the application review, interview, and offer acceptance workflow.

create table if not exists public.proposal_offers (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.proposals(id) on delete restrict,
  sender_user_id uuid not null references auth.users(id) on delete restrict,
  offered_rate_minor bigint check (offered_rate_minor is null or offered_rate_minor > 0),
  offered_budget_minor bigint check (offered_budget_minor is null or offered_budget_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  estimated_duration text check (estimated_duration is null or length(estimated_duration) <= 120),
  terms text check (terms is null or length(terms) <= 10000),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'withdrawn')),
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint proposal_offers_one_price_check check (
    (offered_rate_minor is not null and offered_budget_minor is null)
    or (offered_rate_minor is null and offered_budget_minor is not null)
  )
);

create unique index if not exists proposal_offers_one_pending_per_proposal
  on public.proposal_offers (proposal_id) where status = 'pending';
create index if not exists proposal_offers_proposal_history_idx
  on public.proposal_offers (proposal_id, created_at desc);

create table if not exists public.proposal_interviews (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.proposals(id) on delete restrict,
  scheduled_by_user_id uuid not null references auth.users(id) on delete restrict,
  scheduled_at timestamptz not null,
  duration_minutes integer not null default 30 check (duration_minutes in (15, 30, 45, 60, 90, 120)),
  timezone text not null check (length(trim(timezone)) between 1 and 64),
  notes text not null default '' check (length(notes) <= 2000),
  meeting_room_key uuid not null default gen_random_uuid(),
  status text not null default 'proposed'
    check (status in ('proposed', 'confirmed', 'declined', 'cancelled', 'completed')),
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists proposal_interviews_proposal_schedule_idx
  on public.proposal_interviews (proposal_id, scheduled_at desc);

alter table public.proposal_offers enable row level security;
alter table public.proposal_interviews enable row level security;

drop policy if exists proposal_offers_participant_select on public.proposal_offers;
create policy proposal_offers_participant_select on public.proposal_offers
for select to authenticated
using (
  public.is_admin()
  or exists (
    select 1 from public.proposals proposal
    where proposal.id = proposal_id
      and (proposal.freelancer_user_id = auth.uid() or public.can_manage_job(proposal.job_id))
  )
);

drop policy if exists proposal_interviews_participant_select on public.proposal_interviews;
create policy proposal_interviews_participant_select on public.proposal_interviews
for select to authenticated
using (
  public.is_admin()
  or exists (
    select 1 from public.proposals proposal
    where proposal.id = proposal_id
      and (proposal.freelancer_user_id = auth.uid() or public.can_manage_job(proposal.job_id))
  )
);

revoke all on public.proposal_offers, public.proposal_interviews from anon, authenticated;
grant select on public.proposal_offers, public.proposal_interviews to authenticated;

create or replace function public.send_proposal_offer(
  p_proposal_id uuid,
  p_offered_rate_minor bigint default null,
  p_offered_budget_minor bigint default null,
  p_estimated_duration text default null,
  p_terms text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  proposal_record public.proposals%rowtype;
  job_record public.jobs%rowtype;
  offer_id uuid;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into proposal_record from public.proposals where id = p_proposal_id for update;
  if not found then raise exception 'Proposal not found' using errcode = 'P0002'; end if;
  select * into job_record from public.jobs where id = proposal_record.job_id for update;
  if not public.can_manage_job(job_record.id) then raise exception 'Not authorized to send an offer' using errcode = '42501'; end if;
  if job_record.status <> 'published' or proposal_record.status not in ('submitted', 'viewed', 'shortlisted', 'interview') then
    raise exception 'This application is no longer eligible for an offer' using errcode = '23514';
  end if;
  if job_record.engagement_type = 'hourly' then
    if coalesce(p_offered_rate_minor, 0) <= 0 or p_offered_budget_minor is not null then
      raise exception 'Enter a positive hourly offer' using errcode = '23514';
    end if;
  elsif coalesce(p_offered_budget_minor, 0) <= 0 or p_offered_rate_minor is not null then
    raise exception 'Enter a positive fixed-price offer' using errcode = '23514';
  end if;
  if p_estimated_duration is not null and length(p_estimated_duration) > 120 then
    raise exception 'Offer duration is too long' using errcode = '23514';
  end if;
  if p_terms is not null and length(p_terms) > 10000 then
    raise exception 'Offer terms are too long' using errcode = '23514';
  end if;

  update public.proposal_offers set status = 'withdrawn', updated_at = now()
  where proposal_id = p_proposal_id and status = 'pending';
  insert into public.proposal_offers (
    proposal_id, sender_user_id, offered_rate_minor, offered_budget_minor,
    currency, estimated_duration, terms
  ) values (
    p_proposal_id, caller_id, p_offered_rate_minor, p_offered_budget_minor,
    job_record.currency, nullif(trim(p_estimated_duration), ''), coalesce(p_terms, '')
  ) returning id into offer_id;

  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (
    proposal_record.freelancer_user_id, 'proposal_offer_received', 'You received a job offer',
    job_record.title, '#proposals/' || p_proposal_id::text,
    jsonb_build_object('proposal_id', p_proposal_id, 'offer_id', offer_id, 'job_id', job_record.id)
  );
  return offer_id;
end;
$$;

create or replace function public.schedule_proposal_interview(
  p_proposal_id uuid,
  p_scheduled_at timestamptz,
  p_duration_minutes integer default 30,
  p_timezone text default 'UTC',
  p_notes text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  proposal_record public.proposals%rowtype;
  job_record public.jobs%rowtype;
  interview_id uuid;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into proposal_record from public.proposals where id = p_proposal_id for update;
  if not found then raise exception 'Proposal not found' using errcode = 'P0002'; end if;
  select * into job_record from public.jobs where id = proposal_record.job_id;
  if not public.can_manage_job(job_record.id) then raise exception 'Not authorized to schedule this interview' using errcode = '42501'; end if;
  if proposal_record.status not in ('shortlisted', 'interview') then
    raise exception 'Shortlist this application before scheduling an interview' using errcode = '23514';
  end if;
  if p_scheduled_at is null or p_scheduled_at < now() + interval '5 minutes' then
    raise exception 'Choose an interview time at least five minutes in the future' using errcode = '23514';
  end if;
  if p_duration_minutes not in (15, 30, 45, 60, 90, 120) then raise exception 'Choose a supported interview duration' using errcode = '23514'; end if;
  if length(trim(coalesce(p_timezone, ''))) not between 1 and 64 or length(coalesce(p_notes, '')) > 2000 then
    raise exception 'Check the interview timezone and notes' using errcode = '23514';
  end if;

  update public.proposal_interviews set status = 'cancelled', updated_at = now()
  where proposal_id = p_proposal_id and status in ('proposed', 'confirmed');
  insert into public.proposal_interviews (
    proposal_id, scheduled_by_user_id, scheduled_at, duration_minutes, timezone, notes
  ) values (
    p_proposal_id, caller_id, p_scheduled_at, p_duration_minutes, trim(p_timezone), coalesce(p_notes, '')
  ) returning id into interview_id;
  if proposal_record.status <> 'interview' then
    update public.proposals set status = 'interview', updated_at = now() where id = p_proposal_id;
  end if;

  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (
    proposal_record.freelancer_user_id, 'proposal_interview_scheduled', 'Interview time proposed', job_record.title,
    '#proposals/' || p_proposal_id::text,
    jsonb_build_object('proposal_id', p_proposal_id, 'interview_id', interview_id, 'scheduled_at', p_scheduled_at)
  );
  return interview_id;
end;
$$;

create or replace function public.respond_to_proposal_interview(p_interview_id uuid, p_response text)
returns public.proposal_interviews
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  interview_record public.proposal_interviews%rowtype;
  proposal_record public.proposals%rowtype;
  job_record public.jobs%rowtype;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if p_response not in ('confirmed', 'declined') then raise exception 'Choose confirm or decline' using errcode = '23514'; end if;
  select * into interview_record from public.proposal_interviews where id = p_interview_id for update;
  if not found then raise exception 'Interview not found' using errcode = 'P0002'; end if;
  select * into proposal_record from public.proposals where id = interview_record.proposal_id;
  if proposal_record.freelancer_user_id <> caller_id then raise exception 'Only the applicant can respond to this interview' using errcode = '42501'; end if;
  if interview_record.status <> 'proposed' then raise exception 'This interview request is no longer awaiting a response' using errcode = '23514'; end if;
  update public.proposal_interviews
  set status = p_response, responded_at = now(), updated_at = now()
  where id = p_interview_id returning * into interview_record;
  select * into job_record from public.jobs where id = proposal_record.job_id;
  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (
    job_record.client_user_id, 'proposal_interview_response',
    case when p_response = 'confirmed' then 'Interview confirmed' else 'Interview declined' end,
    job_record.title, '#proposals/' || proposal_record.id::text,
    jsonb_build_object('proposal_id', proposal_record.id, 'interview_id', p_interview_id, 'response', p_response)
  );
  return interview_record;
end;
$$;

create or replace function public.respond_to_proposal_offer(p_offer_id uuid, p_decision text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  offer_record public.proposal_offers%rowtype;
  proposal_record public.proposals%rowtype;
  job_record public.jobs%rowtype;
  contract_id uuid;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if p_decision not in ('accepted', 'declined') then raise exception 'Choose accept or decline' using errcode = '23514'; end if;
  select * into offer_record from public.proposal_offers where id = p_offer_id for update;
  if not found then raise exception 'Offer not found' using errcode = 'P0002'; end if;
  select * into proposal_record from public.proposals where id = offer_record.proposal_id for update;
  if proposal_record.freelancer_user_id <> caller_id then raise exception 'Only the applicant can respond to this offer' using errcode = '42501'; end if;
  if offer_record.status <> 'pending' then raise exception 'This offer is no longer awaiting a response' using errcode = '23514'; end if;
  select * into job_record from public.jobs where id = proposal_record.job_id;
  if p_decision = 'declined' then
    update public.proposal_offers set status = 'declined', responded_at = now(), updated_at = now()
    where id = p_offer_id returning * into offer_record;
    insert into public.notifications (user_id, notification_type, title, body, action_url, data)
    values (job_record.client_user_id, 'proposal_offer_declined', 'Offer declined', job_record.title,
      '#proposals/' || proposal_record.id::text,
      jsonb_build_object('proposal_id', proposal_record.id, 'offer_id', p_offer_id));
    return jsonb_build_object('decision', p_decision, 'contract_id', null);
  end if;

  update public.proposal_offers set status = 'accepted', responded_at = now(), updated_at = now()
  where id = p_offer_id returning * into offer_record;
  contract_id := public.create_contract_atomically(proposal_record.id, job_record.title, 1000);
  return jsonb_build_object('decision', p_decision, 'contract_id', contract_id);
end;
$$;

create or replace function public.get_freelancer_job_feed(p_limit integer default 12)
returns setof public.jobs
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
begin
  if caller_id is null or public.current_user_role() <> 'freelancer' then
    raise exception 'An active freelancer account is required' using errcode = '42501';
  end if;
  return query
  select job.*
  from public.jobs job
  left join public.freelancer_profiles freelancer on freelancer.user_id = caller_id
  where job.status = 'published'
    and job.visibility = 'public'
    and (job.application_deadline is null or job.application_deadline > now())
    and exists (
      select 1
      from public.job_skills matching_job_skill
      join public.freelancer_skills matching_freelancer_skill
        on matching_freelancer_skill.skill_id = matching_job_skill.skill_id
      where matching_job_skill.job_id = job.id
        and matching_freelancer_skill.freelancer_user_id = caller_id
    )
  order by
    (select count(*)
     from public.job_skills job_skill
     join public.freelancer_skills freelancer_skill
       on freelancer_skill.skill_id = job_skill.skill_id
     where job_skill.job_id = job.id
       and freelancer_skill.freelancer_user_id = caller_id) desc,
    (lower(trim(job.category)) = lower(trim(coalesce(freelancer.primary_category, '')))) desc,
    job.published_at desc nulls last,
    job.id
  limit greatest(1, least(coalesce(p_limit, 12), 50));
end;
$$;

-- Proposal state transitions must allow scheduled interviews and the server-side
-- acceptance that happens only after a freelancer accepts a saved offer.
create or replace function public.enforce_proposal_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  allowed_transition boolean;
  accepted_offer_exists boolean := false;
begin
  if new.status = old.status then return new; end if;
  if caller_id is null then raise exception 'An active verified account is required' using errcode = '42501'; end if;
  allowed_transition := case old.status
    when 'draft' then new.status in ('submitted', 'withdrawn')
    when 'submitted' then new.status in ('viewed', 'shortlisted', 'interview', 'rejected', 'withdrawn', 'accepted')
    when 'viewed' then new.status in ('shortlisted', 'interview', 'rejected', 'withdrawn', 'accepted')
    when 'shortlisted' then new.status in ('interview', 'rejected', 'withdrawn', 'accepted')
    when 'interview' then new.status in ('shortlisted', 'rejected', 'withdrawn', 'accepted')
    else false
  end;
  if not allowed_transition then raise exception 'Invalid proposal transition: % -> %', old.status, new.status using errcode = '23514'; end if;
  if new.status = 'accepted' then
    select exists (
      select 1 from public.proposal_offers offer
      where offer.proposal_id = old.id and offer.status = 'accepted'
    ) into accepted_offer_exists;
    if current_setting('workora.allow_proposal_accept', true) <> 'on' or not accepted_offer_exists then
      raise exception 'A freelancer must accept an offer before a contract is created' using errcode = '42501';
    end if;
  end if;
  if old.status = 'draft' and new.status = 'submitted'
    and current_setting('workora.allow_proposal_submit', true) <> 'on' then
    raise exception 'Draft proposals must use submit_proposal' using errcode = '42501';
  end if;
  if not public.is_admin()
    and current_setting('workora.allow_proposal_accept', true) <> 'on' then
    if caller_id = old.freelancer_user_id then
      if not (new.status = 'withdrawn' or (old.status = 'draft' and new.status = 'submitted')) then
        raise exception 'Freelancers may only submit or withdraw their own proposals' using errcode = '42501';
      end if;
    elsif not public.can_manage_job(old.job_id) then
      raise exception 'Not authorized to transition this proposal' using errcode = '42501';
    end if;
  end if;
  if new.status in ('rejected', 'withdrawn') then
    update public.proposal_offers
    set status = 'withdrawn', updated_at = now()
    where proposal_id = old.id and status = 'pending';
  end if;
  return new;
end;
$$;

create or replace function public.create_contract_atomically(
  p_proposal_id uuid,
  p_contract_title text default null,
  p_platform_fee_rate_basis_points integer default 1000
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  proposal_record public.proposals%rowtype;
  job_record public.jobs%rowtype;
  offer_record public.proposal_offers%rowtype;
  contract_id uuid;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if p_platform_fee_rate_basis_points not between 0 and 10000 then raise exception 'Invalid platform fee rate' using errcode = '22003'; end if;
  select * into proposal_record from public.proposals where id = p_proposal_id for update;
  if not found then raise exception 'Proposal not found' using errcode = 'P0002'; end if;
  select * into job_record from public.jobs where id = proposal_record.job_id for update;
  if not found then raise exception 'Job not found' using errcode = 'P0002'; end if;
  select * into offer_record from public.proposal_offers
  where proposal_id = p_proposal_id and status = 'accepted'
  order by responded_at desc nulls last, created_at desc limit 1;
  if offer_record.id is null then raise exception 'The freelancer must accept an offer before creating a contract' using errcode = '23514'; end if;
  if not public.can_manage_job(job_record.id)
    and caller_id <> proposal_record.freelancer_user_id then
    raise exception 'Not authorized to create this contract' using errcode = '42501';
  end if;
  select c.id into contract_id from public.contracts c where c.proposal_id = p_proposal_id;
  if contract_id is not null then return contract_id; end if;
  if job_record.status <> 'published' then raise exception 'This job is no longer open for hiring' using errcode = '23514'; end if;
  if proposal_record.status not in ('submitted', 'viewed', 'shortlisted', 'interview') then
    raise exception 'Proposal cannot be accepted from status %', proposal_record.status using errcode = '23514';
  end if;
  if proposal_record.freelancer_user_id = job_record.client_user_id then raise exception 'A client cannot hire themselves' using errcode = '23514'; end if;
  if offer_record.currency <> job_record.currency then raise exception 'Offer and job currencies must match' using errcode = '23514'; end if;
  if job_record.engagement_type = 'hourly' and offer_record.offered_rate_minor is null then
    raise exception 'Hourly contracts require an offered hourly rate' using errcode = '23514';
  elsif job_record.engagement_type in ('fixed', 'managed') and offer_record.offered_budget_minor is null then
    raise exception 'Fixed or managed contracts require an offered budget' using errcode = '23514';
  end if;

  perform set_config('workora.allow_proposal_accept', 'on', true);
  update public.proposals set status = 'accepted', updated_at = now() where id = p_proposal_id;
  update public.proposals set status = 'rejected', updated_at = now()
  where job_id = job_record.id and id <> p_proposal_id
    and status in ('submitted', 'viewed', 'shortlisted', 'interview');

  insert into public.contracts (
    job_id, proposal_id, client_user_id, freelancer_user_id, company_id, title,
    contract_type, currency, hourly_rate_minor, total_value_minor,
    platform_fee_rate_basis_points, status, funding_status
  ) values (
    job_record.id, proposal_record.id, job_record.client_user_id,
    proposal_record.freelancer_user_id, job_record.company_id,
    coalesce(nullif(trim(p_contract_title), ''), job_record.title),
    job_record.engagement_type, offer_record.currency, offer_record.offered_rate_minor,
    offer_record.offered_budget_minor, p_platform_fee_rate_basis_points,
    'pending_funding', 'not_funded'
  ) returning id into contract_id;

  perform set_config('workora.allow_job_fill', 'on', true);
  update public.jobs set status = 'filled', updated_at = now() where id = job_record.id;
  insert into public.contract_events (contract_id, actor_user_id, event_type, to_status, metadata)
  values (
    contract_id, caller_id, 'contract_created', 'pending_funding',
    jsonb_build_object(
      'proposal_id', p_proposal_id, 'job_id', job_record.id, 'offer_id', offer_record.id,
      'offer_terms', offer_record.terms, 'estimated_duration', offer_record.estimated_duration
    )
  );
  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, new_values)
  values (caller_id, 'contract.create', 'contracts', contract_id,
    jsonb_build_object('proposal_id', p_proposal_id, 'job_id', job_record.id, 'offer_id', offer_record.id));
  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values
    (job_record.client_user_id, 'contract_created', 'Contract created', job_record.title,
      '#contracts/' || contract_id::text, jsonb_build_object('contract_id', contract_id, 'job_id', job_record.id)),
    (proposal_record.freelancer_user_id, 'contract_created', 'You were hired', job_record.title,
      '#contracts/' || contract_id::text, jsonb_build_object('contract_id', contract_id, 'job_id', job_record.id));
  return contract_id;
end;
$$;

create or replace function public.accept_proposal_atomically(p_proposal_id uuid)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select public.create_contract_atomically(p_proposal_id, null, 1000)
$$;

revoke all on function public.send_proposal_offer(uuid, bigint, bigint, text, text) from public, anon;
revoke all on function public.schedule_proposal_interview(uuid, timestamptz, integer, text, text) from public, anon;
revoke all on function public.respond_to_proposal_interview(uuid, text) from public, anon;
revoke all on function public.respond_to_proposal_offer(uuid, text) from public, anon;
grant execute on function public.send_proposal_offer(uuid, bigint, bigint, text, text) to authenticated;
grant execute on function public.schedule_proposal_interview(uuid, timestamptz, integer, text, text) to authenticated;
grant execute on function public.respond_to_proposal_interview(uuid, text) to authenticated;
grant execute on function public.respond_to_proposal_offer(uuid, text) to authenticated;
revoke all on function public.get_freelancer_job_feed(integer) from public, anon;
grant execute on function public.get_freelancer_job_feed(integer) to authenticated;

comment on table public.proposal_offers is 'Client offers attached to an application; contracts are created only when the freelancer accepts.';
comment on table public.proposal_interviews is 'Proposed and confirmed in-platform screening calls for job applications.';
