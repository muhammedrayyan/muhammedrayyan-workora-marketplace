-- Control Centre operations console for the closed beta.
--
-- 1. Two new permissions: users.notes (write internal notes on accounts and
--    support requests) and users.notify (send a member an in-app + email
--    notice). Super, operations, support and trust & safety administrators
--    receive both by default.
-- 2. admin_notes: append-only internal notes. Members never see them; the
--    browser has no direct table access. Notes are written and read only
--    through admin_add_note / admin_notes_list, and each write is audited.
-- 3. admin_triage_summary: the "Today" queues on the overview. Each queue is
--    included only when the caller's role can open it, with a count, how
--    many are overdue, when the oldest item started waiting, and the five
--    oldest items.
-- 4. admin_user_360: one call for the whole account picture (profile, review
--    status, company, jobs, proposals, contracts, payments, GoSparks, support,
--    disputes, restrictions, notes and the administrator audit trail). Each
--    block is permission-scoped; the audit trail also needs a recent
--    authenticator code, like the audit page.
-- 5. Quick actions: admin_set_account_access (suspend / reinstate with
--    users.restrict) and admin_notify_user (users.notify). Both require a
--    recent authenticator code and a reason, and are audited.
-- 6. admin_review_queue_stats: waiting-time numbers for the approvals queue
--    (overdue means more than two working days since submission).
-- 7. admin_activity_feed: a readable administrator activity timeline with
--    names instead of ids, filterable by area, person and text.
-- 8. admin_user_directory also matches organisation and company names.
--
-- Additive and re-runnable: no existing column, table or data is changed.

-- 1. Permissions -------------------------------------------------------------------

insert into public.admin_permissions (permission_key, description, risk_level, area, label, sort_order, custom_role_grantable)
values
  ('users.notes', 'Add internal notes to accounts and support requests. Members never see these notes, and notes cannot be edited or deleted.', 'standard', 'Users', 'Add internal notes', 25, true),
  ('users.notify', 'Send a member a notice from the Control Centre. It appears in their notifications and is emailed to them.', 'sensitive', 'Users', 'Send notices to members', 26, true)
on conflict (permission_key) do update
set description = excluded.description, risk_level = excluded.risk_level, area = excluded.area,
  label = excluded.label, sort_order = excluded.sort_order;

insert into public.admin_role_permissions (role_key, permission_key)
select role.role_key, permission.permission_key
from public.admin_roles role
cross join (values ('users.notes'), ('users.notify')) as permission(permission_key)
where role.role_key in ('super_admin', 'operations_admin', 'support_admin', 'trust_safety_admin')
on conflict do nothing;

-- Both permissions change something, so those roles also need audit.write
-- (they already hold it; this keeps the rule explicit).
insert into public.admin_role_permissions (role_key, permission_key)
select role_key, 'audit.write' from public.admin_roles
where role_key in ('operations_admin', 'support_admin', 'trust_safety_admin')
on conflict do nothing;

-- 2. Internal notes ------------------------------------------------------------------

