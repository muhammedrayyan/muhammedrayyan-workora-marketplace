-- QA fixes for jobs, proposals and invitations (2026-11-25 end-to-end QA).
--
-- M-3  Invitations close when the job is filled, closed or cancelled, or when
--      the invited freelancer applies. Clients cannot invite someone who has
--      already applied to the same job.
-- M-11 Safe public client summary for job pages.
-- L-13 Optional rejection reason stored with the proposal.
-- L-15 Distinguish why a job page cannot be shown (filled, closed, not found).
--      Country-restricted jobs are enforced when a proposal is submitted.
--
-- Additive only: one new nullable column, new functions and new triggers.

-- ---------------------------------------------------------------------------
-- L-13: rejection reason
-- ---------------------------------------------------------------------------
alter table public.proposals
  add column if not exists rejection_reason text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'proposals_rejection_reason_length'
      and conrelid = 'public.proposals'::regclass
  ) then
    alter table public.proposals
      add constraint proposals_rejection_reason_length
      check (rejection_reason is null or char_length(rejection_reason) <= 1000);
  end if;
end;
$$;

comment on column public.proposals.rejection_reason is
  'Optional note from the client shown to the freelancer when a proposal is declined. Written only by reject_proposal().';

-- Only reject_proposal() may write the reason (the update policy otherwise lets
-- either party update their proposal row).
create or replace function public.guard_proposal_rejection_reason()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.rejection_reason is not null then
      raise exception 'A rejection reason can only be added when a proposal is declined'
        using errcode = '42501';
    end if;
    return new;
  end if;
  if new.rejection_reason is distinct from old.rejection_reason
     and coalesce(current_setting('workora.allow_proposal_rejection_reason', true), '') <> 'on' then
    raise exception 'A rejection reason can only be added when a proposal is declined'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_proposal_rejection_reason() from public, anon, authenticated;

drop trigger if exists proposals_guard_rejection_reason on public.proposals;
create trigger proposals_guard_rejection_reason
  before insert or update on public.proposals
  for each row execute function public.guard_proposal_rejection_reason();

create or replace function public.reject_proposal(p_proposal_id uuid, p_reason text default null)
returns public.proposals
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  proposal_record public.proposals%rowtype;
  normalized_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if caller_id is null then
    raise exception 'An active verified account is required' using errcode = '42501';
  end if;
  if normalized_reason is not null and char_length(normalized_reason) > 1000 then
    raise exception 'Keep the rejection reason under 1000 characters' using errcode = '22023';
  end if;

  select * into proposal_record from public.proposals where id = p_proposal_id for update;
  if not found then
    raise exception 'Proposal not found' using errcode = 'P0002';
  end if;
  if not public.can_manage_job(proposal_record.job_id) then
    raise exception 'Not authorized to manage this proposal' using errcode = '42501';
  end if;
  if proposal_record.status not in ('submitted', 'viewed', 'shortlisted', 'interview') then
    raise exception 'Only an active proposal can be declined' using errcode = '23514';
  end if;

  perform set_config('workora.allow_proposal_rejection_reason', 'on', true);
  update public.proposals
  set status = 'rejected',
      rejection_reason = normalized_reason,
      updated_at = now()
  where id = p_proposal_id
  returning * into proposal_record;
  perform set_config('workora.allow_proposal_rejection_reason', 'off', true);
  return proposal_record;
end;
$$;

