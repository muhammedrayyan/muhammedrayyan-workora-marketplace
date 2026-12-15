-- Administrator permissions over client and freelancer accounts: gaps found
-- by the permissions QA pass (2026-11-29).
--
-- 1. Scoped restrictions. "Full account" (the first scope in the User 360
--    form) failed for every administrator: admin_apply_restriction and
--    admin_release_restriction changed profiles.account_status without
--    opening the protected moderation workflow, so the profile guards
--    refused it. Both functions now open and close that workflow around the
--    profile update. They also refuse any active administrator as a target
--    (not only super administrators): administrator access is managed on the
--    Admin team page, as admin_set_account_access already enforces, so a
--    trust & safety administrator can no longer login-lock a finance
--    administrator.
-- 2. admin_set_user_status (legacy, unused by the app) let a super
--    administrator suspend another super administrator, skipped the member
--    notice and ignored the Admin-team rule. It now delegates to
--    admin_set_account_access, keeping its signature and return type.
-- 3. Direct table reads. Payment transactions, ledger entries, Stripe
--    connected accounts, webhook events, non-public platform settings and
--    the audit tables were readable by every administrator role with a
--    recent MFA check (content, support-lite, ...). Each policy now also
--    needs the matching permission: finance.read for money tables,
--    finance.read or system.read for webhook events, settings.read or
--    finance.read for private settings, audit.read for the audit tables
--    (an administrator still sees the actions they took themselves).
-- 4. Administrator refunds. stripe-refund-milestone accepted any profile
--    whose role is 'admin' (auditor, content, support-lite, or a
--    deactivated membership) and wrote no administrator audit entry.
--    prepare_milestone_refund now requires an active membership holding
--    finance.adjust, and admin_authorize_milestone_refund lets the Edge
--    Function check finance.adjust + fresh MFA as the caller and record the
--    reason in the audit history before any refund is prepared.
--
-- 5. Read-only "view as" sessions could still change the member's sign-in
--    security through the Auth API, which the database guards never saw:
--    enrol and verify an authenticator (the member is then challenged by a
--    factor the administrator holds), request an email change and edit
--    user metadata. Like the existing password guard, these Auth tables now
--    refuse such changes while a view session of that member is open.
-- 6. Audit rows for job, contract, timesheet, support, company and report
--    actions were written without a target member, so they never showed in
--    that member's activity history. A BEFORE INSERT trigger on
--    admin_actions fills target_user_id from the acted-on record.
--
-- 7. Moderation by non-super roles failed in the database although the RPC
--    and the UI allowed it: three guard triggers only trusted the legacy
--    super-administrator check (is_admin). Hiding, pausing or closing a job
--    and voiding a timesheet entry (marketplace.moderate: operations, trust
--    & safety) and verifying a company (companies.manage: operations) now
--    pass when the caller holds that permission and, for jobs, the protected
--    moderation workflow is open.
--
-- Re-runnable: every statement is create-or-replace or drop-if-exists.