create table if not exists public.admin_notes (
  id uuid primary key default gen_random_uuid(),
  subject_type text not null check (subject_type in ('user', 'support_request')),
  subject_id uuid not null,
  user_id uuid references auth.users(id) on delete cascade,
  body text not null check (length(btrim(body)) between 2 and 4000),
  author_user_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create index if not exists admin_notes_user_idx on public.admin_notes (user_id, created_at desc);
create index if not exists admin_notes_subject_idx on public.admin_notes (subject_type, subject_id, created_at desc);

alter table public.admin_notes enable row level security;
alter table public.admin_notes force row level security;
revoke all on public.admin_notes from public, anon, authenticated;
grant all on public.admin_notes to service_role;

drop trigger if exists prevent_admin_notes_mutation on public.admin_notes;
create trigger prevent_admin_notes_mutation
before update or delete on public.admin_notes
for each row execute function public.prevent_append_only_mutation();

comment on table public.admin_notes is
  'Append-only internal administrator notes about an account or support request. Read and written only through admin RPCs.';

-- Audit trail lookups by account and newest-first activity.
create index if not exists admin_actions_target_user_idx on public.admin_actions (target_user_id, created_at desc) where target_user_id is not null;
create index if not exists admin_actions_created_idx on public.admin_actions (created_at desc);

-- Working days (Monday to Friday, UTC) after p_from up to and including p_to.
-- A profile submitted on Monday has waited 2 working days on Wednesday.
create or replace function public.admin_working_days_between(p_from timestamptz, p_to timestamptz default now())
returns integer
language sql
stable
set search_path = ''
as $$
  select case when p_from is null or p_to is null or p_to <= p_from then 0 else (
    select count(*)::integer
    from generate_series((p_from at time zone 'UTC')::date + 1, (p_to at time zone 'UTC')::date, interval '1 day') as day
    where extract(isodow from day) < 6
  ) end
$$;

revoke all on function public.admin_working_days_between(timestamptz, timestamptz) from public, anon, authenticated;

create or replace function public.admin_display_name(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(nullif(trim(profile.first_name || ' ' || profile.last_name), ''),
    nullif(profile.display_name, ''), nullif(profile.full_name, ''), profile.email)
  from public.profiles profile where profile.id = p_user_id
$$;

revoke all on function public.admin_display_name(uuid) from public, anon, authenticated;

create or replace function public.admin_notes_list(p_subject_type text, p_subject_id uuid, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_subject_type = 'user' then
    perform public.require_admin_permission('users.read', false);
  elsif p_subject_type = 'support_request' then
    perform public.require_admin_permission('support.read', false);
  else
    raise exception 'Choose a valid note subject' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', note.id, 'body', note.body, 'created_at', note.created_at,
      'author_user_id', note.author_user_id, 'author_name', public.admin_display_name(note.author_user_id),
      'subject_type', note.subject_type, 'subject_id', note.subject_id
    ) order by note.created_at desc)
    from (
      select * from public.admin_notes
      where subject_type = p_subject_type and subject_id = p_subject_id
      order by created_at desc
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) note
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_notes_list(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.admin_notes_list(text, uuid, integer) to authenticated;

create or replace function public.admin_add_note(p_subject_type text, p_subject_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_body text := btrim(regexp_replace(replace(coalesce(p_body, ''), E'\r', ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'));
  related_user uuid;
  note_id uuid;
begin
  perform public.require_admin_permission('users.notes', true);
  if p_subject_type = 'user' then
    select id into related_user from public.profiles where id = p_subject_id;
    if not found then raise exception 'User not found' using errcode = 'P0002'; end if;
  elsif p_subject_type = 'support_request' then
    perform public.require_admin_permission('support.read', false);
    select user_id into related_user from public.support_requests where id = p_subject_id;
    if not found then raise exception 'Support request not found' using errcode = 'P0002'; end if;
  else
    raise exception 'Choose a valid note subject' using errcode = '22023';
  end if;
  if length(clean_body) < 2 then
    raise exception 'Write a note before saving.' using errcode = '22023';
  end if;
  if length(clean_body) > 4000 then
    raise exception 'Keep the note under 4,000 characters.' using errcode = '22023';
  end if;

  insert into public.admin_notes (subject_type, subject_id, user_id, body, author_user_id)
  values (p_subject_type, p_subject_id, related_user, clean_body, auth.uid())
  returning id into note_id;

  perform public.append_admin_action(
    'note.added', 'admin_notes', note_id, related_user,
    'Internal note added to ' || replace(p_subject_type, '_', ' '),
    null, jsonb_build_object('subject_type', p_subject_type, 'subject_id', p_subject_id, 'length', length(clean_body)),
    jsonb_build_object('subject_type', p_subject_type)
  );
  return jsonb_build_object('id', note_id, 'subject_type', p_subject_type, 'subject_id', p_subject_id);
end;
$$;

revoke all on function public.admin_add_note(text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_add_note(text, uuid, text) to authenticated;

-- What the member actually wrote, for the support queue (the list only has
-- the subject). Attachment paths stay private; only whether one exists.
create or replace function public.admin_support_request_context(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  request public.support_requests%rowtype;
begin
  perform public.require_admin_permission('support.read', false);
  select * into request from public.support_requests where id = p_request_id;
  if not found then raise exception 'Support request not found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'id', request.id, 'reference_code', request.reference_code, 'subject', request.subject,
    'description', request.description, 'category', request.category,
    'related_type', request.related_type, 'related_reference', request.related_reference,
    'has_attachment', request.attachment_path is not null,
    'status', request.status, 'priority', request.priority, 'created_at', request.created_at,
    'service_deadline_at', request.service_deadline_at,
    'requester', jsonb_build_object('id', request.user_id, 'name', public.admin_display_name(request.user_id),
      'email', (select email from public.profiles where id = request.user_id),
      'role', (select role from public.profiles where id = request.user_id)),
    'assigned_to', public.admin_display_name(request.assigned_admin_user_id),
    'notes', public.admin_notes_list('support_request', request.id, 50)
  );
end;
$$;

revoke all on function public.admin_support_request_context(uuid) from public, anon, authenticated;
grant execute on function public.admin_support_request_context(uuid) to authenticated;

-- 3. Today: triage queues ------------------------------------------------------------

create or replace function public.admin_triage_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  queues jsonb := '[]'::jsonb;
  queue jsonb;
begin
  perform public.require_admin_permission('overview.read', false);

  -- Profiles waiting for approval; overdue after two working days.
  if public.admin_has_permission('users.review') then
    with waiting as (
      select profile.id, profile.role, profile.email,
        public.admin_display_name(profile.id) as name,
        coalesce(profile.profile_review_submitted_at, profile.created_at) as since
      from public.profiles profile
      where profile.role in ('client', 'freelancer') and profile.profile_review_status = 'pending'
    )
    select jsonb_build_object(
      'key', 'approvals', 'count', count(*),
      'overdue', count(*) filter (where public.admin_working_days_between(since, now()) > 2),
      'oldest_at', min(since),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id, 'title', item.name,
          'subtitle', initcap(item.role) || ' · ' || item.email, 'since', item.since,
          'overdue', public.admin_working_days_between(item.since, now()) > 2) order by item.since)
        from (select * from waiting order by since limit 5) item), '[]'::jsonb)
    ) into queue from waiting;
    queues := queues || jsonb_build_array(queue);
  end if;

  -- Support requests still open; overdue once the response deadline passed.
  if public.admin_has_permission('support.read') then
    with open_requests as (
      select request.* from public.support_requests request
      where request.status not in ('resolved', 'closed')
    )
    select jsonb_build_object(
      'key', 'support', 'count', count(*),
      'overdue', count(*) filter (where service_deadline_at is not null and service_deadline_at < now()),
      'unanswered', count(*) filter (where status = 'submitted'),
      'unassigned', count(*) filter (where assigned_admin_user_id is null),
      'oldest_at', min(created_at),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id, 'title', item.subject,
          'subtitle', item.reference_code || ' · ' || initcap(item.priority) || ' priority · ' || replace(item.status, '_', ' '),
          'since', item.created_at, 'deadline', item.service_deadline_at,
          'overdue', item.service_deadline_at is not null and item.service_deadline_at < now()) order by item.service_deadline_at nulls last, item.created_at)
        from (select * from open_requests order by service_deadline_at nulls last, created_at limit 5) item), '[]'::jsonb)
    ) into queue from open_requests;
    queues := queues || jsonb_build_array(queue);
  end if;

  if public.admin_has_permission('trust.read') then
    -- Disputes not yet resolved, closed or cancelled.
    with open_disputes as (
      select dispute.*, contract.title as contract_title from public.disputes dispute
      left join public.contracts contract on contract.id = dispute.contract_id
      where dispute.status in ('opened', 'awaiting_client', 'awaiting_freelancer', 'under_review')
    )
    select jsonb_build_object(
      'key', 'disputes', 'count', count(*),
      'overdue', count(*) filter (where created_at < now() - interval '5 days'),
      'unassigned', count(*) filter (where assigned_admin_user_id is null),
      'oldest_at', min(created_at),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id,
          'title', coalesce(item.contract_title, 'Contract dispute'),
          'subtitle', initcap(replace(item.category, '_', ' ')) || ' · ' || replace(item.status, '_', ' ')
            || case when item.assigned_admin_user_id is null then ' · unassigned' else '' end,
          'since', item.created_at, 'overdue', item.created_at < now() - interval '5 days') order by item.created_at)
        from (select * from open_disputes order by created_at limit 5) item), '[]'::jsonb)
    ) into queue from open_disputes;
    queues := queues || jsonb_build_array(queue);

    -- Safety reports about accounts.
    with open_reports as (
      select report.* from public.user_reports report
      where report.status in ('submitted', 'triaged', 'investigating')
    )
    select jsonb_build_object(
      'key', 'reports', 'count', count(*),
      'overdue', count(*) filter (where status = 'submitted' and created_at < now() - interval '1 day'),
      'oldest_at', min(created_at),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id,
          'title', 'Report about ' || coalesce(public.admin_display_name(item.reported_user_id), 'an account'),
          'subtitle', initcap(replace(item.category, '_', ' ')) || ' · ' || item.status,
          'since', item.created_at, 'overdue', item.status = 'submitted' and item.created_at < now() - interval '1 day') order by item.created_at)
        from (select * from open_reports order by created_at limit 5) item), '[]'::jsonb)
    ) into queue from open_reports;
    queues := queues || jsonb_build_array(queue);
  end if;

  -- Reported messages.
  if public.admin_has_permission('communications.report_manage') then
    with open_reports as (
      select report.* from public.message_reports report where report.status in ('open', 'reviewing')
    )
    select jsonb_build_object(
      'key', 'messages', 'count', count(*),
      'overdue', count(*) filter (where status = 'open' and created_at < now() - interval '1 day'),
      'oldest_at', min(created_at),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id,
          'title', 'Message reported by ' || coalesce(public.admin_display_name(item.reporter_user_id), 'a member'),
          'subtitle', initcap(replace(item.reason, '_', ' ')) || ' · ' || item.status,
          'since', item.created_at, 'overdue', item.status = 'open' and item.created_at < now() - interval '1 day') order by item.created_at)
        from (select * from open_reports order by created_at limit 5) item), '[]'::jsonb)
    ) into queue from open_reports;
    queues := queues || jsonb_build_array(queue);
  end if;

  -- Visitors who asked for talent and have not been contacted yet.
  if public.admin_has_permission('founding.read') then
    with new_requests as (
      select request.* from public.talent_requests request where request.status = 'new'
    )
    select jsonb_build_object(
      'key', 'talent-requests', 'count', count(*),
      'overdue', count(*) filter (where public.admin_working_days_between(created_at, now()) > 1),
      'oldest_at', min(created_at),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id, 'ref', item.reference_code, 'title', item.full_name,
          'subtitle', item.reference_code || coalesce(' · ' || item.category, '') || ' · ' || replace(item.timeframe, '_', ' '),
          'since', item.created_at, 'overdue', public.admin_working_days_between(item.created_at, now()) > 1) order by item.created_at)
        from (select * from new_requests order by created_at limit 5) item), '[]'::jsonb)
    ) into queue from new_requests;
    queues := queues || jsonb_build_array(queue);
  end if;

  -- Contracts that are not moving: unfunded for 3+ days, work submitted and
  -- not reviewed for 5+ days, or held by a dispute.
  if public.admin_has_permission('marketplace.read') then
    with stuck as (
      select contract.id, contract.title, contract.status, 'Not funded after 3 days' as reason, contract.created_at as since
      from public.contracts contract
      where contract.status = 'pending_funding' and contract.created_at < now() - interval '3 days'
      union all
      select contract.id, contract.title, contract.status, 'Submitted work waiting 5+ days for the client', min(milestone.submitted_at)
      from public.contracts contract
      join public.milestones milestone on milestone.contract_id = contract.id
      where contract.status = 'active' and milestone.status = 'submitted' and milestone.submitted_at < now() - interval '5 days'
      group by contract.id, contract.title, contract.status
      union all
      select contract.id, contract.title, contract.status, 'On dispute hold', contract.updated_at
      from public.contracts contract where contract.status = 'disputed'
    )
    select jsonb_build_object(
      'key', 'contracts', 'count', count(distinct id), 'overdue', count(distinct id),
      'oldest_at', min(since),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id, 'title', item.title,
          'subtitle', item.reason, 'since', item.since, 'overdue', true) order by item.since)
        from (select * from stuck order by since limit 5) item), '[]'::jsonb)
    ) into queue from stuck;
    queues := queues || jsonb_build_array(queue);
  end if;

  -- Payments that failed in the last 30 days or have been pending over a day,
  -- plus provider events that failed to process.
  if public.admin_has_permission('finance.read') then
    with problems as (
      select transaction.id, transaction.transaction_type, transaction.amount_minor, transaction.currency,
        transaction.status, coalesce(transaction.updated_at, transaction.created_at) as since
      from public.payment_transactions transaction
      where (transaction.status = 'failed' and transaction.created_at > now() - interval '30 days')
        or (transaction.status in ('pending', 'processing') and transaction.created_at < now() - interval '1 day')
    )
    select jsonb_build_object(
      'key', 'payments', 'count', count(*),
      'overdue', count(*) filter (where status = 'failed'),
      'failed_webhooks', (select count(*) from public.webhook_events where processing_status = 'failed'),
      'oldest_at', min(since),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id,
          'title', initcap(replace(item.transaction_type, '_', ' ')) || ' ' || item.status,
          'subtitle', item.currency || ' ' || to_char(item.amount_minor / 100.0, 'FM999,999,990.00'),
          'since', item.since, 'overdue', item.status = 'failed') order by item.since)
        from (select * from problems order by since limit 5) item), '[]'::jsonb)
    ) into queue from problems;
    queues := queues || jsonb_build_array(queue);
  end if;

  -- High-value credits waiting for a second administrator.
  if public.admin_has_permission('credits.approve') then
    with pending as (
      select request.id, request.amount, request.created_at, account.credit_type, account.currency, account.user_id,
        request.requested_by_user_id
      from public.credit_adjustment_requests request
      join public.credit_accounts account on account.id = request.credit_account_id
      where request.status = 'pending'
    )
    select jsonb_build_object(
      'key', 'credits', 'count', count(*),
      'overdue', count(*) filter (where created_at < now() - interval '1 day'),
      'oldest_at', min(created_at),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id,
          'title', initcap(replace(item.credit_type, '_', ' ')) || ' credit for ' || coalesce(public.admin_display_name(item.user_id), 'an account'),
          'subtitle', case when item.credit_type = 'application' then item.amount || ' GoSparks' else coalesce(item.currency, '') || ' ' || to_char(item.amount / 100.0, 'FM999,999,990.00') end,
          'since', item.created_at, 'overdue', item.created_at < now() - interval '1 day',
          'mine', item.requested_by_user_id = auth.uid()) order by item.created_at)
        from (select * from pending order by created_at limit 5) item), '[]'::jsonb)
    ) into queue from pending;
    queues := queues || jsonb_build_array(queue);
  end if;

  return jsonb_build_object(
    'generated_at', now(),
    'new_today', (select count(*) from public.profiles where not is_demo and created_at >= current_date),
    'new_week', (select count(*) from public.profiles where not is_demo and created_at >= now() - interval '7 days'),
    'queues', queues
  );
