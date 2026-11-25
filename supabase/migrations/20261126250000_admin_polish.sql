-- Control Centre polish (final QA pass).
--
-- N-4 Notice wording: reports name what was reported (profile, job, client,
--     message, account); "restriction lifted" no longer looks like a payment
--     notice (type account_restriction_lifted, also renamed on old rows);
--     GoSparks counts are singular or plural correctly.
-- N-8 Accounts deactivated through an account request before the
--     'deactivated' state existed are moved from 'suspended' to 'deactivated'.
--
-- Re-runnable.


create or replace function public.notify_reporter_of_report_outcome()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  reporter uuid;
  subject text;
  target_url text := '#notifications';
begin
  if new.status is not distinct from old.status
    or new.status not in ('resolved', 'dismissed') then
    return new;
  end if;

  if tg_table_name = 'message_reports' then
    reporter := new.reporter_user_id;
    subject := 'message';
    target_url := '#messages/' || new.conversation_id::text;
  else
    reporter := new.reporter_user_id;
    -- A report from a job page about its client carries both the job and
    -- the client; it is about the client.
    subject := case when new.message_id is not null then 'message'
      when new.job_id is not null and new.reported_user_id is not null then 'client'
      when new.job_id is not null then 'job'
      when (select role from public.profiles where id = new.reported_user_id) = 'freelancer' then 'profile'
      when (select role from public.profiles where id = new.reported_user_id) = 'client' then 'client'
      else 'account' end;
  end if;
  if reporter is null then
    return new;
  end if;

  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (
    reporter,
    'report_' || new.status,
    case new.status when 'resolved' then 'Your report was reviewed' else 'Your report was closed' end,
    case new.status
      when 'resolved' then 'Thanks for reporting this ' || subject || '. GoWorkora Trust & Safety reviewed it and took appropriate action.'
      else 'Thanks for reporting this ' || subject || '. GoWorkora Trust & Safety reviewed it and found no policy violation.'
    end,
    target_url,
    jsonb_build_object('report_id', new.id, 'report_type', tg_table_name, 'status', new.status, 'subject', subject)
  );
  return new;
end;
$$;

revoke all on function public.notify_reporter_of_report_outcome() from public, anon, authenticated;

-- GoSparks wording: "1 GoSpark", "10 GoSparks".
create or replace function public.gosparks_label(p_amount bigint)
returns text
language sql
immutable
set search_path = ''
as $$
  select p_amount || case when p_amount = 1 then ' GoSpark' else ' GoSparks' end
$$;

revoke all on function public.gosparks_label(bigint) from public, anon, authenticated;


-- "Lifted", not "released": the notification categories read "release" as a payment.
create or replace function public.notify_member_of_restriction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  message text := nullif(btrim(coalesce(current_setting('workora.member_message', true), '')), '');
  label text := public.restriction_scope_label(new.scope);