-- 1. Scoped restrictions -------------------------------------------------
create or replace function public.admin_apply_restriction(
  p_user_id uuid, p_scope text, p_reason_code text, p_reason text,
  p_internal_note text default '', p_expires_at timestamptz default null,
  p_related_type text default null, p_related_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare restriction_id uuid; before_value jsonb;
begin
  perform public.require_admin_permission('users.restrict', true);
  if p_user_id = auth.uid() then
    raise exception 'Administrators cannot restrict their current session' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.admin_memberships
    where user_id = p_user_id and role_key = 'super_admin' and status = 'active'
  ) then
    raise exception 'Active super administrators require administrator-team review'
      using errcode = '42501';
  end if;
  if exists (
    select 1 from public.admin_memberships where user_id = p_user_id and status = 'active'
  ) or exists (
    select 1 from public.profiles where id = p_user_id and role = 'admin'
  ) then
    raise exception 'Administrator access is managed from the Admin team page.' using errcode = '42501';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'Restriction expiration must be in the future' using errcode = '22023';
  end if;
  select to_jsonb(profile) into before_value from public.profiles profile where profile.id = p_user_id;
  if before_value is null then raise exception 'User account was not found' using errcode = 'P0002'; end if;

  insert into public.account_restrictions (
    user_id, scope, reason_code, administrator_reason, internal_note, expires_at,
    created_by_user_id, related_type, related_id
  ) values (
    p_user_id, p_scope, lower(trim(p_reason_code)),
    public.sanitize_admin_audit_reason(p_reason), left(coalesce(p_internal_note, ''), 10000),
    p_expires_at, auth.uid(), p_related_type, p_related_id
  ) returning id into restriction_id;

  if p_scope = 'full_account' then
    -- The profile guards accept an account-status change only inside the
    -- protected moderation workflow, which this function is.
    perform set_config('workora.allow_admin_moderation', 'on', true);
    update public.profiles set account_status = 'suspended', updated_at = now()
    where id = p_user_id;
    perform set_config('workora.allow_admin_moderation', 'off', true);
  end if;
  perform public.append_admin_action(
    'restriction.applied', 'account_restrictions', restriction_id, p_user_id,
    p_reason, before_value,
    jsonb_build_object('scope', p_scope, 'expires_at', p_expires_at),
    jsonb_build_object('reason_code', p_reason_code, 'related_type', p_related_type),
    (select correlation_id from public.account_restrictions where id = restriction_id)
  );
  return restriction_id;
end;
$$;

create or replace function public.admin_release_restriction(p_restriction_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare restriction public.account_restrictions%rowtype;
begin
  perform public.require_admin_permission('users.restrict', true);
  select * into restriction from public.account_restrictions
  where id = p_restriction_id for update;
  if not found or restriction.status <> 'active' then
    raise exception 'Active restriction was not found' using errcode = 'P0002';
  end if;
  update public.account_restrictions
  set status = 'released', released_at = now(), released_by_user_id = auth.uid(),
      release_reason = public.sanitize_admin_audit_reason(p_reason)
  where id = p_restriction_id;
  if restriction.scope = 'full_account' and not exists (
    select 1 from public.account_restrictions
    where user_id = restriction.user_id and id <> restriction.id
      and status = 'active' and scope = 'full_account'
      and (expires_at is null or expires_at > now())
  ) then
    perform set_config('workora.allow_admin_moderation', 'on', true);
    update public.profiles
    set account_status = case when email_verified_at is null then 'pending' else 'active' end,
        updated_at = now()
    where id = restriction.user_id;
    perform set_config('workora.allow_admin_moderation', 'off', true);
  end if;
  perform public.append_admin_action(
    'restriction.released', 'account_restrictions', restriction.id,
    restriction.user_id, p_reason, to_jsonb(restriction),
    (select to_jsonb(r) from public.account_restrictions r where r.id = restriction.id)
  );
end;
$$;

revoke all on function public.admin_apply_restriction(uuid, text, text, text, text, timestamptz, text, uuid) from public, anon;
grant execute on function public.admin_apply_restriction(uuid, text, text, text, text, timestamptz, text, uuid) to authenticated;
revoke all on function public.admin_release_restriction(uuid, text) from public, anon;
grant execute on function public.admin_release_restriction(uuid, text) to authenticated;

-- 2. Legacy account status ----------------------------------------------
create or replace function public.admin_set_user_status(p_user_id uuid, p_status text, p_reason text)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare after_row public.profiles%rowtype;
begin
  -- Same checks, notice and audit entry as the User 360 suspend/reinstate:
  -- users.restrict with fresh MFA, never yourself, never an administrator.
  perform public.admin_set_account_access(p_user_id, p_status, p_reason, null::text);
  select * into after_row from public.profiles where id = p_user_id;
  return after_row;
end;
$$;

revoke all on function public.admin_set_user_status(uuid, text, text) from public, anon;
grant execute on function public.admin_set_user_status(uuid, text, text) to authenticated;

-- 3. Direct table reads need the matching permission ---------------------
drop policy if exists payment_transactions_select_parties on public.payment_transactions;
create policy payment_transactions_select_parties on public.payment_transactions
  for select to authenticated
  using (
    payer_user_id = (select auth.uid())
    or payee_user_id = (select auth.uid())
    or (public.has_recent_admin_verification() and public.admin_has_permission('finance.read'))
  );

drop policy if exists ledger_entries_select_owner_admin on public.ledger_entries;
create policy ledger_entries_select_owner_admin on public.ledger_entries
  for select to authenticated
  using (
    account_user_id = (select auth.uid())
    or (public.has_recent_admin_verification() and public.admin_has_permission('finance.read'))
  );

drop policy if exists connected_accounts_select_owner_admin on public.stripe_connected_accounts;
create policy connected_accounts_select_owner_admin on public.stripe_connected_accounts
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (public.has_recent_admin_verification() and public.admin_has_permission('finance.read'))
  );

