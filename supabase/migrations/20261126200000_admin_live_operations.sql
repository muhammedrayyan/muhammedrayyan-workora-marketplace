-- Control Centre: every actionable process has a queue, admin and member
-- notifications, and live updates.
--
-- 1. admin_notify_admins: in-app (and so email) notices to the
--    administrators who can act, capped per kind per hour, never blocking the
--    member's own write.
-- 2. Member-originated processes now notify the right administrators:
--    profile submissions and resubmissions, support requests, account
--    (deactivation/deletion) requests, safety reports, reported messages,
--    disputes, new companies and pending credit approvals.
-- 3. Admin decisions now tell the member: support status changes, company
--    verification, job moderation (message reports, safety reports, disputes
--    and profile reviews already did).
-- 4. Account requests get an admin queue and decisions
--    (admin_account_requests / admin_decide_account_request).
-- 5. Support replies: admin_reply_support_request sends the member a message
--    (in-app + email) and can move the status; replies are kept.
-- 6. Today gains account requests, companies to verify, restrictions and
--    suspensions, delivery failures and administrators without an
--    authenticator; approvals show resubmissions.
-- 7. Live updates: triggers write a minimal admin_live_events row (area,
--    entity id, time; no member data) that admins with the matching read
--    permission can select; the table is in the supabase_realtime
--    publication and rows older than an hour are purged.
--
-- Additive and re-runnable.

-- 1. Notify the administrators who can act ------------------------------------------------