begin
  if tg_op = 'INSERT' and new.status = 'active' then
    perform public.notify_member_safely(new.user_id, 'account_restriction_applied',
      case when new.scope in ('full_account', 'login_lock') then 'Your GoWorkora account is restricted' else 'A restriction was placed on your account' end,
      'GoWorkora has paused ' || label || ' for now' || coalesce(' until ' || to_char(new.expires_at at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC', '') || '. Contact GoWorkora support if you have questions.'
        || coalesce(E'\n\nMessage from the GoWorkora team: ' || message, ''),
      '#support', jsonb_build_object('scope', new.scope, 'expires_at', new.expires_at));
  elsif tg_op = 'UPDATE' and old.status = 'active' and new.status <> 'active' then
    perform public.notify_member_safely(new.user_id, 'account_restriction_lifted', 'A restriction on your account was lifted',
      'You can use ' || label || ' again.' || coalesce(E'\n\nMessage from the GoWorkora team: ' || message, ''),
      '#dashboard', jsonb_build_object('scope', new.scope));
  end if;
  return null;
exception when others then
  return null;
end;
$$;

revoke all on function public.notify_member_of_restriction() from public, anon, authenticated;


update public.notifications set notification_type = 'account_restriction_lifted'
where notification_type = 'account_restriction_released';


create or replace function public.notify_member_of_credit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.credit_accounts%rowtype;
  amount_text text;
begin
  select * into account from public.credit_accounts where id = new.credit_account_id;
  amount_text := case when account.credit_type = 'application' then public.gosparks_label(new.amount)
    else coalesce(account.currency, '') || ' ' || to_char(new.amount / 100.0, 'FM999,999,990.00') end;
  perform public.notify_member_safely(account.user_id,
    case when new.reversal_of_entry_id is not null or new.direction <> 'credit' then 'credit_adjusted' else 'credit_added' end,
    case when new.reversal_of_entry_id is not null or new.direction <> 'credit'
      then amount_text || case when account.credit_type = 'application' and new.amount <> 1 then ' were' else ' was' end || ' taken back from your account'
      else amount_text || ' added to your account' end,
    case when new.reversal_of_entry_id is not null or new.direction <> 'credit'
      then 'An earlier credit was corrected. Contact GoWorkora support if you have questions.'
      else 'The GoWorkora team added ' || amount_text || ' to your account.' end,
    case when account.credit_type = 'application' then '#gosparks' else '#payments' end,
    jsonb_build_object('credit_type', account.credit_type, 'amount', new.amount));
  return null;
exception when others then
  return null;
end;
$$;

revoke all on function public.notify_member_of_credit() from public, anon, authenticated;


-- Today: GoSparks wording on pending credits.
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
      'resubmissions', (select count(*) from waiting where exists (select 1 from public.profile_review_snapshots snapshot where snapshot.user_id = waiting.id)),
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

  -- Contact-form enquiries not yet answered.
  if public.admin_has_permission('support.read') then
    with open_enquiries as (
      select submission.* from public.contact_submissions submission where submission.status in ('received', 'triaged')
    )
    select jsonb_build_object(
      'key', 'enquiries', 'count', count(*),
      'overdue', count(*) filter (where public.admin_working_days_between(created_at, now()) > 1),
      'safety', count(*) filter (where enquiry_type = 'safety-report'),
      'oldest_at', min(created_at),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id, 'ref', item.reference, 'title', item.subject,
          'subtitle', item.reference || ' · ' || replace(item.enquiry_type, '-', ' ') || ' · ' || item.account_type,
          'since', item.created_at, 'overdue', public.admin_working_days_between(item.created_at, now()) > 1) order by item.created_at)
        from (select * from open_enquiries order by created_at limit 5) item), '[]'::jsonb)
    ) into queue from open_enquiries;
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

  -- Account deactivation and deletion requests still open.
  if public.admin_has_permission('users.restrict') then
    with open_requests as (
      select request.* from public.account_requests request
      where request.status in ('submitted', 'under_review', 'blocked_active_contract', 'approved')
    )
    select jsonb_build_object(
      'key', 'account-requests', 'count', count(*),
      'overdue', count(*) filter (where public.admin_working_days_between(created_at, now()) > 2),
      'blocked', count(*) filter (where status = 'blocked_active_contract'),
      'oldest_at', min(created_at),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id,
          'title', coalesce(public.admin_display_name(item.user_id), 'Member'),
          'subtitle', initcap(item.request_type) || ' · ' || replace(item.status, '_', ' '),
          'since', item.created_at, 'overdue', public.admin_working_days_between(item.created_at, now()) > 2) order by item.created_at)
        from (select * from open_requests order by created_at limit 5) item), '[]'::jsonb)
    ) into queue from open_requests;
    queues := queues || jsonb_build_array(queue);

    -- Restrictions ending within a week and suspended accounts.
    select jsonb_build_object(
      'key', 'restrictions',
      'count', (select count(*) from public.account_restrictions where status = 'active' and expires_at is not null and expires_at between now() and now() + interval '7 days')
        + (select count(*) from public.profiles where account_status = 'suspended' and role in ('client', 'freelancer')),
      'overdue', (select count(*) from public.account_restrictions where status = 'active' and expires_at is not null and expires_at < now()),
      'suspended', (select count(*) from public.profiles where account_status = 'suspended' and role in ('client', 'freelancer')),
      'oldest_at', null,
      'items', coalesce((select jsonb_agg(item order by item ->> 'since') from (
          select jsonb_build_object('id', restriction.user_id, 'title', coalesce(public.admin_display_name(restriction.user_id), 'Member'),
            'subtitle', initcap(replace(restriction.scope, '_', ' ')) || ' restriction ends ' || to_char(restriction.expires_at, 'DD Mon HH24:MI'),
            'since', restriction.created_at, 'overdue', restriction.expires_at < now()) as item
          from public.account_restrictions restriction
          where restriction.status = 'active' and restriction.expires_at is not null and restriction.expires_at < now() + interval '7 days'
          union all
          select jsonb_build_object('id', profile.id, 'title', coalesce(public.admin_display_name(profile.id), 'Member'),
            'subtitle', 'Suspended' || coalesce(' · ' || left(profile.suspension_reason, 60), ''),
            'since', profile.suspended_at, 'overdue', false)
          from public.profiles profile where profile.account_status = 'suspended' and profile.role in ('client', 'freelancer')
          limit 5) rows), '[]'::jsonb)
    ) into queue;
    queues := queues || jsonb_build_array(queue);
  end if;

  -- Companies to verify (not archived) and likely duplicates.
  if public.admin_has_permission('companies.read') then
    with unverified as (
      select company.* from public.companies company
      left join public.company_admin_records record on record.company_id = company.id
      where record.archived_at is null and company.verification_status in ('unverified', 'pending') and not company.is_demo
    )
    select jsonb_build_object(
      'key', 'companies', 'count', count(*),
      'overdue', count(*) filter (where public.admin_working_days_between(created_at, now()) > 2),
      'duplicates', (select count(*) from public.companies company
        left join public.company_admin_records record on record.company_id = company.id
        where record.archived_at is null and jsonb_array_length(public.admin_company_duplicates(company.id)) > 0),
      'oldest_at', min(created_at),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.id, 'title', item.name,
          'subtitle', 'Owner: ' || coalesce(public.admin_display_name(item.owner_user_id), 'unknown') || ' · ' || item.verification_status,
          'since', item.created_at, 'overdue', public.admin_working_days_between(item.created_at, now()) > 2) order by item.created_at)
        from (select * from unverified order by created_at limit 5) item), '[]'::jsonb)
    ) into queue from unverified;
    queues := queues || jsonb_build_array(queue);
  end if;

  -- Notification delivery: failed items and a stalled queue.
  if public.admin_has_permission('system.read') then
    select jsonb_build_object(
      'key', 'delivery',
      -- Headline: failed items, plus everything waiting when the queue is stalled.
      'count', (select count(*) from public.notification_email_queue where status = 'failed')
        + (select count(*) from public.notification_push_queue where status = 'failed')
        + case when coalesce((public.admin_delivery_health() #>> '{email,stalled}')::boolean, false)
            then (select count(*) from public.notification_email_queue where status in ('pending', 'processing')) else 0 end,
      'failed', (select count(*) from public.notification_email_queue where status = 'failed')
        + (select count(*) from public.notification_push_queue where status = 'failed'),
      'overdue', case when coalesce((public.admin_delivery_health() #>> '{email,stalled}')::boolean, false)
        or coalesce((public.admin_delivery_health() #>> '{push,stalled}')::boolean, false) then 1 else 0 end,
      'stalled', coalesce((public.admin_delivery_health() #>> '{email,stalled}')::boolean, false),
      'waiting', (select count(*) from public.notification_email_queue where status in ('pending', 'processing')),
      'oldest_at', (select min(created_at) from public.notification_email_queue where status in ('pending', 'processing')),
      'items', '[]'::jsonb
    ) into queue;
    queues := queues || jsonb_build_array(queue);
  end if;

  -- Administrators who cannot pass step-up yet (no verified authenticator).
  if public.admin_has_permission('admin_team.read') then
    with pending_admins as (
      select membership.user_id, membership.created_at from public.admin_memberships membership
      where membership.status = 'active'
        and not exists (select 1 from auth.mfa_factors factor where factor.user_id = membership.user_id
          and factor.factor_type = 'totp' and factor.status = 'verified')
    )
    select jsonb_build_object(
      'key', 'admin-team', 'count', count(*), 'overdue', 0, 'oldest_at', min(created_at),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', item.user_id,
          'title', coalesce(public.admin_display_name(item.user_id), 'Administrator'),
          'subtitle', 'No authenticator set up yet', 'since', item.created_at, 'overdue', false))
        from (select * from pending_admins order by created_at limit 5) item), '[]'::jsonb)
    ) into queue from pending_admins;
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
          'subtitle', case when item.credit_type = 'application' then public.gosparks_label(item.amount) else coalesce(item.currency, '') || ' ' || to_char(item.amount / 100.0, 'FM999,999,990.00') end,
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


-- N-8 Legacy deactivations ------------------------------------------------------------------
-- Before 'deactivated' existed, completing a deactivation or deletion request
-- stored the account as 'suspended'. Move those accounts to 'deactivated'
-- when the member's latest completed request was one of those and no active
-- full-account restriction explains the suspension.
do $$
begin
  perform set_config('workora.allow_admin_moderation', 'on', true);
  update public.profiles profile
  set account_status = 'deactivated', suspended_at = null, suspended_by_user_id = null, suspension_reason = null, updated_at = now()
  where profile.account_status = 'suspended'
    and exists (select 1 from public.account_requests request
      where request.user_id = profile.id and request.status = 'completed' and request.request_type in ('deactivation', 'deletion'))
    and not exists (select 1 from public.account_restrictions restriction
      where restriction.user_id = profile.id and restriction.status = 'active' and restriction.scope = 'full_account')
    and (profile.suspension_reason is null or profile.suspension_reason like 'Account % requested by the member');
  perform set_config('workora.allow_admin_moderation', 'off', true);
end;
$$;

select public.attach_admin_view_session_guards();