drop policy if exists webhook_events_select_admin on public.webhook_events;
create policy webhook_events_select_admin on public.webhook_events
  for select to authenticated
  using (
    public.has_recent_admin_verification()
    and (public.admin_has_permission('finance.read') or public.admin_has_permission('system.read'))
  );

drop policy if exists settings_select_public_admin on public.platform_settings;
create policy settings_select_public_admin on public.platform_settings
  for select to anon, authenticated
  using (
    is_public
    or (public.has_recent_admin_verification()
      and (public.admin_has_permission('settings.read') or public.admin_has_permission('finance.read')))
  );

drop policy if exists admin_actions_select_admin on public.admin_actions;
create policy admin_actions_select_admin on public.admin_actions
  for select to authenticated
  using (
    public.has_recent_admin_verification()
    and (admin_user_id = (select auth.uid()) or public.admin_has_permission('audit.read'))
  );

drop policy if exists audit_logs_select_admin on public.audit_logs;
create policy audit_logs_select_admin on public.audit_logs
  for select to authenticated
  using (
    public.has_recent_admin_verification()
    and (actor_user_id = (select auth.uid()) or public.admin_has_permission('audit.read'))
  );

-- 4. Administrator refunds ------------------------------------------------
create or replace function public.admin_authorize_milestone_refund(p_milestone_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  milestone_record public.milestones%rowtype;
  contract_record public.contracts%rowtype;
begin
  perform public.require_admin_permission('finance.adjust', true);
  select * into milestone_record from public.milestones where id = p_milestone_id;
  if not found then raise exception 'Milestone not found' using errcode = 'P0002'; end if;
  select * into contract_record from public.contracts where id = milestone_record.contract_id;
  -- refund.* actions are sensitive: append_admin_action also requires MFA
  -- within the last 10 minutes and a reason of at least 10 characters.
  return public.append_admin_action(
    'refund.requested', 'milestones', milestone_record.id, contract_record.client_user_id, p_reason,
    jsonb_build_object('milestone_status', milestone_record.status, 'amount_minor', milestone_record.amount_minor),
    jsonb_build_object('refund_requested', true),
    jsonb_build_object('contract_id', contract_record.id, 'freelancer_user_id', contract_record.freelancer_user_id)
  );
end;
$$;

revoke all on function public.admin_authorize_milestone_refund(uuid, text) from public, anon;
grant execute on function public.admin_authorize_milestone_refund(uuid, text) to authenticated;

create or replace function public.prepare_milestone_refund(p_actor_user_id uuid, p_milestone_id uuid, p_amount_minor bigint, p_idempotency_key text)
returns public.payment_transactions
language plpgsql
security definer
set search_path = ''
as $$
declare
  milestone_record public.milestones%rowtype;
  contract_record public.contracts%rowtype;
  funding_record public.payment_transactions%rowtype;
  transaction_record public.payment_transactions%rowtype;
  already_refunded bigint;
  refundable_amount bigint;
  requested_amount bigint;
  refund_policy text;
begin
  perform public.payment_require_test_mode();
  if p_actor_user_id is null then raise exception 'Authenticated actor is required' using errcode = '42501'; end if;
  if length(trim(coalesce(p_idempotency_key, ''))) not between 16 and 180 then
    raise exception 'A valid idempotency key is required' using errcode = '22023';
  end if;

  select * into milestone_record from public.milestones where id = p_milestone_id for update;
  if not found then raise exception 'Milestone not found' using errcode = 'P0002'; end if;
  select * into contract_record from public.contracts where id = milestone_record.contract_id for update;
  -- An administrator refund needs an active membership whose role holds
  -- finance.adjust; a profile that merely says 'admin' is not enough.
  if p_actor_user_id <> contract_record.client_user_id and not exists (
    select 1
    from public.profiles profile
    join public.admin_memberships membership on membership.user_id = profile.id and membership.status = 'active'
    join public.admin_role_permissions allowed on allowed.role_key = membership.role_key
      and allowed.permission_key = 'finance.adjust'
    where profile.id = p_actor_user_id and profile.role = 'admin' and profile.account_status = 'active'
  ) then
    raise exception 'Only the contract client or an administrator can request this refund' using errcode = '42501';
  end if;
  if milestone_record.status in ('released', 'refunded', 'cancelled') then
    raise exception 'This milestone is not eligible for a refund' using errcode = '23514';
  end if;

  select * into funding_record from public.payment_transactions
  where milestone_id = p_milestone_id and transaction_type = 'funding' and status = 'succeeded'
  order by processed_at desc nulls last, created_at desc limit 1 for update;
  if not found or funding_record.stripe_payment_intent_id is null then
    raise exception 'Verified Stripe funding is required before a refund' using errcode = '23514';
  end if;

  select coalesce(sum(amount_minor), 0) into already_refunded
  from public.payment_transactions
  where milestone_id = p_milestone_id and transaction_type = 'refund' and status = 'succeeded';
  refundable_amount := funding_record.amount_minor - already_refunded;
  requested_amount := coalesce(p_amount_minor, refundable_amount);
  if requested_amount <= 0 or requested_amount > refundable_amount then
    raise exception 'Refund amount exceeds the refundable milestone balance' using errcode = '23514';
  end if;
  refund_policy := coalesce(public.payment_setting('payments.refund_policy') #>> '{}', 'full_before_release');
  if refund_policy = 'full_before_release' and requested_amount <> refundable_amount then
    raise exception 'The current Workora policy permits only a full remaining refund' using errcode = '23514';
  end if;

  select * into transaction_record from public.payment_transactions
  where idempotency_key = p_idempotency_key for update;
  if found then
    if transaction_record.milestone_id <> p_milestone_id
      or transaction_record.transaction_type <> 'refund'
      or transaction_record.amount_minor <> requested_amount then
      raise exception 'Idempotency key was already used for another operation' using errcode = '23505';
    end if;
    return transaction_record;
  end if;

  insert into public.payment_transactions (
    contract_id, milestone_id, payer_user_id, payee_user_id, requested_by_user_id,
    transaction_type, provider, idempotency_key, amount_minor, platform_fee_minor,
    net_amount_minor, currency, status, provider_status, provider_data
  ) values (
    contract_record.id, milestone_record.id, contract_record.freelancer_user_id,
    contract_record.client_user_id, p_actor_user_id, 'refund', 'stripe',
    p_idempotency_key, requested_amount, 0, requested_amount, funding_record.currency,
    'pending', 'refund_not_created', jsonb_build_object(
      'source_payment_intent_id', funding_record.stripe_payment_intent_id,
      'source_funding_transaction_id', funding_record.id,
      'source_account', 'platform',
      'refund_policy', refund_policy
    )
  ) returning * into transaction_record;
  return transaction_record;
end;
$$;

revoke all on function public.prepare_milestone_refund(uuid, uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.prepare_milestone_refund(uuid, uuid, bigint, text) to service_role;

-- 5. View-as sessions cannot change the member's sign-in security ---------
create or replace function public.admin_view_open_for(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_view_sessions view_session
    where view_session.target_user_id = p_user_id
      and view_session.ended_at is null
      and view_session.expires_at > now()
  )
$$;

create or replace function public.block_auth_identity_change_during_admin_view()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (
    new.email is distinct from old.email
    or coalesce(new.email_change, '') is distinct from coalesce(old.email_change, '')
    or new.phone is distinct from old.phone
    or coalesce(new.phone_change, '') is distinct from coalesce(old.phone_change, '')
    -- Signing the view session in may set email_verified; nothing else may change.
    or (coalesce(new.raw_user_meta_data, '{}'::jsonb) - 'email_verified')
       is distinct from (coalesce(old.raw_user_meta_data, '{}'::jsonb) - 'email_verified')
  ) and public.admin_view_open_for(new.id) then
    raise exception 'Account details cannot be changed while an administrator is viewing this account.'
      using errcode = '42501', hint = 'workora_view_only';
  end if;
  return new;
end;
$$;

create or replace function public.block_mfa_change_during_admin_view()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.admin_view_open_for(case when tg_op = 'DELETE' then old.user_id else new.user_id end) then
    raise exception 'Sign-in security cannot be changed while an administrator is viewing this account.'
      using errcode = '42501', hint = 'workora_view_only';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function public.admin_view_open_for(uuid) from public, anon, authenticated;
revoke all on function public.block_auth_identity_change_during_admin_view() from public, anon, authenticated;
revoke all on function public.block_mfa_change_during_admin_view() from public, anon, authenticated;

drop trigger if exists block_identity_change_during_admin_view on auth.users;
create trigger block_identity_change_during_admin_view
before update of email, email_change, phone, phone_change, raw_user_meta_data on auth.users
for each row execute function public.block_auth_identity_change_during_admin_view();

drop trigger if exists block_mfa_change_during_admin_view on auth.mfa_factors;
create trigger block_mfa_change_during_admin_view
before insert or update or delete on auth.mfa_factors
for each row execute function public.block_mfa_change_during_admin_view();

-- 6. Audit rows name the member the action touched -------------------------
create or replace function public.fill_admin_action_target_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.target_user_id is null and new.target_record_id is not null then
    new.target_user_id := case new.target_table
      when 'job' then (select client_user_id from public.jobs where id = new.target_record_id)
      when 'jobs' then (select client_user_id from public.jobs where id = new.target_record_id)
      when 'contract' then (select client_user_id from public.contracts where id = new.target_record_id)
      when 'contracts' then (select client_user_id from public.contracts where id = new.target_record_id)
      when 'work_diary' then (select freelancer_user_id from public.work_diary_entries where id = new.target_record_id)
      when 'work_diary_entries' then (select freelancer_user_id from public.work_diary_entries where id = new.target_record_id)
      when 'support' then (select user_id from public.support_requests where id = new.target_record_id)
      when 'support_requests' then (select user_id from public.support_requests where id = new.target_record_id)
      when 'company' then (select owner_user_id from public.companies where id = new.target_record_id)
      when 'companies' then (select owner_user_id from public.companies where id = new.target_record_id)
      when 'message_report' then (select reporter_user_id from public.message_reports where id = new.target_record_id)
      when 'message_reports' then (select reporter_user_id from public.message_reports where id = new.target_record_id)
      when 'user_reports' then (select reported_user_id from public.user_reports where id = new.target_record_id)
      when 'disputes' then (select opened_by_user_id from public.disputes where id = new.target_record_id)
      else null
    end;
  end if;
  return new;
end;
$$;

revoke all on function public.fill_admin_action_target_user() from public, anon, authenticated;

drop trigger if exists aa_fill_admin_action_target_user on public.admin_actions;
create trigger aa_fill_admin_action_target_user
before insert on public.admin_actions
for each row execute function public.fill_admin_action_target_user();

-- 7. Guard triggers honour the moderation permissions ----------------------
create or replace function public.enforce_job_company_write_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  caller_role text;
begin
  -- Trusted maintenance and service-role workflows do not carry an end-user
  -- JWT. Their authorization is handled by the invoking server process.
  if caller_id is null then
    return new;
  end if;

  caller_role := public.current_user_role();
  if public.current_active_user() is null or caller_role is null then
    raise exception 'A verified active account is required'
      using errcode = '42501';
  end if;

  -- Administrators holding marketplace.moderate act through admin_resource_action,
  -- which opens the protected moderation workflow before changing the job.
  if public.is_admin()
    or (coalesce(current_setting('workora.allow_admin_moderation', true), '') = 'on'
      and public.admin_has_permission('marketplace.moderate')) then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if caller_role <> 'client' or new.client_user_id <> caller_id then
      raise exception 'Only the active client may create this job'
        using errcode = '42501';
    end if;

    if new.company_id is not null
       and not (
         exists (
           select 1
           from public.companies as company
           where company.id = new.company_id
             and company.owner_user_id = caller_id
         )
         or public.is_company_member(
           new.company_id,
           array['owner', 'admin', 'hiring_manager']::text[]
         )
       ) then
      raise exception 'Your company role cannot create jobs'
        using errcode = '42501';
    end if;
  elsif not public.can_manage_job(old.id) then
    if coalesce(current_setting('workora.allow_job_fill', true), '') = 'on'
       and old.status in ('published', 'paused')
       and new.status = 'filled'
       and (to_jsonb(new) - 'status' - 'updated_at')
         = (to_jsonb(old) - 'status' - 'updated_at') then
      return new;
    end if;
    raise exception 'Your company role cannot modify this job'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function public.guard_work_diary_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  contract_record public.contracts%rowtype;
  existing_minutes integer;
  caller_timezone text;
  caller_local_date date;
  -- Voiding an entry is a moderation action (admin_resource_action) that
  -- operations and trust & safety administrators may take, not only the
  -- super administrator.
  moderator boolean := public.is_admin() or (
    tg_op = 'UPDATE' and new.status = 'void' and old.status <> 'void'
    and public.admin_has_permission('marketplace.moderate')
    and (to_jsonb(new) - 'status' - 'updated_at') = (to_jsonb(old) - 'status' - 'updated_at')
  );
begin
  if caller_id is null then
    raise exception 'An active verified account is required' using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' then
    if new.contract_id is distinct from old.contract_id
      or new.freelancer_user_id is distinct from old.freelancer_user_id then
      raise exception 'Work diary ownership and contract are immutable'
        using errcode = '42501';
    end if;
    if old.status <> 'recorded' and not moderator then
      raise exception 'Locked work diary entries cannot be changed'
        using errcode = '42501';
    end if;
  end if;

  if not moderator then
    if public.current_user_role() <> 'freelancer'
      or new.freelancer_user_id <> caller_id then
      raise exception 'Only the freelancer owner can record contract time'
        using errcode = '42501';
    end if;
    if new.status <> 'recorded' then
      raise exception 'Work diary lifecycle fields are server maintained'
        using errcode = '42501';
    end if;
  end if;

  select *
  into contract_record
  from public.contracts
  where id = new.contract_id;

  if not found
    or contract_record.freelancer_user_id <> new.freelancer_user_id
    or contract_record.contract_type <> 'hourly' then
    raise exception 'Time must belong to the freelancer active hourly contract'
      using errcode = '23514';
  end if;

  if not moderator and contract_record.status <> 'active' then
    raise exception 'Time can only be added to an active contract'
      using errcode = '23514';
  end if;

  select coalesce(nullif(profile.timezone, ''), 'UTC')
  into caller_timezone
  from public.profiles as profile
  where profile.id = new.freelancer_user_id;

  begin
    caller_local_date := (now() at time zone caller_timezone)::date;
  exception when invalid_parameter_value then
    caller_local_date := current_date;
  end;

  if new.work_date > caller_local_date then
    raise exception 'Work diary entries cannot be dated in the future'
      using errcode = '23514';
  end if;

  select coalesce(sum(entry.minutes), 0)::integer
  into existing_minutes
  from public.work_diary_entries as entry
  where entry.freelancer_user_id = new.freelancer_user_id
    and entry.work_date = new.work_date
    and entry.status <> 'void'
    and (tg_op = 'INSERT' or entry.id <> new.id);

  if existing_minutes + new.minutes > 1440 then
    raise exception 'Daily work diary total cannot exceed 24 hours'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create or replace function public.guard_company_verification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Administrators holding companies.manage verify through
  -- admin_set_company_verification / admin_resource_action.
  if auth.uid() is null or public.is_admin() or public.admin_has_permission('companies.manage') then return new; end if;
  if tg_op = 'INSERT' then
    new.verification_status := 'unverified';
  elsif new.verification_status is distinct from old.verification_status then
    raise exception 'Company verification is managed by GoWorkora administrators' using errcode = '42501';
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