revoke all on function public.reject_proposal(uuid, text) from public, anon, authenticated;
grant execute on function public.reject_proposal(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- M-3: close invitations when they can no longer lead to a proposal
-- ---------------------------------------------------------------------------

-- A filled, closed or cancelled job expires every open invitation for it.
-- Paused jobs keep their invitations: the client may reopen the job.
create or replace function public.close_invitations_for_inactive_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous_setting text := coalesce(current_setting('workora.allow_invitation_transition', true), '');
begin
  if new.status is not distinct from old.status
     or new.status not in ('filled', 'closed', 'cancelled') then
    return new;
  end if;
  begin
    perform set_config('workora.allow_invitation_transition', 'on', true);
    update public.job_invitations
    set status = 'expired', updated_at = now()
    where job_id = new.id
      and status in ('pending', 'viewed');
    perform set_config('workora.allow_invitation_transition', previous_setting, true);
  exception when insufficient_privilege then
    -- A restricted account must still be able to close its own job; the
    -- invitations then expire on their own date.
    perform set_config('workora.allow_invitation_transition', previous_setting, true);
  end;
  return new;
end;
$$;

revoke all on function public.close_invitations_for_inactive_job() from public, anon, authenticated;

drop trigger if exists jobs_close_invitations on public.jobs;
create trigger jobs_close_invitations
  after update of status on public.jobs
  for each row execute function public.close_invitations_for_inactive_job();

-- Submitting a proposal answers the invitation: mark it accepted so it no
-- longer shows "Accept & propose".
create or replace function public.close_invitations_after_application()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous_setting text := coalesce(current_setting('workora.allow_invitation_transition', true), '');
begin
  if new.status is not distinct from old.status
     or old.status <> 'draft'
     or new.status <> 'submitted' then
    return new;
  end if;
  begin
    perform set_config('workora.allow_invitation_transition', 'on', true);
    update public.job_invitations
    set status = 'accepted', updated_at = now()
    where job_id = new.job_id
      and freelancer_user_id = new.freelancer_user_id
      and status in ('pending', 'viewed');
    perform set_config('workora.allow_invitation_transition', previous_setting, true);
  exception when insufficient_privilege then
    perform set_config('workora.allow_invitation_transition', previous_setting, true);
  end;
  return new;
end;
$$;

revoke all on function public.close_invitations_after_application() from public, anon, authenticated;

drop trigger if exists proposals_close_invitations on public.proposals;
create trigger proposals_close_invitations
  after update of status on public.proposals
  for each row execute function public.close_invitations_after_application();

-- Clients cannot invite a freelancer who already has a live proposal (or was
-- hired) for the same job.
create or replace function public.prevent_invitation_for_applicant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.proposals as proposal
    where proposal.job_id = new.job_id
      and proposal.freelancer_user_id = new.freelancer_user_id
      and proposal.status in ('submitted', 'viewed', 'shortlisted', 'interview', 'accepted')
  ) then
    raise exception 'This freelancer has already applied to this job'
      using errcode = '23505', hint = 'invitation_already_applied';
  end if;
  return new;
end;
$$;

revoke all on function public.prevent_invitation_for_applicant() from public, anon, authenticated;

drop trigger if exists invitations_prevent_applicant on public.job_invitations;
create trigger invitations_prevent_applicant
  before insert on public.job_invitations
  for each row execute function public.prevent_invitation_for_applicant();

-- Backfill existing data quietly (no notification storm for old rows).
alter table public.job_invitations disable trigger invitations_notify_change;
select set_config('workora.allow_invitation_transition', 'on', false);
update public.job_invitations as invitation
set status = 'expired', updated_at = now()
from public.jobs as job
where job.id = invitation.job_id
  and job.status in ('filled', 'closed', 'cancelled')
  and invitation.status in ('pending', 'viewed');
update public.job_invitations as invitation
set status = 'accepted', updated_at = now()
where invitation.status in ('pending', 'viewed')
  and exists (
    select 1 from public.proposals as proposal
    where proposal.job_id = invitation.job_id
      and proposal.freelancer_user_id = invitation.freelancer_user_id
      and proposal.status in ('submitted', 'viewed', 'shortlisted', 'interview', 'accepted', 'rejected')
  );
select set_config('workora.allow_invitation_transition', 'off', false);
alter table public.job_invitations enable trigger invitations_notify_change;

-- ---------------------------------------------------------------------------
-- L-15: country-restricted jobs are enforced on submit
-- ---------------------------------------------------------------------------
create or replace function public.enforce_job_country_restriction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  job_countries text[];
  freelancer_country text;
