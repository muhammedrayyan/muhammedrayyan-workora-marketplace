-- Launch security blockers.
--
-- 1. A milestone can no longer have both a release and a refund in flight or
--    completed. Previously each prepare_* RPC only looked at its own
--    transaction type, so a concurrent (or retried) release and refund could
--    both reach Stripe and pay the same escrow out twice. Both RPCs lock the
--    milestone row FOR UPDATE before inserting, so this insert-time check is
--    serialised per milestone.
-- 2. Freelancers may only insert proposals as unsubmitted drafts. The status
--    trigger only runs on UPDATE, so a direct REST insert could previously
--    create a 'submitted' (or 'accepted') proposal without submit_proposal's
--    validation or GoSpark debit.
-- 3. Guard triggers treat a never-set workora.* session flag as off.
--    current_setting(name, true) returns NULL on a connection where the flag
--    was never set, and NULL <> 'on' is NULL, so those guards silently passed.
--    Function bodies below are copied from their latest definitions with only
--    the flag comparisons wrapped in coalesce(..., '').

-- 1. Release/refund exclusivity --------------------------------------------

create or replace function public.guard_milestone_payout_exclusivity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  conflicting_type text;
begin
  if new.milestone_id is null or new.transaction_type not in ('release', 'refund') then
    return new;
  end if;
  conflicting_type := case new.transaction_type when 'release' then 'refund' else 'release' end;
  if exists (
    select 1 from public.payment_transactions existing
    where existing.milestone_id = new.milestone_id
      and existing.transaction_type = conflicting_type
      and existing.status in ('pending', 'processing', 'succeeded')
  ) then
    raise exception 'A milestone % is already in progress or completed', conflicting_type
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists payment_transactions_payout_exclusivity on public.payment_transactions;
create trigger payment_transactions_payout_exclusivity
before insert on public.payment_transactions
for each row execute function public.guard_milestone_payout_exclusivity();

revoke all on function public.guard_milestone_payout_exclusivity() from public, anon, authenticated;

-- 2. Proposals start as drafts ---------------------------------------------

drop policy if exists proposals_insert_freelancer on public.proposals;
create policy proposals_insert_freelancer on public.proposals for insert to authenticated
with check (
  freelancer_user_id = auth.uid()
  and public.current_user_role() = 'freelancer'
  and status = 'draft'
  and submitted_at is null
  and gosparks_spent = 0
  and exists (
    select 1 from public.jobs j where j.id = job_id and j.status = 'published'
      and (j.visibility = 'public' or public.has_active_job_invitation(j.id))
      and (j.application_deadline is null or j.application_deadline > now())
  )
);

-- 3. Fail-closed guard flags -----------------------------------------------

create or replace function public.guard_profile_sensitive_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.id is distinct from old.id then
    raise exception 'Profile identity is immutable' using errcode = '42501';
  end if;
  if auth.uid() is not null and (
    new.email is distinct from old.email
    or new.email_verified_at is distinct from old.email_verified_at
  ) then
    raise exception 'Authentication-managed profile fields cannot be changed directly'
      using errcode = '42501';
  end if;
  if auth.uid() is not null and not public.is_admin() and (
    new.role is distinct from old.role
    or new.account_status is distinct from old.account_status
    or (
      new.onboarding_completed is distinct from old.onboarding_completed
      and coalesce(current_setting('workora.allow_profile_completeness', true), '') <> 'on'
    )
    or (
      new.onboarding_confirmed_at is distinct from old.onboarding_confirmed_at
      and coalesce(current_setting('workora.allow_profile_completeness', true), '') <> 'on'
    )
    or (
      new.onboarding_version is distinct from old.onboarding_version
      and coalesce(current_setting('workora.allow_profile_completeness', true), '') <> 'on'
    )
    or (
      new.onboarding_step is distinct from old.onboarding_step
      and coalesce(current_setting('workora.allow_onboarding_step', true), '') <> 'on'
      and coalesce(current_setting('workora.allow_profile_completeness', true), '') <> 'on'
    )
  ) then
    raise exception 'Privileged profile fields cannot be changed by the profile owner'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function public.guard_job_ownership_and_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  allowed_transition boolean;
