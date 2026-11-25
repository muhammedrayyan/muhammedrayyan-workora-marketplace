-- Control Centre round 3 follow-ups (QA round 2).
--
-- 1. Payment problems on the Today board also count funding and release rows
--    stuck in pending/processing for more than an hour (was a day). Read-only.
-- 2. Suspending or reinstating an account now tells the member in the app and
--    by email, in neutral words. The internal reason is never sent; an
--    optional "message to the member" is added only when filled in. The
--    original three-argument admin_set_account_access stays and sends the
--    neutral notice.
--
-- Additive and re-runnable.

-- 1. Payment problems -------------------------------------------------------------------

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

  -- Payments that failed in the last 30 days, or funding/release rows stuck
  -- in pending or processing for more than an hour (read-only), plus provider
  -- events that failed to process.
  if public.admin_has_permission('finance.read') then
    with problems as (
      select transaction.id, transaction.transaction_type, transaction.amount_minor, transaction.currency,
        transaction.status, coalesce(transaction.updated_at, transaction.created_at) as since
      from public.payment_transactions transaction
      where (transaction.status = 'failed' and transaction.created_at > now() - interval '30 days')
        or (transaction.status in ('pending', 'processing') and transaction.created_at < now() - interval '1 hour')
    )
    select jsonb_build_object(
      'key', 'payments', 'count', count(*),
      'overdue', count(*),
      'failed', count(*) filter (where status = 'failed'),
      'stuck', count(*) filter (where status in ('pending', 'processing')),
      'failed_webhooks', (select count(*) from public.webhook_events where processing_status = 'failed'),
      'oldest_at', min(since),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id,
          'title', initcap(replace(item.transaction_type, '_', ' ')) || case when item.status = 'failed' then ' failed' else ' stuck in ' || item.status end,
          'subtitle', item.currency || ' ' || to_char(item.amount_minor / 100.0, 'FM999,999,990.00'),
          'since', item.since, 'overdue', true) order by item.since)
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

-- 2. Suspend / reinstate notifies the member ------------------------------------------------

create or replace function public.admin_set_account_access(p_user_id uuid, p_status text, p_reason text, p_member_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row public.profiles%rowtype;
  clean_reason text := btrim(coalesce(p_reason, ''));
  clean_message text := nullif(btrim(regexp_replace(replace(coalesce(p_member_message, ''), E'\r', ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g')), '');
  notice_title text;
  notice_body text;
begin
  perform public.require_admin_permission('users.restrict', true);
  if p_status not in ('active', 'suspended') then
    raise exception 'Choose suspend or reinstate.' using errcode = '22023';
  end if;
  if length(clean_reason) < 10 then
    raise exception 'Enter a reason of at least 10 characters.' using errcode = '22023';
  end if;
  if clean_message is not null and length(clean_message) > 1000 then
    raise exception 'Keep the message to the member under 1,000 characters.' using errcode = '22023';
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

  -- Neutral wording; the internal reason is never included.
  notice_title := case when p_status = 'suspended' then 'Your GoWorkora account is suspended' else 'Your GoWorkora account is active again' end;
  notice_body := case when p_status = 'suspended'
      then 'Your account has been suspended, so you can''t post, apply, message or pay for now. Contact GoWorkora support if you have questions.'
      else 'Your account is active again and you can use GoWorkora as normal.' end
    || coalesce(E'\n\nMessage from the GoWorkora team: ' || clean_message, '');
  insert into public.notifications (user_id, notification_type, title, body, action_url, data, dedupe_key)
  values (p_user_id, case when p_status = 'suspended' then 'account_suspended' else 'account_reinstated' end,
    notice_title, notice_body, '#notifications', jsonb_build_object('source', 'goworkora_team'),
    'account-access:' || gen_random_uuid()::text);

  perform public.append_admin_action(
    'user.' || p_status, 'profiles', p_user_id, p_user_id, clean_reason,
    jsonb_build_object('account_status', before_row.account_status),
    jsonb_build_object('account_status', p_status),
    jsonb_build_object('source', 'user_360', 'member_notified', true, 'member_message', clean_message is not null)
  );
  return jsonb_build_object('user_id', p_user_id, 'account_status', p_status, 'member_notified', true);
end;
$$;

revoke all on function public.admin_set_account_access(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_set_account_access(uuid, text, text, text) to authenticated;

-- The original signature keeps working and sends the neutral notice.
create or replace function public.admin_set_account_access(p_user_id uuid, p_status text, p_reason text)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public.admin_set_account_access(p_user_id, p_status, p_reason, null::text)
$$;

revoke all on function public.admin_set_account_access(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_set_account_access(uuid, text, text) to authenticated;

select public.attach_admin_view_session_guards();