create or replace function public.admin_notify_admins(
  p_permission text,
  p_type text,
  p_title text,
  p_body text,
  p_action_url text,
  p_dedupe_key text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- At most 30 notices of one kind an hour, so a burst cannot flood inboxes.
  if (select count(*) from public.notifications
      where notification_type = p_type and created_at > now() - interval '1 hour') >= 30 then
    return;
  end if;
  insert into public.notifications (user_id, notification_type, title, body, action_url, data, dedupe_key)
  select distinct membership.user_id, p_type, left(p_title, 180), left(p_body, 1000), p_action_url,
    jsonb_build_object('source', 'admin_queue'), p_dedupe_key
  from public.admin_memberships membership
  join public.admin_role_permissions allowed on allowed.role_key = membership.role_key and allowed.permission_key = p_permission
  join public.profiles profile on profile.id = membership.user_id and profile.account_status = 'active'
  where membership.status = 'active' and membership.user_id is distinct from auth.uid()
  on conflict do nothing;
exception when others then
  -- Never block the member's own action because an admin notice failed.
  null;
end;
$$;

revoke all on function public.admin_notify_admins(text, text, text, text, text, text) from public, anon, authenticated;

-- Member notice written by a trusted workflow; failures never block it.
create or replace function public.notify_member_safely(p_user_id uuid, p_type text, p_title text, p_body text, p_action_url text, p_data jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (user_id, notification_type, title, body, action_url, data, dedupe_key)
  values (p_user_id, p_type, left(p_title, 180), left(p_body, 2000), p_action_url, coalesce(p_data, '{}'::jsonb), p_type || ':' || gen_random_uuid()::text);
exception when others then
  null;
end;
$$;

revoke all on function public.notify_member_safely(uuid, text, text, text, text, jsonb) from public, anon, authenticated;

-- 2 and 3. Process notifications --------------------------------------------------------------

create or replace function public.admin_queue_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  label text;
begin
  if tg_table_name = 'profiles' then
    if new.role in ('client', 'freelancer') and new.profile_review_status = 'pending'
      and old.profile_review_status is distinct from 'pending' then
      perform public.admin_notify_admins('users.review', 'admin_profile_submitted',
        case when old.profile_review_status in ('changes_requested', 'rejected') then 'Profile resubmitted for review' else 'New profile to review' end,
        'A ' || new.role || ' profile is waiting for approval.', '#admin/approvals/' || new.id::text,
        'admin-profile:' || new.id::text || ':' || to_char(now(), 'YYYYMMDDHH24'));
    end if;
  elsif tg_table_name = 'support_requests' then
    if tg_op = 'INSERT' then
      perform public.admin_notify_admins('support.read', 'admin_support_request',
        'New support request ' || new.reference_code, initcap(new.priority) || ' priority · ' || new.category || '.',
        '#admin/support?q=' || new.id::text, 'admin-support:' || new.id::text);
    elsif new.status is distinct from old.status and public.is_admin_identity()
      and coalesce(current_setting('workora.support_reply_notice', true), '') <> 'on' then
      label := case new.status when 'in_progress' then 'being worked on' when 'waiting_for_user' then 'waiting for your reply'
        when 'resolved' then 'resolved' when 'closed' then 'closed' else replace(new.status, '_', ' ') end;
      perform public.notify_member_safely(new.user_id, 'support_request_updated',
        'Support request ' || new.reference_code || ' is ' || label,
        'Your request “' || left(new.subject, 120) || '” is now ' || label || '.', '#support',
        jsonb_build_object('support_request_id', new.id, 'status', new.status));
    end if;
  elsif tg_table_name = 'account_requests' then
    perform public.admin_notify_admins('users.restrict', 'admin_account_request',
      'New account ' || new.request_type || ' request',
      case when new.status = 'blocked_active_contract' then 'The member still has an active contract.' else 'A member asked to ' || case new.request_type when 'deletion' then 'delete' else 'deactivate' end || ' their account.' end,
      '#admin/account-requests', 'admin-account-request:' || new.id::text);
  elsif tg_table_name = 'user_reports' then
    perform public.admin_notify_admins('trust.read', 'admin_safety_report', 'New safety report',
      'Category: ' || replace(new.category, '_', ' ') || '.', '#admin/reports?q=' || new.id::text, 'admin-report:' || new.id::text);
  elsif tg_table_name = 'message_reports' then
    perform public.admin_notify_admins('communications.report_manage', 'admin_message_report', 'A message was reported',
      'Reason: ' || replace(new.reason, '_', ' ') || '.', '#admin/messages?q=' || new.id::text, 'admin-message-report:' || new.id::text);
  elsif tg_table_name = 'disputes' then
    perform public.admin_notify_admins('trust.read', 'admin_dispute_opened', 'New dispute opened',
      'Category: ' || replace(new.category, '_', ' ') || '.', '#admin/disputes/' || new.id::text, 'admin-dispute:' || new.id::text);
  elsif tg_table_name = 'companies' then
    if tg_op = 'INSERT' then
      if not new.is_demo then
        perform public.admin_notify_admins('companies.manage', 'admin_company_created', 'New company to verify',
          left(new.name, 120) || ' was added.', '#admin/companies?view=unverified', 'admin-company:' || new.id::text);
      end if;
    elsif new.verification_status is distinct from old.verification_status and new.verification_status in ('verified', 'rejected') then
      perform public.notify_member_safely(new.owner_user_id, 'company_verification_' || new.verification_status,
        case when new.verification_status = 'verified' then left(new.name, 120) || ' is verified' else left(new.name, 120) || ' could not be verified' end,
        case when new.verification_status = 'verified' then 'Clients and freelancers now see the verified badge on your company.'
          else 'We could not confirm your company details. Check the name, website and registration details, or contact support.' end,
        '#dashboard/client', jsonb_build_object('company_id', new.id, 'verification_status', new.verification_status));
    end if;
  elsif tg_table_name = 'jobs' then
    if new.moderation_status is distinct from old.moderation_status then
      perform public.notify_member_safely(new.client_user_id, 'job_moderation_' || new.moderation_status,
        case when new.moderation_status = 'hidden' then 'Your job post is hidden' else 'Your job post is visible again' end,
        case when new.moderation_status = 'hidden' then '“' || left(new.title, 120) || '” was hidden from the marketplace after a review. Contact support if you have questions.'
          else '“' || left(new.title, 120) || '” is visible in the marketplace again.' end,
        '#jobs', jsonb_build_object('job_id', new.id, 'moderation_status', new.moderation_status));
    end if;
  elsif tg_table_name = 'credit_adjustment_requests' then
    if new.status = 'pending' then
      perform public.admin_notify_admins('credits.approve', 'admin_credit_approval', 'A credit needs a second approver',
        'A high-value credit is waiting for approval.', '#admin/credits', 'admin-credit:' || new.id::text);
    end if;
  end if;
  return null;
exception when others then
  return null;
end;
$$;

revoke all on function public.admin_queue_notify() from public, anon, authenticated;

drop trigger if exists admin_queue_notify on public.profiles;
create trigger admin_queue_notify after update of profile_review_status on public.profiles
for each row execute function public.admin_queue_notify();
drop trigger if exists admin_queue_notify on public.support_requests;
create trigger admin_queue_notify after insert or update of status on public.support_requests
for each row execute function public.admin_queue_notify();
drop trigger if exists admin_queue_notify on public.account_requests;
create trigger admin_queue_notify after insert on public.account_requests
for each row execute function public.admin_queue_notify();
drop trigger if exists admin_queue_notify on public.user_reports;
create trigger admin_queue_notify after insert on public.user_reports
for each row execute function public.admin_queue_notify();
drop trigger if exists admin_queue_notify on public.message_reports;
create trigger admin_queue_notify after insert on public.message_reports
for each row execute function public.admin_queue_notify();
drop trigger if exists admin_queue_notify on public.disputes;
create trigger admin_queue_notify after insert on public.disputes
for each row execute function public.admin_queue_notify();
drop trigger if exists admin_queue_notify on public.companies;
create trigger admin_queue_notify after insert or update of verification_status on public.companies
for each row execute function public.admin_queue_notify();
drop trigger if exists admin_queue_notify on public.jobs;
create trigger admin_queue_notify after update of moderation_status on public.jobs
for each row execute function public.admin_queue_notify();
drop trigger if exists admin_queue_notify on public.credit_adjustment_requests;
create trigger admin_queue_notify after insert on public.credit_adjustment_requests
for each row execute function public.admin_queue_notify();

-- 4. Account requests -----------------------------------------------------------------------

create or replace function public.admin_account_requests(p_status text default 'open', p_limit integer default 30, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  safe_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  safe_offset integer := greatest(coalesce(p_offset, 0), 0);
  wanted text[] := case p_status
    when 'open' then array['submitted', 'under_review', 'blocked_active_contract', 'approved']
    when 'done' then array['completed', 'cancelled']
    else array['submitted', 'under_review', 'blocked_active_contract', 'approved', 'completed', 'cancelled'] end;
begin
  perform public.require_admin_permission('users.read', false);
  return jsonb_build_object(
    'total', (select count(*) from public.account_requests where status = any(wanted)),
    'counts', (select jsonb_build_object(
      'open', count(*) filter (where status in ('submitted', 'under_review', 'blocked_active_contract', 'approved')),
      'done', count(*) filter (where status in ('completed', 'cancelled')), 'all', count(*)) from public.account_requests),
    'can_manage', public.admin_has_permission('users.restrict'),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', request.id, 'user_id', request.user_id, 'name', public.admin_display_name(request.user_id),
        'email', (select email from public.profiles where id = request.user_id),
        'account_status', (select account_status from public.profiles where id = request.user_id),
        'request_type', request.request_type, 'status', request.status, 'reason', request.reason,
        'created_at', request.created_at, 'reviewed_at', request.reviewed_at,
        'reviewed_by', public.admin_display_name(request.reviewed_by_user_id),
        'open_contracts', (select count(*) from public.contracts contract
          where (contract.client_user_id = request.user_id or contract.freelancer_user_id = request.user_id)
            and contract.status in ('pending_funding', 'active', 'paused', 'disputed'))
      ) order by request.created_at)
      from (select * from public.account_requests where status = any(wanted)
        order by created_at limit safe_limit offset safe_offset) request), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_account_requests(text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_account_requests(text, integer, integer) to authenticated;

-- review: mark under review. approve: accepted, to be completed (deletion
-- needs trusted tooling for data erasure). complete: deactivates the account
-- (deactivation, or the account part of a deletion). decline: closes it.
create or replace function public.admin_decide_account_request(p_request_id uuid, p_decision text, p_member_message text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.account_requests%rowtype;
  next_status text;
  clean_message text := nullif(btrim(coalesce(p_member_message, '')), '');
  open_contracts integer;
  title text;
  body text;
  kind text;
begin
  perform public.require_admin_permission('users.restrict', true);
  if length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Enter a reason of at least 10 characters.' using errcode = '22023';
  end if;
  if clean_message is not null and length(clean_message) > 1000 then
    raise exception 'Keep the message to the member under 1,000 characters.' using errcode = '22023';
  end if;
  select * into request from public.account_requests where id = p_request_id for update;
  if not found then raise exception 'Account request not found' using errcode = 'P0002'; end if;
  if request.status in ('completed', 'cancelled') then
    raise exception 'This request is already closed.' using errcode = '23514';
  end if;
  next_status := case p_decision when 'review' then 'under_review' when 'approve' then 'approved'
    when 'complete' then 'completed' when 'decline' then 'cancelled' else null end;
  if next_status is null then
    raise exception 'Choose review, approve, complete or decline.' using errcode = '22023';
  end if;
  if next_status = request.status then
    raise exception 'The request already has that status.' using errcode = '23514';
  end if;
  select count(*) into open_contracts from public.contracts contract
  where (contract.client_user_id = request.user_id or contract.freelancer_user_id = request.user_id)
    and contract.status in ('pending_funding', 'active', 'paused', 'disputed');
  if p_decision in ('approve', 'complete') and open_contracts > 0 then
    raise exception 'The member still has % open contract(s). Close them before approving.', open_contracts using errcode = '23514';
  end if;
  if exists (select 1 from public.admin_memberships where user_id = request.user_id and status = 'active') then
    raise exception 'Administrator accounts are managed from the Admin team page.' using errcode = '23514';
  end if;

  update public.account_requests set status = next_status, reviewed_by_user_id = auth.uid(), reviewed_at = now(), updated_at = now()
  where id = p_request_id;

  if p_decision = 'complete' then
    perform set_config('workora.allow_admin_moderation', 'on', true);
    update public.profiles set account_status = 'suspended', suspended_at = now(), suspended_by_user_id = auth.uid(),
      suspension_reason = 'Account ' || request.request_type || ' requested by the member', updated_at = now()
    where id = request.user_id and account_status <> 'suspended';
    perform set_config('workora.allow_admin_moderation', 'off', true);
  end if;

  kind := case request.request_type when 'deletion' then 'deletion' else 'deactivation' end;
  title := case p_decision
    when 'review' then 'We are reviewing your account ' || kind || ' request'
    when 'approve' then 'Your account ' || kind || ' request is approved'
    when 'complete' then case when kind = 'deletion' then 'Your account is closed and scheduled for deletion' else 'Your account is deactivated' end
    else 'Your account ' || kind || ' request was declined' end;
  body := case p_decision
    when 'review' then 'A member of the GoWorkora team is looking at your request.'
    when 'approve' then 'We will finish it shortly and let you know when it is done.'
    when 'complete' then case when kind = 'deletion' then 'You can no longer use this account. Your personal data will be erased as described in our privacy policy.' else 'You can no longer use this account. Contact GoWorkora support to reactivate it.' end
    else 'Your account stays as it is. Contact GoWorkora support if you have questions.' end
    || coalesce(E'\n\nMessage from the GoWorkora team: ' || clean_message, '');
  perform public.notify_member_safely(request.user_id, 'account_request_' || next_status, title, body, '#settings',
    jsonb_build_object('account_request_id', request.id, 'status', next_status));

  perform public.append_admin_action('account_request.' || p_decision, 'account_requests', p_request_id, request.user_id, p_reason,
    jsonb_build_object('status', request.status), jsonb_build_object('status', next_status),
    jsonb_build_object('request_type', request.request_type, 'member_message', clean_message is not null));
  return jsonb_build_object('id', p_request_id, 'status', next_status);
end;
$$;

revoke all on function public.admin_decide_account_request(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_decide_account_request(uuid, text, text, text) to authenticated;

-- 5. Support replies --------------------------------------------------------------------------

create table if not exists public.support_request_replies (
  id uuid primary key default gen_random_uuid(),
  support_request_id uuid not null references public.support_requests(id) on delete cascade,
  author_user_id uuid not null references auth.users(id) on delete restrict,
  body text not null check (length(btrim(body)) between 2 and 4000),
  status_after text,
  created_at timestamptz not null default now()
);

create index if not exists support_request_replies_request_idx on public.support_request_replies (support_request_id, created_at);
alter table public.support_request_replies enable row level security;
alter table public.support_request_replies force row level security;
revoke all on public.support_request_replies from public, anon, authenticated;
grant all on public.support_request_replies to service_role;
comment on table public.support_request_replies is
  'Replies the GoWorkora team sent to a member about a support request. Each reply is also delivered as a notification.';

create or replace function public.admin_reply_support_request(p_request_id uuid, p_message text, p_status text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.support_requests%rowtype;
  clean_message text := btrim(regexp_replace(replace(coalesce(p_message, ''), E'\r', ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'));
  next_status text := nullif(btrim(coalesce(p_status, '')), '');
  reply_id uuid;
begin
  perform public.require_admin_permission('support.manage', false);
  perform public.require_admin_step_up('standard', 'support.replied');
  if length(clean_message) < 2 or length(clean_message) > 4000 then
    raise exception 'Write a reply between 2 and 4,000 characters.' using errcode = '22023';
  end if;
  if next_status is not null and next_status not in ('in_progress', 'waiting_for_user', 'resolved') then
    raise exception 'Choose in progress, waiting for the member or resolved.' using errcode = '22023';
  end if;
  select * into request from public.support_requests where id = p_request_id for update;
  if not found then raise exception 'Support request not found' using errcode = 'P0002'; end if;
  if request.status = 'closed' then raise exception 'This request is closed.' using errcode = '23514'; end if;

  insert into public.support_request_replies (support_request_id, author_user_id, body, status_after)
  values (p_request_id, auth.uid(), clean_message, coalesce(next_status, request.status))
  returning id into reply_id;

  if next_status is not null and next_status <> request.status then
    perform set_config('workora.support_reply_notice', 'on', true);
    update public.support_requests set status = next_status,
      assigned_admin_user_id = coalesce(assigned_admin_user_id, auth.uid()), updated_at = now()
    where id = p_request_id;
    perform set_config('workora.support_reply_notice', 'off', true);
  end if;

  perform public.notify_member_safely(request.user_id, 'support_request_reply',
    'Reply to your support request ' || request.reference_code,
    clean_message, '#support', jsonb_build_object('support_request_id', request.id, 'status', coalesce(next_status, request.status)));

  perform public.append_admin_action('support.replied', 'support_requests', p_request_id, request.user_id,
    'Reply sent to the member about ' || request.reference_code, null,
    jsonb_build_object('status', coalesce(next_status, request.status), 'length', length(clean_message)), '{}'::jsonb);
  return jsonb_build_object('reply_id', reply_id, 'status', coalesce(next_status, request.status));
end;
$$;

revoke all on function public.admin_reply_support_request(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_reply_support_request(uuid, text, text) to authenticated;

create or replace function public.admin_support_replies(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('support.read', false);
  return coalesce((select jsonb_agg(jsonb_build_object('id', reply.id, 'body', reply.body, 'status_after', reply.status_after,
      'created_at', reply.created_at, 'author_name', public.admin_display_name(reply.author_user_id)) order by reply.created_at)
    from public.support_request_replies reply where reply.support_request_id = p_request_id), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_support_replies(uuid) from public, anon, authenticated;
grant execute on function public.admin_support_replies(uuid) to authenticated;

-- Replies are member-facing messages, not sensitive changes: 30-minute tier.
create or replace function public.admin_action_step_up_tier(p_action_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_action_type in (
    'note.added',
    'profile.review_approved', 'profile.review_changes_requested', 'profile.review_rejected',
    'company.evidence_saved',
    'delivery.retried',
    'support.replied'
  ) then 'standard' else 'sensitive' end
$$;

revoke all on function public.admin_action_step_up_tier(text) from public, anon, authenticated;

-- 6. Today: more queues --------------------------------------------------------------------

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
      'count', (select count(*) from public.notification_email_queue where status = 'failed')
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

-- 7. Live updates ---------------------------------------------------------------------------------

create table if not exists public.admin_live_events (
  id bigint generated always as identity primary key,
  area text not null check (area ~ '^[a-z][a-z0-9-]{1,40}$'),
  entity_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists admin_live_events_created_idx on public.admin_live_events (created_at);
alter table public.admin_live_events enable row level security;
alter table public.admin_live_events force row level security;
revoke all on public.admin_live_events from public, anon, authenticated;
grant select on public.admin_live_events to authenticated;
grant all on public.admin_live_events to service_role;
comment on table public.admin_live_events is
  'Signal-only rows (area, record id, time) that tell open Control Centre pages to refresh. No member data. Purged after an hour.';

-- Which read permission an area needs.
create or replace function public.admin_live_area_permission(p_area text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_area
    when 'approvals' then 'users.review'
    when 'users' then 'users.read'
    when 'account-requests' then 'users.read'
    when 'restrictions' then 'users.read'
    when 'support' then 'support.read'
    when 'disputes' then 'trust.read'
    when 'reports' then 'trust.read'
    when 'messages' then 'communications.report_manage'
    when 'talent-requests' then 'founding.read'
    when 'companies' then 'companies.read'
    when 'jobs' then 'marketplace.read'
    when 'contracts' then 'marketplace.read'
    when 'payments' then 'finance.read'
    when 'credits' then 'credits.read'
    when 'delivery' then 'system.read'
    when 'admin-team' then 'admin_team.read'
    when 'activity' then 'audit.read'
    else 'overview.read' end
$$;

revoke all on function public.admin_live_area_permission(text) from public, anon;
grant execute on function public.admin_live_area_permission(text) to authenticated;

drop policy if exists admin_live_events_select on public.admin_live_events;
create policy admin_live_events_select on public.admin_live_events
for select to authenticated
using (public.admin_has_permission(public.admin_live_area_permission(area)));

create or replace function public.admin_live_signal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  record_value jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  previous jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  area text := tg_argv[0];
  entity uuid;
begin
  -- Outbox rows change on every send; only failures and recoveries matter.
  if tg_table_name in ('notification_email_queue', 'notification_push_queue') then
    if tg_op = 'UPDATE' and (record_value ->> 'status') is not distinct from (previous ->> 'status') then return null; end if;
    if tg_op = 'INSERT' and random() > 0.1 then return null; end if;
  end if;
  begin
    entity := coalesce(record_value ->> 'id', record_value ->> 'user_id', record_value ->> 'company_id')::uuid;
  exception when others then
    entity := null;
  end;
  insert into public.admin_live_events (area, entity_id) values (area, entity);
  if random() < 0.05 then
    delete from public.admin_live_events where created_at < now() - interval '1 hour';
  end if;
  return null;
exception when others then
  -- A live signal must never block the write it describes.
  return null;
end;
$$;

revoke all on function public.admin_live_signal() from public, anon, authenticated;

do $$
declare
  target record;
begin
  for target in select * from (values
    ('profiles', 'users', 'insert or update of profile_review_status, account_status'),
    ('support_requests', 'support', 'insert or update'),
    ('support_request_replies', 'support', 'insert'),
    ('account_requests', 'account-requests', 'insert or update'),
    ('disputes', 'disputes', 'insert or update'),
    ('user_reports', 'reports', 'insert or update'),
    ('message_reports', 'messages', 'insert or update'),
    ('talent_requests', 'talent-requests', 'insert or update'),
    ('companies', 'companies', 'insert or update'),
    ('company_admin_records', 'companies', 'insert or update'),
    ('jobs', 'jobs', 'insert or update of status, moderation_status'),
    ('contracts', 'contracts', 'insert or update of status'),
    ('payment_transactions', 'payments', 'insert or update of status'),
    ('credit_adjustment_requests', 'credits', 'insert or update'),
    ('account_restrictions', 'restrictions', 'insert or update'),
    ('admin_memberships', 'admin-team', 'insert or update'),
    ('admin_actions', 'activity', 'insert'),
    ('notification_email_queue', 'delivery', 'insert or update of status'),
    ('notification_push_queue', 'delivery', 'insert or update of status')
  ) as item(table_name, area, events)
  loop
    execute format('drop trigger if exists admin_live_signal on public.%I', target.table_name);
    execute format('create trigger admin_live_signal after %s on public.%I for each row execute function public.admin_live_signal(%L)',
      target.events, target.table_name, target.area);
  end loop;
end;
$$;

-- Profile review changes also signal the approvals area.
drop trigger if exists admin_live_signal_approvals on public.profiles;
create trigger admin_live_signal_approvals after update of profile_review_status on public.profiles
for each row execute function public.admin_live_signal('approvals');

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'admin_live_events') then
    alter publication supabase_realtime add table public.admin_live_events;
  end if;
end;
$$;

-- 8. Scheduled housekeeping --------------------------------------------------------------------
-- Restrictions past their end date are released every five minutes (the
-- function already existed but nothing called it), and old live signals are
-- purged every fifteen minutes.
create or replace function public.run_scheduled_admin_housekeeping()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  expired integer := 0;
  purged integer := 0;
begin
  if auth.uid() is not null then
    raise exception 'Scheduled housekeeping runs without a user session' using errcode = '42501';
  end if;
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('workora.allow_admin_moderation', 'on', true);
  expired := public.expire_account_restrictions();
  perform set_config('workora.allow_admin_moderation', 'off', true);
  perform set_config('request.jwt.claim.role', '', true);
  delete from public.admin_live_events where created_at < now() - interval '1 hour';
  get diagnostics purged = row_count;
  return jsonb_build_object('expired_restrictions', expired, 'purged_live_events', purged);
end;
$$;

revoke all on function public.run_scheduled_admin_housekeeping() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'goworkora-admin-housekeeping') then
      perform cron.unschedule('goworkora-admin-housekeeping');
    end if;
    perform cron.schedule('goworkora-admin-housekeeping', '*/5 * * * *', 'select public.run_scheduled_admin_housekeeping()');
  end if;
end;
$$;

select public.attach_admin_view_session_guards();