begin
  if not (old.status = 'draft' and new.status = 'submitted') then
    return new;
  end if;
  select coalesce(job.allowed_countries, '{}'::text[]) into job_countries
  from public.jobs as job where job.id = new.job_id;
  if coalesce(array_length(job_countries, 1), 0) = 0 then
    return new;
  end if;
  -- A personal invitation from the client overrides the country list.
  if exists (
    select 1 from public.job_invitations as invitation
    where invitation.job_id = new.job_id
      and invitation.freelancer_user_id = new.freelancer_user_id
      and invitation.status in ('pending', 'viewed', 'accepted')
  ) then
    return new;
  end if;
  select upper(nullif(btrim(profile.country_code), '')) into freelancer_country
  from public.profiles as profile where profile.id = new.freelancer_user_id;
  if freelancer_country is null
     or not (freelancer_country = any (select upper(btrim(code)) from unnest(job_countries) as code)) then
    raise exception 'This job is only open to freelancers based in %', array_to_string(job_countries, ', ')
      using errcode = '23514', hint = 'job_country_restricted';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_job_country_restriction() from public, anon, authenticated;

drop trigger if exists proposals_enforce_country_restriction on public.proposals;
create trigger proposals_enforce_country_restriction
  before update of status on public.proposals
  for each row execute function public.enforce_job_country_restriction();

-- Why a job page cannot be shown. Only public listings reveal their state;
-- private, invitation-only, draft, hidden or missing jobs all read 'not_found'.
create or replace function public.get_job_availability(p_job_key text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  job_record public.jobs%rowtype;
  normalized_key text := btrim(coalesce(p_job_key, ''));
begin
  if normalized_key = '' or char_length(normalized_key) > 200 then
    return 'not_found';
  end if;
  if normalized_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select * into job_record from public.jobs where id = normalized_key::uuid;
  else
    select * into job_record from public.jobs where slug = normalized_key;
  end if;
  if not found then
    return 'not_found';
  end if;
  if public.can_view_job(job_record.id) then
    if job_record.status = 'published'
       and job_record.application_deadline is not null
       and job_record.application_deadline <= now() then
      return 'deadline_passed';
    end if;
    return case when job_record.status = 'published' then 'available' else job_record.status end;
  end if;
  if job_record.visibility <> 'public'
     or job_record.moderation_status <> 'visible'
     or job_record.published_at is null
     or (job_record.is_demo and not public.viewer_sees_demo())
     or job_record.status not in ('filled', 'closed', 'cancelled', 'paused') then
    return 'not_found';
  end if;
  return job_record.status;
end;
$$;

revoke all on function public.get_job_availability(text) from public, anon, authenticated;
grant execute on function public.get_job_availability(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- M-11: public client summary for a job page
-- ---------------------------------------------------------------------------
create or replace function public.get_job_client_summary(p_job_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  job_record public.jobs%rowtype;
  client_record public.profiles%rowtype;
  company_record public.companies%rowtype;
  public_company boolean := false;
  jobs_posted integer := 0;
  hires integer := 0;
  country text;
begin
  if p_job_id is null or not public.can_view_job(p_job_id) then
    return null;
  end if;
  select * into job_record from public.jobs where id = p_job_id;
  select * into client_record from public.profiles where id = job_record.client_user_id;
  if job_record.company_id is not null then
    select * into company_record from public.companies where id = job_record.company_id;
    public_company := found and company_record.verification_status = 'verified';
  end if;

  select count(*) into jobs_posted
  from public.jobs as job
  where job.client_user_id = job_record.client_user_id
    and job.published_at is not null
    and job.moderation_status = 'visible';
  select count(*) into hires
  from public.contracts as contract
  where contract.client_user_id = job_record.client_user_id;

  country := case
    when public_company and nullif(btrim(company_record.country_code), '') is not null
      then upper(company_record.country_code)
    when coalesce(client_record.location_visibility, 'private') <> 'private'
      then upper(nullif(btrim(client_record.country_code), ''))
    else null
  end;

  return jsonb_build_object(
    'company_name', case when public_company then company_record.name else null end,
    'company_verified', public_company,
    'client_approved', coalesce(client_record.profile_review_status = 'approved', false),
    'country_code', country,
    'member_since', date_trunc('month', client_record.created_at),
    'jobs_posted', jobs_posted,
    'hires', hires,
    'review_average_rating', case when coalesce(client_record.review_count, 0) > 0 then client_record.review_average_rating else null end,
    'review_count', coalesce(client_record.review_count, 0)
  );
end;
$$;

revoke all on function public.get_job_client_summary(uuid) from public, anon, authenticated;
grant execute on function public.get_job_client_summary(uuid) to anon, authenticated;
