-- Control Centre round 5: fixes from the live-verification QA pass.
--
-- F-2 Enquiries inbox (contact form), safety reports with subjects.
-- F-3 Signed downloads of support attachments for support administrators.
-- F-4 A real 'deactivated' account state for members who asked to leave.
-- F-5 Members are told when a restriction starts or ends; the app reads
--     my_account_access() to show the restricted page for a login lock.
-- F-6 Members are told about credits; GoSparks credits of 500 or more
--     (platform setting admin.gosparks_approval_threshold) need a second approver.
-- F-9 Consistent counts (companies, delivery headline, demo approvals).
-- F-10 Company verification can carry a message to the owner.
--
-- Additive and re-runnable.


-- 1. Deactivated accounts -----------------------------------------------------------------------
-- A member who asked to leave is 'deactivated', not 'suspended'. Anything but
-- 'active' still means no access (current_active_user requires 'active').
alter table public.profiles drop constraint if exists profiles_account_status_check;
alter table public.profiles add constraint profiles_account_status_check
  check (account_status = any (array['pending'::text, 'active'::text, 'suspended'::text, 'deactivated'::text]));

-- 2. Restriction notices -----------------------------------------------------------------------

create or replace function public.restriction_scope_label(p_scope text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_scope
    when 'full_account' then 'your whole account'
    when 'login_lock' then 'signing in'
    when 'job_posting' then 'posting jobs'
    when 'proposal_submission' then 'sending proposals'
    when 'invitation' then 'sending invitations'
    when 'messaging' then 'messaging'
    when 'contract_creation' then 'starting contracts'
    when 'file_upload' then 'uploading files'
    when 'payment' then 'payments'
    when 'withdrawal' then 'withdrawals'
    when 'profile_publication' then 'showing your public profile'
    when 'temporary_review_hold' then 'some actions while we review your account'
    when 'financial_hold' then 'payouts while we review a payment'
    else replace(p_scope, '_', ' ') end
$$;

revoke all on function public.restriction_scope_label(text) from public, anon, authenticated;

-- Tells the member when a restriction starts or ends, in neutral words. An
-- optional message from the team is passed in the transaction-local
-- workora.member_message setting by admin_restrict_account /
-- admin_release_account_restriction; the internal reason is never sent.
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
    perform public.notify_member_safely(new.user_id, 'account_restriction_released', 'A restriction on your account was lifted',
      'You can use ' || label || ' again.' || coalesce(E'\n\nMessage from the GoWorkora team: ' || message, ''),
      '#dashboard', jsonb_build_object('scope', new.scope));
  end if;
  return null;
exception when others then
  return null;
end;
$$;

revoke all on function public.notify_member_of_restriction() from public, anon, authenticated;

drop trigger if exists notify_member_of_restriction on public.account_restrictions;
create trigger notify_member_of_restriction after insert or update of status on public.account_restrictions
for each row execute function public.notify_member_of_restriction();

create or replace function public.admin_restrict_account(
  p_user_id uuid, p_scope text, p_reason_code text, p_reason text, p_internal_note text,
  p_expires_at timestamptz, p_member_message text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  restriction_id uuid;
begin
  perform public.require_admin_permission('users.restrict', true);
  if length(btrim(coalesce(p_member_message, ''))) > 1000 then
    raise exception 'Keep the message to the member under 1,000 characters.' using errcode = '22023';
  end if;
  perform set_config('workora.member_message', btrim(coalesce(p_member_message, '')), true);
  restriction_id := public.admin_apply_restriction(p_user_id, p_scope, p_reason_code, p_reason, coalesce(p_internal_note, ''), p_expires_at, null, null);
  perform set_config('workora.member_message', '', true);
  return restriction_id;
end;
$$;

revoke all on function public.admin_restrict_account(uuid, text, text, text, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.admin_restrict_account(uuid, text, text, text, text, timestamptz, text) to authenticated;

create or replace function public.admin_release_account_restriction(p_restriction_id uuid, p_reason text, p_member_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  perform public.require_admin_permission('users.restrict', true);
  if length(btrim(coalesce(p_member_message, ''))) > 1000 then
    raise exception 'Keep the message to the member under 1,000 characters.' using errcode = '22023';
  end if;
  perform set_config('workora.member_message', btrim(coalesce(p_member_message, '')), true);
  perform public.admin_release_restriction(p_restriction_id, p_reason);
  result := jsonb_build_object('restriction_id', p_restriction_id, 'released', true);
  perform set_config('workora.member_message', '', true);
  return result;
end;
$$;

revoke all on function public.admin_release_account_restriction(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_release_account_restriction(uuid, text, text) to authenticated;

-- 3. The signed-in member's own access state, so the app can show the
-- restricted page (with an explanation) for a login lock or full restriction.
create or replace function public.my_account_access()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'account_status', profile.account_status,
    'locked', public.account_has_restriction(profile.id, 'login_lock') or public.account_has_restriction(profile.id, 'full_account'),
    'lock_ends_at', (select max(restriction.expires_at) from public.account_restrictions restriction
      where restriction.user_id = profile.id and restriction.status = 'active' and restriction.scope in ('login_lock', 'full_account'))
  )
  from public.profiles profile where profile.id = auth.uid()
$$;

revoke all on function public.my_account_access() from public, anon;
grant execute on function public.my_account_access() to authenticated;

-- 4. Credits tell the member --------------------------------------------------------------------

insert into public.platform_settings (key, value, description, is_public)
values ('admin.gosparks_approval_threshold', '500'::jsonb, 'GoSparks credits of this size or more need a second administrator to approve them.', false)
on conflict (key) do nothing;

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
  amount_text := case when account.credit_type = 'application' then new.amount || ' GoSparks'
    else coalesce(account.currency, '') || ' ' || to_char(new.amount / 100.0, 'FM999,999,990.00') end;
  perform public.notify_member_safely(account.user_id,
    case when new.reversal_of_entry_id is not null or new.direction <> 'credit' then 'credit_adjusted' else 'credit_added' end,
    case when new.reversal_of_entry_id is not null or new.direction <> 'credit' then amount_text || ' was taken back from your account'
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

drop trigger if exists notify_member_of_credit on public.credit_ledger_entries;
create trigger notify_member_of_credit after insert on public.credit_ledger_entries
for each row execute function public.notify_member_of_credit();

-- 5. Company verification with a message to the owner --------------------------------------------

create or replace function public.admin_set_company_verification(p_company_id uuid, p_action text, p_reason text, p_owner_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  perform public.require_admin_permission('companies.manage', true);
  if length(btrim(coalesce(p_owner_message, ''))) > 1000 then
    raise exception 'Keep the message to the company owner under 1,000 characters.' using errcode = '22023';
  end if;
  perform set_config('workora.member_message', btrim(coalesce(p_owner_message, '')), true);
  result := public.admin_resource_action('company', p_company_id, p_action, p_reason);
  perform set_config('workora.member_message', '', true);
  return result;
end;
$$;

revoke all on function public.admin_set_company_verification(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_set_company_verification(uuid, text, text, text) to authenticated;

-- 6. Approvals: demo accounts per status, so the tabs can say how many are demo.
create or replace function public.admin_review_demo_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('users.review', false);
  return (select jsonb_object_agg(status_key, (select count(*) from public.profiles profile
      where profile.role in ('client', 'freelancer') and profile.is_demo and profile.profile_review_status = status_key))
    from unnest(array['pending', 'changes_requested', 'rejected', 'approved']) status_key);
end;
$$;

revoke all on function public.admin_review_demo_counts() from public, anon, authenticated;
grant execute on function public.admin_review_demo_counts() to authenticated;

-- 7. Support attachments for support administrators --------------------------------------------

drop policy if exists support_attachments_support_admin_select on storage.objects;
create policy support_attachments_support_admin_select on storage.objects
for select to authenticated
using (bucket_id = 'support-attachments' and public.admin_has_permission('support.read'));

create or replace function public.admin_support_attachment(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  path text;
begin
  perform public.require_admin_permission('support.read', false);
  select attachment_path into path from public.support_requests where id = p_request_id;
  if path is null then return null; end if;
  return jsonb_build_object('path', path, 'file_name', regexp_replace(path, '^.*/', ''));
end;
$$;

revoke all on function public.admin_support_attachment(uuid) from public, anon, authenticated;
grant execute on function public.admin_support_attachment(uuid) to authenticated;

-- 8. Enquiries (contact form) -----------------------------------------------------------------

create table if not exists public.contact_submission_replies (
  id uuid primary key default gen_random_uuid(),
  contact_submission_id uuid not null references public.contact_submissions(id) on delete cascade,
  author_user_id uuid not null references auth.users(id) on delete restrict,
  body text not null check (length(btrim(body)) between 2 and 4000),
  delivery text not null check (delivery in ('notification', 'manual_email')),
  created_at timestamptz not null default now()
);

create index if not exists contact_submission_replies_idx on public.contact_submission_replies (contact_submission_id, created_at);
alter table public.contact_submission_replies enable row level security;
alter table public.contact_submission_replies force row level security;
revoke all on public.contact_submission_replies from public, anon, authenticated;
grant all on public.contact_submission_replies to service_role;
comment on table public.contact_submission_replies is
  'Replies to contact-form enquiries. Members get them as notifications (in-app + email); visitors by an email the administrator sends.';

alter table public.admin_notes drop constraint if exists admin_notes_subject_type_check;
alter table public.admin_notes add constraint admin_notes_subject_type_check
  check (subject_type = any (array['user'::text, 'support_request'::text, 'enquiry'::text]));

create or replace function public.admin_enquiries(p_status text default 'open', p_query text default null, p_limit integer default 30, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  safe_query text := nullif(left(btrim(coalesce(p_query, '')), 120), '');
  safe_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  safe_offset integer := greatest(coalesce(p_offset, 0), 0);
  wanted text[] := case p_status
    when 'open' then array['received', 'triaged']
    when 'done' then array['responded', 'closed', 'spam']
    else array['received', 'triaged', 'responded', 'closed', 'spam'] end;
begin
  perform public.require_admin_permission('support.read', false);
  return jsonb_build_object(
    'total', (select count(*) from public.contact_submissions submission where submission.status = any(wanted)
      and (safe_query is null or submission.reference ilike '%' || safe_query || '%' or submission.email ilike '%' || safe_query || '%'
        or submission.name ilike '%' || safe_query || '%' or submission.subject ilike '%' || safe_query || '%' or submission.id::text = safe_query)),
    'counts', (select jsonb_build_object(
      'open', count(*) filter (where status in ('received', 'triaged')),
      'done', count(*) filter (where status in ('responded', 'closed', 'spam')),
      'all', count(*), 'safety', count(*) filter (where enquiry_type = 'safety-report' and status in ('received', 'triaged')))
      from public.contact_submissions),
    'can_manage', public.admin_has_permission('support.manage'),
    'can_report', public.admin_has_permission('trust.manage'),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', item.id, 'reference', item.reference, 'name', item.name, 'email', item.email, 'account_type', item.account_type,
        'company', item.company, 'enquiry_type', item.enquiry_type, 'subject', item.subject, 'message', item.message,
        'preferred_contact', item.preferred_contact, 'phone_given', item.phone is not null, 'status', item.status,
        'created_at', item.created_at, 'updated_at', item.updated_at,
        'member', (select jsonb_build_object('id', profile.id, 'name', public.admin_display_name(profile.id), 'role', profile.role)
          from public.profiles profile where lower(profile.email) = lower(item.email) limit 1),
        'replies', coalesce((select jsonb_agg(jsonb_build_object('body', reply.body, 'delivery', reply.delivery, 'created_at', reply.created_at,
            'author_name', public.admin_display_name(reply.author_user_id)) order by reply.created_at)
          from public.contact_submission_replies reply where reply.contact_submission_id = item.id), '[]'::jsonb),
        'notes', public.admin_notes_list('enquiry', item.id, 20)
      ) order by item.created_at)
      from (select * from public.contact_submissions submission where submission.status = any(wanted)
        and (safe_query is null or submission.reference ilike '%' || safe_query || '%' or submission.email ilike '%' || safe_query || '%'
          or submission.name ilike '%' || safe_query || '%' or submission.subject ilike '%' || safe_query || '%' or submission.id::text = safe_query)
        order by created_at limit safe_limit offset safe_offset) item), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_enquiries(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_enquiries(text, text, integer, integer) to authenticated;

create or replace function public.admin_set_enquiry_status(p_enquiry_id uuid, p_status text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_status text;
begin
  perform public.require_admin_permission('support.manage', false);
  perform public.require_admin_step_up('standard', 'enquiry.status');
  if p_status not in ('received', 'triaged', 'responded', 'closed', 'spam') then
    raise exception 'Choose new, in progress, replied, closed or spam.' using errcode = '22023';
  end if;
  select status into before_status from public.contact_submissions where id = p_enquiry_id for update;
  if not found then raise exception 'Enquiry not found' using errcode = 'P0002'; end if;
  if before_status = p_status then raise exception 'The enquiry already has that status.' using errcode = '23514'; end if;
  update public.contact_submissions set status = p_status, updated_at = now() where id = p_enquiry_id;
  perform public.append_admin_action('enquiry.status', 'contact_submissions', p_enquiry_id, null, p_reason,
    jsonb_build_object('status', before_status), jsonb_build_object('status', p_status), '{}'::jsonb);
  return jsonb_build_object('id', p_enquiry_id, 'status', p_status);
end;
$$;

revoke all on function public.admin_set_enquiry_status(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_set_enquiry_status(uuid, text, text) to authenticated;

-- A member gets the reply as a notification (in-app + email). A visitor has
-- no account, so the reply is recorded and the administrator sends it from
-- their own mail client (the page opens a prepared email).
create or replace function public.admin_reply_enquiry(p_enquiry_id uuid, p_message text, p_close boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  enquiry public.contact_submissions%rowtype;
  member_id uuid;
  clean_message text := btrim(regexp_replace(replace(coalesce(p_message, ''), E'\r', ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'));
  delivery text;
begin
  perform public.require_admin_permission('support.manage', false);
  perform public.require_admin_step_up('standard', 'enquiry.replied');
  if length(clean_message) < 2 or length(clean_message) > 4000 then
    raise exception 'Write a reply between 2 and 4,000 characters.' using errcode = '22023';
  end if;
  select * into enquiry from public.contact_submissions where id = p_enquiry_id for update;
  if not found then raise exception 'Enquiry not found' using errcode = 'P0002'; end if;
  select id into member_id from public.profiles where lower(email) = lower(enquiry.email) and role in ('client', 'freelancer') limit 1;
  delivery := case when member_id is not null then 'notification' else 'manual_email' end;
  insert into public.contact_submission_replies (contact_submission_id, author_user_id, body, delivery)
  values (p_enquiry_id, auth.uid(), clean_message, delivery);
  if member_id is not null then
    perform public.notify_member_safely(member_id, 'enquiry_reply', 'Reply to your message ' || enquiry.reference,
      clean_message, '#support', jsonb_build_object('enquiry_reference', enquiry.reference));
  end if;
  update public.contact_submissions set status = case when p_close then 'closed' else 'responded' end, updated_at = now() where id = p_enquiry_id;
  perform public.append_admin_action('enquiry.replied', 'contact_submissions', p_enquiry_id, member_id,
    'Reply sent about enquiry ' || enquiry.reference, null,
    jsonb_build_object('delivery', delivery, 'length', length(clean_message)), '{}'::jsonb);
  return jsonb_build_object('delivery', delivery, 'email', case when member_id is null then enquiry.email end,
    'subject', 'Re: ' || enquiry.subject || ' [' || enquiry.reference || ']');
end;
$$;

revoke all on function public.admin_reply_enquiry(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.admin_reply_enquiry(uuid, text, boolean) to authenticated;

-- Turns a contact-form safety report into a safety report in the trust
-- queue. The reporter is the member who wrote in, or the administrator when
-- a visitor did. p_reported is an email or account id.
create or replace function public.admin_convert_enquiry_to_report(p_enquiry_id uuid, p_reported text, p_job_id uuid, p_category text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  enquiry public.contact_submissions%rowtype;
  reporter uuid;
  reported uuid;
  report_id uuid;
  clean_reported text := nullif(btrim(coalesce(p_reported, '')), '');
begin
  perform public.require_admin_permission('trust.manage', true);
  select * into enquiry from public.contact_submissions where id = p_enquiry_id for update;
  if not found then raise exception 'Enquiry not found' using errcode = 'P0002'; end if;
  if clean_reported is not null then
    select id into reported from public.profiles
    where id::text = clean_reported or lower(email) = lower(clean_reported) limit 1;
    if reported is null then raise exception 'No account matches that email or id.' using errcode = '22023'; end if;
  end if;
  if p_job_id is not null and not exists (select 1 from public.jobs where id = p_job_id) then
    raise exception 'No job matches that id.' using errcode = '22023';
  end if;
  if reported is null and p_job_id is null then
    raise exception 'Say who or which job the report is about.' using errcode = '22023';
  end if;
  select id into reporter from public.profiles where lower(email) = lower(enquiry.email) and role in ('client', 'freelancer') limit 1;
  if reporter is null or reporter = reported then reporter := auth.uid(); end if;
  insert into public.user_reports (reporter_user_id, reported_user_id, job_id, category, description)
  values (reporter, reported, p_job_id, coalesce(nullif(btrim(p_category), ''), 'other'),
    left('From enquiry ' || enquiry.reference || ' (' || enquiry.email || '): ' || enquiry.subject || E'\n\n' || enquiry.message, 10000))
  returning id into report_id;
  update public.contact_submissions set status = 'triaged', updated_at = now() where id = p_enquiry_id and status = 'received';
  perform public.append_admin_action('enquiry.converted_to_report', 'user_reports', report_id, reported, p_reason,
    null, jsonb_build_object('enquiry_reference', enquiry.reference, 'job_id', p_job_id), '{}'::jsonb);
  return jsonb_build_object('report_id', report_id);
end;
$$;

revoke all on function public.admin_convert_enquiry_to_report(uuid, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_convert_enquiry_to_report(uuid, text, uuid, text, text) to authenticated;

create or replace function public.admin_enquiry_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.admin_notify_admins('support.read', 'admin_enquiry_received',
    case when new.enquiry_type = 'safety-report' then 'Safety report through the contact form' else 'New enquiry ' || new.reference end,
    replace(new.enquiry_type, '-', ' ') || ' · ' || new.account_type || '.', '#admin/enquiries', 'admin-enquiry:' || new.id::text);
  return null;
exception when others then
  return null;
end;
$$;

revoke all on function public.admin_enquiry_notify() from public, anon, authenticated;

drop trigger if exists admin_enquiry_notify on public.contact_submissions;
create trigger admin_enquiry_notify after insert on public.contact_submissions
for each row execute function public.admin_enquiry_notify();

drop trigger if exists admin_live_signal on public.contact_submissions;
create trigger admin_live_signal after insert or update of status on public.contact_submissions
for each row execute function public.admin_live_signal('enquiries');
drop trigger if exists admin_live_signal on public.contact_submission_replies;
create trigger admin_live_signal after insert on public.contact_submission_replies
for each row execute function public.admin_live_signal('enquiries');

-- 9. Safety reports with their subject -------------------------------------------------------------

create or replace function public.admin_safety_reports(p_status text default 'open', p_query text default null, p_limit integer default 30, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  safe_query text := nullif(left(btrim(coalesce(p_query, '')), 120), '');
  safe_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  safe_offset integer := greatest(coalesce(p_offset, 0), 0);
  wanted text[] := case p_status when 'open' then array['submitted', 'triaged', 'investigating']
    when 'done' then array['resolved', 'dismissed'] else array['submitted', 'triaged', 'investigating', 'resolved', 'dismissed'] end;
begin
  perform public.require_admin_permission('trust.read', false);
  return jsonb_build_object(
    'counts', (select jsonb_build_object('open', count(*) filter (where status in ('submitted', 'triaged', 'investigating')),
      'done', count(*) filter (where status in ('resolved', 'dismissed')), 'all', count(*)) from public.user_reports),
    'total', (select count(*) from public.user_reports report where report.status = any(wanted)
      and (safe_query is null or report.id::text = safe_query or report.reported_user_id::text = safe_query or report.job_id::text = safe_query
        or report.category ilike '%' || safe_query || '%' or report.description ilike '%' || safe_query || '%')),
    'can_manage', public.admin_has_permission('trust.manage'),
    'can_restrict', public.admin_has_permission('users.restrict'),
    'can_notify', public.admin_has_permission('users.notify'),
    'can_moderate', public.admin_has_permission('marketplace.moderate'),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', report.id, 'category', report.category, 'description', report.description, 'status', report.status,
        'created_at', report.created_at, 'updated_at', report.updated_at,
        'reporter', jsonb_build_object('id', report.reporter_user_id, 'name', public.admin_display_name(report.reporter_user_id)),
        'reported', case when report.reported_user_id is null then null else jsonb_build_object('id', report.reported_user_id,
          'name', public.admin_display_name(report.reported_user_id),
          'email', (select email from public.profiles where id = report.reported_user_id),
          'role', (select role from public.profiles where id = report.reported_user_id),
          'account_status', (select account_status from public.profiles where id = report.reported_user_id),
          'open_reports', (select count(*) from public.user_reports other where other.reported_user_id = report.reported_user_id
            and other.status in ('submitted', 'triaged', 'investigating'))) end,
        'job', case when report.job_id is null then null else (select jsonb_build_object('id', job.id, 'title', job.title, 'status', job.status,
          'moderation_status', job.moderation_status, 'client_user_id', job.client_user_id) from public.jobs job where job.id = report.job_id) end,
        'has_message', report.message_id is not null,
        'assigned_to', public.admin_display_name(report.assigned_admin_user_id)
      ) order by report.created_at)
      from (select * from public.user_reports report where report.status = any(wanted)
        and (safe_query is null or report.id::text = safe_query or report.reported_user_id::text = safe_query or report.job_id::text = safe_query
          or report.category ilike '%' || safe_query || '%' or report.description ilike '%' || safe_query || '%')
        order by created_at limit safe_limit offset safe_offset) report), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_safety_reports(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_safety_reports(text, text, integer, integer) to authenticated;


-- F-4: suspended or deactivated accounts can be reinstated (reactivated).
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
  if p_status = 'active' and before_row.account_status not in ('suspended', 'deactivated') then
    raise exception 'Only a suspended or deactivated account can be reinstated.' using errcode = '23514';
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
  notice_title := case when p_status = 'suspended' then 'Your GoWorkora account is suspended'
    when before_row.account_status = 'deactivated' then 'Your GoWorkora account is reactivated' else 'Your GoWorkora account is active again' end;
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


-- F-4: completing an account request deactivates (not suspends) the account.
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
    update public.profiles set account_status = 'deactivated', suspended_at = null, suspended_by_user_id = null,
      suspension_reason = null, updated_at = now()
    where id = request.user_id and account_status <> 'deactivated';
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


-- F-10: the owner notice carries the optional message to the company owner.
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
          else 'We could not confirm your company details. Check the name, website and registration details, or contact support.' end
          || coalesce(E'\n\nMessage from the GoWorkora team: ' || nullif(btrim(coalesce(current_setting('workora.member_message', true), '')), ''), ''),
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


-- F-9 / F-2: Today headline for delivery and a new enquiries card.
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
    when 'enquiries' then 'support.read'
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


-- F-9: "Not verified" means the same as the Today card (not archived, unverified or pending, not demo).
create or replace function public.admin_companies_overview(
  p_query text default null,
  p_view text default 'active',
  p_limit integer default 30,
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
  safe_view text := case when p_view in ('active', 'unverified', 'duplicates', 'archived') then p_view else 'active' end;
  safe_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  safe_offset integer := greatest(coalesce(p_offset, 0), 0);
  result jsonb;
begin
  perform public.require_admin_permission('companies.read', false);
  with base as (
    select company.*, record.archived_at, record.archive_reason, record.duplicate_of_company_id,
      record.website_checked, record.website_checked_at, record.registry_number, record.registry_country,
      record.evidence_notes, record.evidence_updated_at, record.evidence_updated_by,
      public.admin_company_duplicates(company.id) as duplicates
    from public.companies company
    left join public.company_admin_records record on record.company_id = company.id
  ), filtered as (
    select * from base
    where (safe_query is null or name ilike '%' || safe_query || '%' or slug ilike '%' || safe_query || '%'
        or id::text = safe_query or owner_user_id::text = safe_query
        or exists (select 1 from public.profiles owner where owner.id = base.owner_user_id and owner.email ilike '%' || safe_query || '%'))
      and case safe_view
        when 'archived' then archived_at is not null
        when 'unverified' then archived_at is null and verification_status in ('unverified', 'pending') and not is_demo
        when 'duplicates' then archived_at is null and jsonb_array_length(duplicates) > 0
        else archived_at is null end
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'counts', (select jsonb_build_object(
      'active', count(*) filter (where archived_at is null),
      'unverified', count(*) filter (where archived_at is null and verification_status in ('unverified', 'pending') and not is_demo),
      'duplicates', count(*) filter (where archived_at is null and jsonb_array_length(duplicates) > 0),
      'archived', count(*) filter (where archived_at is not null)) from base),
    'can_manage', public.admin_has_permission('companies.manage'),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', page.id, 'name', page.name, 'slug', page.slug, 'website', page.website, 'industry', page.industry,
        'company_size', page.company_size, 'country_code', page.country_code, 'description', page.description,
        'verification_status', page.verification_status, 'created_at', page.created_at, 'is_demo', page.is_demo,
        'owner', jsonb_build_object('id', page.owner_user_id, 'name', public.admin_display_name(page.owner_user_id),
          'email', (select email from public.profiles where id = page.owner_user_id)),
        'members', coalesce((select jsonb_agg(jsonb_build_object('user_id', member.user_id, 'name', public.admin_display_name(member.user_id),
            'email', (select email from public.profiles where id = member.user_id), 'role', member.role, 'status', member.status,
            'joined_at', member.created_at) order by member.role = 'owner' desc, member.created_at)
          from public.company_members member where member.company_id = page.id), '[]'::jsonb),
        'invitations', public.admin_company_invitations(page.id),
        'jobs', (select count(*) from public.jobs where company_id = page.id),
        'contracts', (select count(*) from public.contracts where company_id = page.id),
        'linked_clients', (select count(*) from public.client_profiles where company_id = page.id),
        'duplicates', page.duplicates,
        'evidence', jsonb_build_object('website_checked', coalesce(page.website_checked, false), 'website_checked_at', page.website_checked_at,
          'registry_number', page.registry_number, 'registry_country', page.registry_country, 'notes', page.evidence_notes,
          'updated_at', page.evidence_updated_at, 'updated_by', public.admin_display_name(page.evidence_updated_by)),
        'archived_at', page.archived_at, 'archive_reason', page.archive_reason,
        'duplicate_of', case when page.duplicate_of_company_id is null then null else jsonb_build_object('id', page.duplicate_of_company_id,
          'name', (select name from public.companies where id = page.duplicate_of_company_id)) end
      ) order by page.created_at desc)
      from (select * from filtered order by created_at desc limit safe_limit offset safe_offset) page), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;


-- F-6: GoSparks credits use their own second-approver threshold.
create or replace function public.admin_issue_credit(p_user_id uuid, p_credit_type text, p_amount bigint, p_currency text, p_reason_code text, p_reason text, p_idempotency_key text, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_internal_note text DEFAULT ''::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
AS $$
declare account_id uuid; request_id uuid; ledger_id uuid;
  threshold bigint := case when p_credit_type = 'application'
    then public.trust_integer_setting('admin.gosparks_approval_threshold', 500)
    else public.trust_integer_setting('admin.credit_approval_threshold_minor', 100000) end;
  needs_approval boolean;
begin
  perform public.require_admin_permission('credits.issue', true);
  if p_amount <= 0 then raise exception 'Credit amount must be positive' using errcode = '22023'; end if;
  if p_credit_type not in ('application', 'promotional', 'client_spending', 'financial_adjustment') then
    raise exception 'Credit type is not supported' using errcode = '22023';
  end if;
  if p_credit_type = 'application' and p_amount > 2147483647 then
    raise exception 'Application credit adjustment exceeds the supported limit'
      using errcode = '22003';
  end if;
  if p_credit_type = 'application' and p_currency is not null then
    raise exception 'Application credits do not use currency' using errcode = '22023';
  end if;
  if p_credit_type <> 'application' and coalesce(p_currency, '') !~ '^[A-Z]{3}$' then
    raise exception 'Currency is required for monetary credits' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'User account was not found' using errcode = 'P0002';
  end if;
  insert into public.credit_accounts (user_id, credit_type, currency)
  values (p_user_id, p_credit_type, case when p_credit_type = 'application' then null else upper(p_currency) end)
  on conflict (user_id, credit_type, (coalesce(currency, ''))) do nothing;
  select id into account_id from public.credit_accounts
  where user_id = p_user_id and credit_type = p_credit_type
    and coalesce(currency, '') = coalesce(case when p_credit_type = 'application' then null else upper(p_currency) end, '');
  needs_approval := p_amount >= threshold;
  insert into public.credit_adjustment_requests (
    credit_account_id, direction, amount, reason_code, administrator_reason,
    internal_note, expires_at, idempotency_key, status, requested_by_user_id
  ) values (
    account_id, 'credit', p_amount, lower(trim(p_reason_code)),
    public.sanitize_admin_audit_reason(p_reason), left(coalesce(p_internal_note, ''), 10000),
    p_expires_at, p_idempotency_key, case when needs_approval then 'pending' else 'approved' end,
    auth.uid()
  ) returning id into request_id;
  if not needs_approval then ledger_id := public.post_credit_adjustment(request_id, auth.uid()); end if;
  perform public.append_admin_action(
    'credit.requested', 'credit_adjustment_requests', request_id, p_user_id,
    p_reason, null,
    jsonb_build_object('credit_type', p_credit_type, 'amount', p_amount, 'currency', p_currency),
    jsonb_build_object('approval_required', needs_approval, 'ledger_entry_id', ledger_id)
  );
  return jsonb_build_object('request_id', request_id, 'ledger_entry_id', ledger_id,
    'approval_required', needs_approval, 'balance', public.credit_account_balance(account_id));
exception when unique_violation then
  raise exception 'Duplicate credit submission was prevented' using errcode = '23505';
end;
$$;


-- Notes on enquiries.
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
  elsif p_subject_type in ('support_request', 'enquiry') then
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
  perform public.require_admin_permission('users.notes', false);
  perform public.require_admin_step_up('standard', 'note.added');
  if p_subject_type = 'user' then
    select id into related_user from public.profiles where id = p_subject_id;
    if not found then raise exception 'User not found' using errcode = 'P0002'; end if;
  elsif p_subject_type = 'support_request' then
    perform public.require_admin_permission('support.read', false);
    select user_id into related_user from public.support_requests where id = p_subject_id;
    if not found then raise exception 'Support request not found' using errcode = 'P0002'; end if;
  elsif p_subject_type = 'enquiry' then
    perform public.require_admin_permission('support.read', false);
    if not exists (select 1 from public.contact_submissions where id = p_subject_id) then
      raise exception 'Enquiry not found' using errcode = 'P0002';
    end if;
    select profile.id into related_user from public.profiles profile
    join public.contact_submissions submission on lower(submission.email) = lower(profile.email)
    where submission.id = p_subject_id limit 1;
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
    'support.replied',
    'enquiry.status', 'enquiry.replied'
  ) then 'standard' else 'sensitive' end
$$;


-- Grants for the functions redefined above (unchanged, restated).
revoke all on function public.admin_set_account_access(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_set_account_access(uuid, text, text, text) to authenticated;
revoke all on function public.admin_decide_account_request(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_decide_account_request(uuid, text, text, text) to authenticated;
revoke all on function public.admin_triage_summary() from public, anon, authenticated;
grant execute on function public.admin_triage_summary() to authenticated;
revoke all on function public.admin_companies_overview(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_companies_overview(text, text, integer, integer) to authenticated;
revoke all on function public.admin_issue_credit(uuid, text, bigint, text, text, text, text, timestamptz, text) from public, anon;
grant execute on function public.admin_issue_credit(uuid, text, bigint, text, text, text, text, timestamptz, text) to authenticated;
revoke all on function public.admin_notes_list(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.admin_notes_list(text, uuid, integer) to authenticated;
revoke all on function public.admin_add_note(text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_add_note(text, uuid, text) to authenticated;
revoke all on function public.admin_live_area_permission(text) from public, anon;
grant execute on function public.admin_live_area_permission(text) to authenticated;
revoke all on function public.admin_queue_notify() from public, anon, authenticated;
revoke all on function public.admin_action_step_up_tier(text) from public, anon, authenticated;


select public.attach_admin_view_session_guards();