begin
  if new.client_user_id is distinct from old.client_user_id or new.company_id is distinct from old.company_id then
    raise exception 'Job ownership cannot be changed after creation' using errcode = '42501';
  end if;
  if new.status = old.status then return new; end if;
  allowed_transition := case old.status
    when 'draft' then new.status in ('published', 'cancelled')
    when 'published' then new.status in ('paused', 'closed', 'cancelled', 'filled')
    when 'paused' then new.status in ('published', 'closed', 'cancelled', 'filled')
    when 'closed' then new.status = 'published'
    else false
  end;
  if not allowed_transition then
    raise exception 'Invalid job transition: % -> %', old.status, new.status using errcode = '23514';
  end if;
  if new.status = 'filled' and coalesce(current_setting('workora.allow_job_fill', true), '') <> 'on' then
    raise exception 'Jobs may only be filled by atomic proposal acceptance' using errcode = '42501';
  end if;
  if new.status <> 'filled' and coalesce(current_setting('workora.allow_job_transition', true), '') <> 'on' then
    raise exception 'Job status changes must use change_job_status' using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function public.guard_freelancer_system_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'Freelancer profile ownership is immutable' using errcode = '42501';
  end if;
  if auth.uid() is not null
    and not public.is_admin()
    and coalesce(current_setting('workora.allow_freelancer_system_update', true), '') <> 'on'
    and (
      new.verification_status is distinct from old.verification_status
      or new.average_rating is distinct from old.average_rating
      or new.completed_contracts_count is distinct from old.completed_contracts_count
      or new.total_earned_minor is distinct from old.total_earned_minor
    ) then
    raise exception 'Server-maintained freelancer fields cannot be changed by the profile owner' using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function public.guard_milestone_terms()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.contract_id is distinct from old.contract_id
    or new.currency is distinct from old.currency
    or (old.status <> 'draft' and (
      new.title is distinct from old.title
      or new.description is distinct from old.description
      or new.amount_minor is distinct from old.amount_minor
      or new.due_at is distinct from old.due_at
      or new.sequence is distinct from old.sequence
    )) then
    raise exception 'Funded or active milestone terms are immutable' using errcode = '42501';
  end if;
  if coalesce(current_setting('workora.allow_milestone_transition', true), '') <> 'on' and (
    new.funded_at is distinct from old.funded_at
    or new.submitted_at is distinct from old.submitted_at
    or new.approved_at is distinct from old.approved_at
    or new.released_at is distinct from old.released_at
    or new.funding_source is distinct from old.funding_source
  ) then
    raise exception 'Milestone funding and lifecycle fields are server-maintained' using errcode = '42501';
  end if;
  return new;
end;
$$;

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
    if coalesce(current_setting('workora.allow_proposal_accept', true), '') <> 'on' or not accepted_offer_exists then
      raise exception 'A freelancer must accept an offer before a contract is created' using errcode = '42501';
    end if;
  end if;
  if old.status = 'draft' and new.status = 'submitted'
    and coalesce(current_setting('workora.allow_proposal_submit', true), '') <> 'on' then
    raise exception 'Draft proposals must use submit_proposal' using errcode = '42501';
  end if;
  if not public.is_admin()
    and coalesce(current_setting('workora.allow_proposal_accept', true), '') <> 'on' then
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

create or replace function public.enforce_contract_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status <> old.status and coalesce(current_setting('workora.allow_contract_transition', true), '') <> 'on' then
    raise exception 'Contract status changes must use change_contract_state' using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function public.enforce_milestone_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status <> old.status and coalesce(current_setting('workora.allow_milestone_transition', true), '') <> 'on' then
    raise exception 'Milestone status changes must use change_milestone_state' using errcode = '42501';
  end if;
  return new;
end;
$$;