end;
$$;

revoke all on function public.admin_triage_summary() from public, anon, authenticated;
grant execute on function public.admin_triage_summary() to authenticated;

-- 4. User 360 ---------------------------------------------------------------------------

create or replace function public.admin_user_360(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  profile_record public.profiles%rowtype;
  can_finance boolean;
  can_support boolean;
  can_trust boolean;
  can_audit boolean;
  audit_open boolean;
begin
  perform public.require_admin_permission('users.read', false);
  select * into profile_record from public.profiles where id = p_user_id;
  if not found then return null; end if;
  can_finance := public.admin_has_permission('finance.read');
  can_support := public.admin_has_permission('support.read');
  can_trust := public.admin_has_permission('trust.read');
  can_audit := public.admin_has_permission('audit.read');
  audit_open := can_audit and public.has_recent_admin_verification();

  return jsonb_build_object(
    'profile', jsonb_build_object(
      'id', profile_record.id, 'email', profile_record.email,
      'name', public.admin_display_name(profile_record.id),
      'display_name', profile_record.display_name, 'role', profile_record.role,
      'account_status', profile_record.account_status, 'email_verified_at', profile_record.email_verified_at,
      'country_code', profile_record.country_code, 'city', profile_record.city, 'timezone', profile_record.timezone,
      'created_at', profile_record.created_at, 'last_seen_at', profile_record.last_seen_at,
      'onboarding_completed', profile_record.onboarding_completed, 'is_demo', profile_record.is_demo,
      'suspended_at', profile_record.suspended_at, 'suspension_reason', profile_record.suspension_reason,
      'review_status', profile_record.profile_review_status,
      'review_submitted_at', profile_record.profile_review_submitted_at,
      'reviewed_at', profile_record.profile_reviewed_at,
      'organization', nullif(profile_record.organization, '')
    ),
    'admin_role', (select role_key from public.admin_memberships where user_id = p_user_id and status = 'active'),
    'headline', case profile_record.role
      when 'freelancer' then (select nullif(professional_title, '') from public.freelancer_profiles where user_id = p_user_id)
      else null end,
    'company', (
      select jsonb_build_object('id', company.id, 'name', company.name, 'verification_status', company.verification_status,
        'company_size', company.company_size, 'industry', company.industry, 'independent', client.independent_client)
      from public.client_profiles client
      left join public.companies company on company.id = client.company_id
      where client.user_id = p_user_id
    ),
    'counts', jsonb_build_object(
      'jobs', (select count(*) from public.jobs where client_user_id = p_user_id),
      'proposals', (select count(*) from public.proposals where freelancer_user_id = p_user_id),
      'contracts', (select count(*) from public.contracts where client_user_id = p_user_id or freelancer_user_id = p_user_id),
      'active_contracts', (select count(*) from public.contracts where (client_user_id = p_user_id or freelancer_user_id = p_user_id) and status = 'active'),
      'open_support', (select count(*) from public.support_requests where user_id = p_user_id and status not in ('resolved', 'closed')),
      'open_reports', (select count(*) from public.user_reports where reported_user_id = p_user_id and status not in ('resolved', 'dismissed')),
      'open_disputes', (select count(*) from public.disputes dispute join public.contracts contract on contract.id = dispute.contract_id
        where (contract.client_user_id = p_user_id or contract.freelancer_user_id = p_user_id)
          and dispute.status in ('opened', 'awaiting_client', 'awaiting_freelancer', 'under_review'))
    ),
    'jobs', coalesce((select jsonb_agg(to_jsonb(item) order by item.created_at desc) from (
      select id, title, status, moderation_status, created_at from public.jobs
      where client_user_id = p_user_id order by created_at desc limit 5) item), '[]'::jsonb),
    'proposals', coalesce((select jsonb_agg(to_jsonb(item) order by item.submitted_at desc nulls last) from (
      select proposal.id, proposal.job_id, job.title as job_title, proposal.status, proposal.submitted_at
      from public.proposals proposal join public.jobs job on job.id = proposal.job_id
      where proposal.freelancer_user_id = p_user_id order by proposal.submitted_at desc nulls last limit 5) item), '[]'::jsonb),
    'contracts', coalesce((select jsonb_agg(to_jsonb(item) order by item.created_at desc) from (
      select contract.id, contract.title, contract.status, contract.contract_type, contract.created_at,
        case when contract.client_user_id = p_user_id then 'client' else 'freelancer' end as side,
        case when contract.client_user_id = p_user_id then contract.freelancer_user_id else contract.client_user_id end as counterpart_id,
        public.admin_display_name(case when contract.client_user_id = p_user_id then contract.freelancer_user_id else contract.client_user_id end) as counterpart_name
      from public.contracts contract
      where contract.client_user_id = p_user_id or contract.freelancer_user_id = p_user_id
      order by contract.created_at desc limit 5) item), '[]'::jsonb),
    'payments', case when can_finance then coalesce((select jsonb_agg(to_jsonb(item) order by item.created_at desc) from (
      select transaction.id, transaction.contract_id, transaction.transaction_type, transaction.amount_minor,
        transaction.currency, transaction.status, transaction.created_at,
        case when transaction.payer_user_id = p_user_id then 'paid' else 'received' end as direction
      from public.payment_transactions transaction
      where transaction.payer_user_id = p_user_id or transaction.payee_user_id = p_user_id
      order by transaction.created_at desc limit 5) item), '[]'::jsonb) else null end,
    'gosparks', (select jsonb_build_object('balance', balance, 'lifetime_awarded', lifetime_awarded,
        'lifetime_purchased', lifetime_purchased, 'lifetime_spent', lifetime_spent)
      from public.gospark_accounts where user_id = p_user_id),
    'credit_balances', coalesce((select jsonb_agg(jsonb_build_object(
      'type', account.credit_type, 'currency', account.currency,
      'balance', public.credit_account_balance(account.id)))
      from public.credit_accounts account where account.user_id = p_user_id), '[]'::jsonb),
    'support', case when can_support then coalesce((select jsonb_agg(to_jsonb(item) order by item.created_at desc) from (
      select id, reference_code, subject, status, priority, service_deadline_at, created_at
      from public.support_requests where user_id = p_user_id order by created_at desc limit 5) item), '[]'::jsonb) else null end,
    'disputes', case when can_trust then coalesce((select jsonb_agg(to_jsonb(item) order by item.created_at desc) from (
      select dispute.id, dispute.contract_id, contract.title as contract_title, dispute.status, dispute.category, dispute.created_at
      from public.disputes dispute join public.contracts contract on contract.id = dispute.contract_id
      where contract.client_user_id = p_user_id or contract.freelancer_user_id = p_user_id
      order by dispute.created_at desc limit 5) item), '[]'::jsonb) else null end,
    'reports', case when can_trust then coalesce((select jsonb_agg(to_jsonb(item) order by item.created_at desc) from (
      select id, category, status, created_at from public.user_reports
      where reported_user_id = p_user_id order by created_at desc limit 5) item), '[]'::jsonb) else null end,
    'restrictions', coalesce((select jsonb_agg(jsonb_build_object(
      'id', id, 'scope', scope, 'status', status, 'reason_code', reason_code,
      'starts_at', starts_at, 'expires_at', expires_at, 'created_at', created_at, 'released_at', released_at
    ) order by created_at desc) from public.account_restrictions where user_id = p_user_id), '[]'::jsonb),
    'review_events', coalesce((select jsonb_agg(to_jsonb(item) order by item.created_at desc) from (
      select event.event_type, event.from_status, event.to_status, event.created_at,
        coalesce(public.admin_display_name(event.actor_user_id), 'System') as actor
      from public.profile_review_events event where event.user_id = p_user_id
      order by event.created_at desc limit 5) item), '[]'::jsonb),
    'notes', public.admin_notes_list('user', p_user_id, 50),
    'audit_locked', can_audit and not audit_open,
    'audit', case when audit_open then coalesce((select jsonb_agg(to_jsonb(item) order by item.created_at desc) from (
      select action.id, action.action_type, action.reason, action.created_at, action.target_table,
        public.admin_display_name(action.admin_user_id) as actor_name
      from public.admin_actions action
      where action.target_user_id = p_user_id
      order by action.created_at desc limit 15) item), '[]'::jsonb) else null end,
    'capabilities', jsonb_build_object(
      'review', public.admin_has_permission('users.review'),
      'restrict', public.admin_has_permission('users.restrict'),
      'view_as', public.admin_has_permission('users.view_as'),
      'notes', public.admin_has_permission('users.notes'),
      'notify', public.admin_has_permission('users.notify'),
      'credits', public.admin_has_permission('credits.issue'),
      'finance', can_finance, 'support', can_support, 'trust', can_trust, 'audit', can_audit
    )
  );
end;
$$;

revoke all on function public.admin_user_360(uuid) from public, anon, authenticated;
grant execute on function public.admin_user_360(uuid) to authenticated;

-- 5. Quick actions -------------------------------------------------------------------------

-- Until now only a Super Administrator (is_admin) could change account_status.
-- Delegated administrators with users.restrict may now suspend and reinstate
-- through admin_set_account_access, which sets the same transaction-local
-- workora.allow_admin_moderation flag that guard_profile_moderation_fields
-- already trusts. Every other rule in this guard is unchanged.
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
    or (
      new.account_status is distinct from old.account_status
      and coalesce(current_setting('workora.allow_admin_moderation', true), '') <> 'on'
    )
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

create or replace function public.admin_set_account_access(p_user_id uuid, p_status text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row public.profiles%rowtype;
  clean_reason text := btrim(coalesce(p_reason, ''));
begin
  perform public.require_admin_permission('users.restrict', true);
  if p_status not in ('active', 'suspended') then
    raise exception 'Choose suspend or reinstate.' using errcode = '22023';
  end if;
  if length(clean_reason) < 10 then
    raise exception 'Enter a reason of at least 10 characters.' using errcode = '22023';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You cannot change your own account access.' using errcode = '23514';
  end if;
  select * into before_row from public.profiles where id = p_user_id for update;
  if not found then raise exception 'User not found' using errcode = 'P0002'; end if;
  if before_row.role = 'admin' or exists (select 1 from public.admin_memberships where user_id = p_user_id and status = 'active') then
    raise exception 'Administrator access is managed from the Admin team page.' using errcode = '23514';
  end if;
  if p_status = 'suspended' and before_row.account_status = 'suspended' then
    raise exception 'This account is already suspended.' using errcode = '23514';
  end if;
  if p_status = 'active' and before_row.account_status <> 'suspended' then
    raise exception 'Only a suspended account can be reinstated.' using errcode = '23514';
  end if;

  perform set_config('workora.allow_admin_moderation', 'on', true);
  update public.profiles set account_status = p_status,
    suspended_at = case when p_status = 'suspended' then now() else null end,
    suspended_by_user_id = case when p_status = 'suspended' then auth.uid() else null end,
    suspension_reason = case when p_status = 'suspended' then left(clean_reason, 1000) else null end,
    updated_at = now()
  where id = p_user_id;
  perform set_config('workora.allow_admin_moderation', 'off', true);

  perform public.append_admin_action(
    'user.' || p_status, 'profiles', p_user_id, p_user_id, clean_reason,
    jsonb_build_object('account_status', before_row.account_status),
    jsonb_build_object('account_status', p_status),
    jsonb_build_object('source', 'user_360')
  );
  return jsonb_build_object('user_id', p_user_id, 'account_status', p_status);
end;
$$;

revoke all on function public.admin_set_account_access(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_set_account_access(uuid, text, text) to authenticated;

create or replace function public.admin_notify_user(p_user_id uuid, p_title text, p_body text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_title text := btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'));
  clean_body text := btrim(regexp_replace(replace(coalesce(p_body, ''), E'\r', ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'));
  target public.profiles%rowtype;
  notification_id uuid;
begin
  perform public.require_admin_permission('users.notify', true);
  if length(clean_title) < 3 or length(clean_title) > 120 then
    raise exception 'Write a title between 3 and 120 characters.' using errcode = '22023';
  end if;
  if length(clean_body) < 10 or length(clean_body) > 2000 then
    raise exception 'Write a message between 10 and 2,000 characters.' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Enter a reason of at least 10 characters.' using errcode = '22023';
  end if;
  select * into target from public.profiles where id = p_user_id;
  if not found then raise exception 'User not found' using errcode = 'P0002'; end if;
  if target.role not in ('client', 'freelancer') then
    raise exception 'Notices can only be sent to client and freelancer accounts.' using errcode = '23514';
  end if;

  insert into public.notifications (user_id, notification_type, title, body, action_url, data, dedupe_key)
  values (p_user_id, 'admin_notice', clean_title, clean_body, '#notifications',
    jsonb_build_object('source', 'goworkora_team'), 'admin-notice:' || gen_random_uuid()::text)
  returning id into notification_id;

  perform public.append_admin_action(
    'user.notice_sent', 'notifications', notification_id, p_user_id, p_reason,
    null, jsonb_build_object('title', clean_title, 'body_length', length(clean_body)),
    jsonb_build_object('source', 'user_360')
  );
  return jsonb_build_object('notification_id', notification_id);
end;
$$;

revoke all on function public.admin_notify_user(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_notify_user(uuid, text, text, text) to authenticated;

-- 6. Approvals waiting time ------------------------------------------------------------------

create or replace function public.admin_review_queue_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('users.review', false);
  return (
    select jsonb_build_object(
      'pending', count(*),
      'overdue', count(*) filter (where public.admin_working_days_between(since, now()) > 2),
      'due_today', count(*) filter (where public.admin_working_days_between(since, now()) = 2),
      'oldest_at', min(since),
      'clients', count(*) filter (where role = 'client'),
      'freelancers', count(*) filter (where role = 'freelancer'),
      'sla_working_days', 2
    )
    from (
      select profile.role, coalesce(profile.profile_review_submitted_at, profile.created_at) as since
      from public.profiles profile
      where profile.role in ('client', 'freelancer') and profile.profile_review_status = 'pending'
    ) waiting
  );
end;
$$;

revoke all on function public.admin_review_queue_stats() from public, anon, authenticated;
grant execute on function public.admin_review_queue_stats() to authenticated;

-- 7. Readable activity timeline -------------------------------------------------------------

create or replace function public.admin_activity_feed(
  p_query text default null,
  p_area text default null,
  p_user_id uuid default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  safe_query text := nullif(left(btrim(coalesce(p_query, '')), 120), '');
  safe_area text := nullif(lower(btrim(coalesce(p_area, ''))), '');
  safe_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  safe_offset integer := greatest(coalesce(p_offset, 0), 0);
  result jsonb;
begin
  perform public.require_admin_permission('audit.read', true);
  with filtered as (
    select action.*,
      public.admin_display_name(action.admin_user_id) as actor_name,
      public.admin_display_name(action.target_user_id) as target_name,
      (select email from public.profiles where id = action.target_user_id) as target_email
    from public.admin_actions action
    where (p_user_id is null or action.target_user_id = p_user_id or action.admin_user_id = p_user_id)
      and (safe_area is null or split_part(action.action_type, '.', 1) = safe_area)
  ), searched as (
    select * from filtered
    where safe_query is null
      or action_type ilike '%' || safe_query || '%'
      or reason ilike '%' || safe_query || '%'
      or coalesce(actor_name, '') ilike '%' || safe_query || '%'
      or coalesce(target_name, '') ilike '%' || safe_query || '%'
      or coalesce(target_email, '') ilike '%' || safe_query || '%'
      or coalesce(target_record_id::text, '') = safe_query
      or correlation_id::text = safe_query
  )
  select jsonb_build_object(
    'total', (select count(*) from searched),
    'areas', coalesce((select jsonb_agg(jsonb_build_object('area', area, 'count', total) order by area)
      from (select split_part(action_type, '.', 1) as area, count(*) as total
        from public.admin_actions group by 1) areas), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', page.id, 'created_at', page.created_at, 'action_type', page.action_type,
        'target_table', page.target_table, 'target_record_id', page.target_record_id,
        'target_user_id', page.target_user_id, 'target_name', page.target_name, 'target_email', page.target_email,
        'actor_user_id', page.admin_user_id, 'actor_name', page.actor_name,
        'reason', page.reason, 'correlation_id', page.correlation_id,
        'before_values', page.before_values, 'after_values', page.after_values, 'metadata', page.metadata
      ) order by page.created_at desc)
      from (select * from searched order by created_at desc limit safe_limit offset safe_offset) page), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function public.admin_activity_feed(text, text, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_activity_feed(text, text, uuid, integer, integer) to authenticated;

-- 8. User directory: also match organisation and company names --------------------------------

create or replace function public.admin_user_directory(p_query text default ''::text, p_role text default null::text, p_status text default null::text, p_limit integer default 50, p_offset integer default 0)
returns table(user_id uuid, display_name text, email text, marketplace_role text, administrator_role text, account_status text, verified boolean, onboarding_completed boolean, country_code text, created_at timestamp with time zone, last_seen_at timestamp with time zone, active_contracts bigint, risk_flags bigint, total_count bigint, profile_review_status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  search_value text := btrim(coalesce(p_query, ''));
begin
  perform public.require_admin_permission('users.read', false);
  return query
  select profile.id, coalesce(nullif(profile.display_name,''), profile.full_name),
    profile.email, profile.role, membership.role_key, profile.account_status,
    profile.email_verified_at is not null, profile.onboarding_completed,
    profile.country_code, profile.created_at, profile.last_seen_at,
    (select count(*) from public.contracts contract where
      (contract.client_user_id = profile.id or contract.freelancer_user_id = profile.id)
      and contract.status = 'active'),
    (select count(*) from public.account_restrictions restriction where
      restriction.user_id = profile.id and restriction.status = 'active'
      and (restriction.expires_at is null or restriction.expires_at > now())),
    count(*) over (),
    profile.profile_review_status
  from public.profiles profile
  left join public.admin_memberships membership on membership.user_id = profile.id
    and membership.status = 'active'
  where (search_value = '' or profile.id::text = search_value
      or profile.display_name ilike '%' || search_value || '%'
      or profile.full_name ilike '%' || search_value || '%'
      or (profile.first_name || ' ' || profile.last_name) ilike '%' || search_value || '%'
      or profile.email ilike '%' || search_value || '%'
      or profile.organization ilike '%' || search_value || '%'
      or exists (
        select 1 from public.client_profiles client
        join public.companies company on company.id = client.company_id
        where client.user_id = profile.id and company.name ilike '%' || search_value || '%'
      )
      or exists (
        select 1 from public.company_members member
        join public.companies company on company.id = member.company_id
        where member.user_id = profile.id and company.name ilike '%' || search_value || '%'
      ))
    and (p_role is null or profile.role = p_role)
    and (p_status is null or profile.account_status = p_status or profile.profile_review_status = p_status)
  order by profile.created_at desc
  limit least(greatest(p_limit, 1), 100)
  offset greatest(p_offset, 0);
end;
$$;

revoke all on function public.admin_user_directory(text, text, text, integer, integer) from public, anon;
grant execute on function public.admin_user_directory(text, text, text, integer, integer) to authenticated;

select public.attach_admin_view_session_guards();
