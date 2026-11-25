-- Control Centre round 2: QA pain points from docs/qa/2026-11-25-end-to-end.md.
--
-- 1. Step-up tiers. A "standard" tier accepts an authenticator code from the
--    last 30 minutes for low-risk work: reading the activity history and a
--    user's audit trail, internal notes, profile review decisions, company
--    verification evidence and retrying failed notification deliveries. Every
--    other audited action (suspend/reinstate, restrictions, credits, roles and
--    admin team, view-as, finance, settings, flags, disputes, moderation)
--    keeps the strict 10-minute window. has_recent_admin_verification() itself
--    is unchanged.
-- 2. Names instead of ids: admin_reference_labels resolves people, contracts,
--    jobs and milestones for the lists, permission by permission.
-- 3. Profile review: portfolio, full work history and education with dates,
--    "portfolio" and "work_history" change reasons, and a snapshot of the
--    profile at every decision so a resubmission shows what changed.
-- 4. Companies: owner, members, duplicate candidates, structured verification
--    evidence and a safe "archive duplicate" marker (the company row itself
--    is never changed or deleted).
-- 5. Delivery health: email and push queue counts, stalled detection, the
--    queue itself and an audited retry of failed items (new system.manage).
-- 6. My queue: support requests and disputes assigned to the caller.
--
-- Additive and re-runnable.

-- 1. Step-up tiers ---------------------------------------------------------------------

create or replace function public.has_recent_admin_verification_for(p_tier text default 'sensitive')
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin_session()
    and public.admin_mfa_verified_at() >= now() - case when p_tier = 'standard' then interval '30 minutes' else interval '10 minutes' end
    and public.admin_mfa_verified_at() <= now() + interval '1 minute'
$$;

revoke all on function public.has_recent_admin_verification_for(text) from public, anon;
grant execute on function public.has_recent_admin_verification_for(text) to authenticated;

-- Which audited action types may use the 30-minute window. Anything not
-- listed is sensitive.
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
    'delivery.retried'
  ) then 'standard' else 'sensitive' end
$$;

revoke all on function public.admin_action_step_up_tier(text) from public, anon, authenticated;

create or replace function public.require_admin_step_up(p_tier text, p_action text default 'this action')
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_recent_admin_verification_for(p_tier) then
    raise exception 'Recent administrator MFA verification is required for %',
      left(coalesce(nullif(trim(p_action), ''), 'this action'), 100)
      using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.require_admin_step_up(text, text) from public, anon, authenticated;

-- Same as before except the step-up check follows the action's tier.
create or replace function public.append_admin_action(p_action_type text, p_target_table text, p_target_record_id uuid, p_target_user_id uuid, p_reason text, p_before jsonb default null::jsonb, p_after jsonb default null::jsonb, p_metadata jsonb default '{}'::jsonb, p_correlation_id uuid default gen_random_uuid())
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  action_id uuid;
  safe_reason text;
  safe_before jsonb;
  safe_after jsonb;
  safe_metadata jsonb;
  security_event text;
begin
  perform public.require_admin_permission('audit.write', false);
  perform public.require_admin_step_up(public.admin_action_step_up_tier(p_action_type), p_action_type);

  safe_reason := public.sanitize_admin_audit_reason(trim(p_reason));
  if length(safe_reason) < 10 then
    raise exception 'An administrative reason of at least 10 characters is required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_metadata, '{}'::jsonb)) <> 'object' then
    raise exception 'Administrative metadata must be a JSON object' using errcode = '22023';
  end if;
  safe_before := public.sanitize_admin_audit_json(p_before, p_target_table);
  safe_after := public.sanitize_admin_audit_json(p_after, p_target_table);
  safe_metadata := public.sanitize_admin_audit_json(coalesce(p_metadata, '{}'::jsonb), p_target_table);

  insert into public.admin_actions (
    admin_user_id, action_type, target_table, target_record_id, target_user_id,
    reason, metadata, correlation_id, before_values, after_values
  ) values (
    auth.uid(), left(trim(p_action_type), 100), p_target_table, p_target_record_id,
    p_target_user_id, safe_reason, safe_metadata, p_correlation_id, safe_before, safe_after
  ) returning id into action_id;

  insert into public.audit_logs (
    actor_user_id, action, entity_table, entity_id, old_values, new_values,
    context, correlation_id
  ) values (
    auth.uid(), left(trim(p_action_type), 140), coalesce(p_target_table, 'platform'),
    p_target_record_id, safe_before, safe_after,
    jsonb_build_object('reason', safe_reason, 'admin_action_id', action_id) || safe_metadata,
    p_correlation_id
  );

  security_event := case
    when p_action_type = 'user.suspended' then 'admin.user_suspended'
    when p_action_type = 'user.active' then 'admin.user_reinstated'
    when p_action_type = 'platform_setting.updated' then 'admin.platform_setting_changed'
    when p_action_type like 'payment.%' then 'admin.payment_action'
    when p_action_type like 'refund.%' then 'admin.refund_decision'
    when p_action_type like 'security.%' then 'admin.security_setting_changed'
    else 'admin.high_risk_action'
  end;

  insert into public.admin_security_events (
    actor_user_id, target_user_id, event_type, outcome, reason_code, auth_aal,
    mfa_verified_at, resource_type, resource_id, context, metadata
  ) values (
    auth.uid(), p_target_user_id, security_event, 'success',
    regexp_replace(lower(left(trim(p_action_type), 100)), '[^a-z0-9._-]+', '_', 'g'),
    'aal2', public.admin_mfa_verified_at(), left(coalesce(p_target_table, 'platform'), 100),
    p_target_record_id, 'database_workflow', jsonb_build_object('admin_action_id', action_id)
  );
  return action_id;
end;
$$;

-- 2. Names instead of ids ------------------------------------------------------------------

create or replace function public.admin_reference_labels(
  p_user_ids uuid[] default '{}',
  p_contract_ids uuid[] default '{}',
  p_job_ids uuid[] default '{}',
  p_milestone_ids uuid[] default '{}'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  can_people boolean;
  can_records boolean;
begin
  if not public.is_admin_session() then
    raise exception 'Administrator permission is required' using errcode = '42501';
  end if;
  can_people := public.admin_has_permission('users.read');
  can_records := public.admin_has_permission('marketplace.read') or public.admin_has_permission('finance.read')
    or public.admin_has_permission('trust.read') or public.admin_has_permission('support.read');
  return jsonb_build_object(
    'people', case when can_people then coalesce((
      select jsonb_object_agg(profile.id, jsonb_build_object('name', public.admin_display_name(profile.id), 'email', profile.email, 'role', profile.role))
      from public.profiles profile where profile.id = any((coalesce(p_user_ids, '{}'))[1:200])
    ), '{}'::jsonb) else '{}'::jsonb end,
    'contracts', case when can_records then coalesce((
      select jsonb_object_agg(contract.id, jsonb_build_object('title', contract.title, 'status', contract.status))
      from public.contracts contract where contract.id = any((coalesce(p_contract_ids, '{}'))[1:200])
    ), '{}'::jsonb) else '{}'::jsonb end,
    'jobs', case when can_records then coalesce((
      select jsonb_object_agg(job.id, jsonb_build_object('title', job.title, 'status', job.status))
      from public.jobs job where job.id = any((coalesce(p_job_ids, '{}'))[1:200])
    ), '{}'::jsonb) else '{}'::jsonb end,
    'milestones', case when can_records then coalesce((
      select jsonb_object_agg(milestone.id, jsonb_build_object('title', milestone.title, 'contract_id', milestone.contract_id))
      from public.milestones milestone where milestone.id = any((coalesce(p_milestone_ids, '{}'))[1:200])
    ), '{}'::jsonb) else '{}'::jsonb end
  );
end;
$$;

revoke all on function public.admin_reference_labels(uuid[], uuid[], uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.admin_reference_labels(uuid[], uuid[], uuid[], uuid[]) to authenticated;

-- 3. Profile review ------------------------------------------------------------------------

create table if not exists public.profile_review_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  decision text not null check (decision in ('approved', 'changes_requested', 'rejected')),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  reviewer_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists profile_review_snapshots_user_idx on public.profile_review_snapshots (user_id, created_at desc);
alter table public.profile_review_snapshots enable row level security;
alter table public.profile_review_snapshots force row level security;
revoke all on public.profile_review_snapshots from public, anon, authenticated;
grant all on public.profile_review_snapshots to service_role;
comment on table public.profile_review_snapshots is
  'What a profile looked like when an administrator decided on it, so a resubmission can show what changed. Written only by admin_review_profile.';

-- Everything a reviewer looks at, flattened into comparable values.
create or replace function public.profile_review_snapshot(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'name', trim(profile.first_name || ' ' || profile.last_name),
    'display_name', nullif(profile.display_name, ''),
    'photo', profile.avatar_path,
    'location', nullif(concat_ws(', ', profile.city, profile.country_code), ''),
    'timezone', profile.timezone,
    'title', freelancer.professional_title,
    'bio', freelancer.bio,
    'category', freelancer.primary_category,
    'specialties', to_jsonb(freelancer.specialties),
    'experience_level', freelancer.experience_level,
    'years_experience', freelancer.years_experience,
    'hourly_rate', case when freelancer.hourly_rate_minor is not null then freelancer.currency || ' ' || to_char(freelancer.hourly_rate_minor / 100.0, 'FM999,990.00') end,
    'weekly_hours', freelancer.weekly_capacity_hours,
    'certifications', to_jsonb(freelancer.certifications),
    'links', nullif(jsonb_strip_nulls(jsonb_build_object('linkedin', freelancer.linkedin_url, 'website', freelancer.website_url, 'github', freelancer.github_url, 'behance', freelancer.behance_url)), '{}'::jsonb),
    'skills', case when freelancer.user_id is not null then coalesce((select jsonb_agg(skill.name order by skill.name) from public.freelancer_skills link join public.skills skill on skill.id = link.skill_id where link.freelancer_user_id = p_user_id), '[]'::jsonb) end,
    'languages', case when freelancer.user_id is not null then coalesce((select jsonb_agg(language.language_name || ' (' || language.proficiency_level || ')' order by language.language_name) from public.freelancer_languages language where language.freelancer_user_id = p_user_id), '[]'::jsonb) end,
    'work_history', case when freelancer.user_id is not null then coalesce((select jsonb_agg(work.job_title || ' at ' || work.company_name || ' (' || to_char(work.start_date, 'Mon YYYY') || ' – ' || case when work.currently_working or work.end_date is null then 'Present' else to_char(work.end_date, 'Mon YYYY') end || ')' order by work.start_date desc) from public.work_experience work where work.freelancer_user_id = p_user_id), '[]'::jsonb) end,
    'education', case when freelancer.user_id is not null then coalesce((select jsonb_agg(concat_ws(', ', item.qualification, item.field_of_study, item.institution) || coalesce(' (' || item.end_year || ')', '') order by item.end_year desc nulls last) from public.education item where item.freelancer_user_id = p_user_id), '[]'::jsonb) end,
    'portfolio', case when freelancer.user_id is not null then coalesce((select jsonb_agg(item.title || coalesce(' — ' || nullif(item.project_url, ''), '') order by item.display_order, item.created_at) from public.portfolio_items item where item.freelancer_user_id = p_user_id), '[]'::jsonb) end,
    'job_title', client.job_title,
    'company', company.name,
    'company_website', company.website,
    'company_description', company.description,
    'hiring_categories', to_jsonb(client.hiring_categories)
  ))
  from public.profiles profile
  left join public.freelancer_profiles freelancer on freelancer.user_id = profile.id
  left join public.client_profiles client on client.user_id = profile.id
  left join public.companies company on company.id = client.company_id
  where profile.id = p_user_id
$$;

revoke all on function public.profile_review_snapshot(uuid) from public, anon, authenticated;

-- Reviewer-only access to portfolio images (avatars already have this).
drop policy if exists workora_portfolio_assets_reviewer_select on storage.objects;
create policy workora_portfolio_assets_reviewer_select on storage.objects
for select to authenticated
using (bucket_id = 'portfolio-assets' and public.admin_has_permission('users.review'));

create or replace function public.admin_profile_review_extras(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  last_snapshot public.profile_review_snapshots%rowtype;
begin
  perform public.require_admin_permission('users.review', false);
  if not exists (select 1 from public.profiles where id = p_user_id and role in ('client', 'freelancer')) then
    return null;
  end if;
  select * into last_snapshot from public.profile_review_snapshots where user_id = p_user_id order by created_at desc limit 1;
  return jsonb_build_object(
    'portfolio', coalesce((select jsonb_agg(jsonb_build_object(
        'id', item.id, 'title', item.title, 'description', item.description, 'project_url', item.project_url,
        'image_path', item.image_path, 'is_published', item.is_published) order by item.display_order, item.created_at)
      from public.portfolio_items item where item.freelancer_user_id = p_user_id), '[]'::jsonb),
    'work_history', coalesce((select jsonb_agg(jsonb_build_object(
        'title', work.job_title, 'company', work.company_name, 'start_date', work.start_date, 'end_date', work.end_date,
        'current', work.currently_working, 'description', work.description) order by work.currently_working desc, work.start_date desc)
      from public.work_experience work where work.freelancer_user_id = p_user_id), '[]'::jsonb),
    'education', coalesce((select jsonb_agg(jsonb_build_object(
        'institution', item.institution, 'qualification', item.qualification, 'field_of_study', item.field_of_study,
        'start_year', item.start_year, 'end_year', item.end_year) order by item.end_year desc nulls first)
      from public.education item where item.freelancer_user_id = p_user_id), '[]'::jsonb),
    'public_slug', (select profile_slug from public.freelancer_profiles where user_id = p_user_id),
    'current_snapshot', public.profile_review_snapshot(p_user_id),
    'last_snapshot', case when last_snapshot.id is null then null else jsonb_build_object(
      'created_at', last_snapshot.created_at, 'decision', last_snapshot.decision,
      'reviewer', public.admin_display_name(last_snapshot.reviewer_user_id), 'snapshot', last_snapshot.snapshot) end
  );
end;
$$;

revoke all on function public.admin_profile_review_extras(uuid) from public, anon, authenticated;
grant execute on function public.admin_profile_review_extras(uuid) to authenticated;

-- Review decisions: 30-minute step-up, Portfolio and Work history change
-- reasons, and a snapshot of the profile at every decision.
create or replace function public.admin_review_profile(p_user_id uuid, p_decision text, p_reasons text[] DEFAULT '{}'::text[], p_note text DEFAULT ''::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
AS $$
declare
  profile_record public.profiles%rowtype;
  decision text := lower(trim(coalesce(p_decision, '')));
  next_status text;
  reasons text[] := coalesce(p_reasons, '{}');
  clean_note text := left(trim(coalesce(p_note, '')), 2000);
  allowed_reasons text[];
  audit_reason text;
  notification_title text;
  notification_body text;
  notification_url text;
begin
  perform public.require_admin_permission('users.review', false);
  perform public.require_admin_step_up('standard', 'profile review decision');

  next_status := case decision
    when 'approve' then 'approved'
    when 'request_changes' then 'changes_requested'
    when 'reject' then 'rejected'
    else null end;
  if next_status is null then
    raise exception 'Choose approve, request changes or reject' using errcode = '22023';
  end if;

  select * into profile_record from public.profiles where id = p_user_id for update;
  if not found or profile_record.role not in ('client', 'freelancer') then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;
  if profile_record.profile_review_status = 'draft' then
    raise exception 'This profile has not been submitted for review yet' using errcode = '22023';
  end if;
  if profile_record.profile_review_status = next_status then
    raise exception 'This profile already has that review decision' using errcode = '22023';
  end if;

  allowed_reasons := case decision
    when 'request_changes' then array['photo', 'bio', 'title', 'skills', 'rate', 'portfolio', 'work_history', 'contact_details', 'category_oversupplied', 'other']
    when 'reject' then array['incomplete', 'misleading', 'duplicate_account', 'prohibited_services', 'category_oversupplied', 'other']
    else array[]::text[] end;
  if decision = 'approve' then
    reasons := '{}';
  else
    select coalesce(array_agg(distinct reason order by reason), '{}') into reasons from unnest(reasons) reason;
    if cardinality(reasons) = 0 then
      raise exception 'Choose at least one reason' using errcode = '22023';
    end if;
    if not reasons <@ allowed_reasons then
      raise exception 'One of the selected reasons is not available for this decision' using errcode = '22023';
    end if;
    if (decision = 'reject' or 'other' = any(reasons)) and length(clean_note) < 10 then
      raise exception 'Add a note of at least 10 characters for the member' using errcode = '22023';
    end if;
  end if;

  perform set_config('workora.allow_profile_review', 'on', true);
  update public.profiles
  set profile_review_status = next_status,
      profile_reviewed_at = now(),
      profile_reviewed_by_user_id = auth.uid(),
      profile_review_reasons = reasons,
      profile_review_note = case when decision = 'approve' then '' else clean_note end,
      updated_at = now()
  where id = p_user_id;
  insert into public.profile_review_events (user_id, actor_user_id, event_type, from_status, to_status, reasons, note)
  values (p_user_id, auth.uid(), case decision when 'approve' then 'approved' when 'reject' then 'rejected' else 'changes_requested' end,
    profile_record.profile_review_status, next_status, reasons, clean_note);
  perform set_config('workora.allow_profile_review', 'off', true);
  insert into public.profile_review_snapshots (user_id, decision, snapshot, reviewer_user_id)
  values (p_user_id, next_status, coalesce(public.profile_review_snapshot(p_user_id), '{}'::jsonb), auth.uid());

  audit_reason := 'Profile review decision: ' || replace(next_status, '_', ' ')
    || case when cardinality(reasons) > 0 then ' (' || array_to_string(reasons, ', ') || ')' else '' end
    || case when clean_note <> '' then '. ' || clean_note else '' end;
  perform public.append_admin_action(
    'profile.review_' || next_status, 'profiles', p_user_id, p_user_id, audit_reason,
    jsonb_build_object('profile_review_status', profile_record.profile_review_status),
    jsonb_build_object('profile_review_status', next_status, 'reasons', to_jsonb(reasons)),
    jsonb_build_object('role', profile_record.role)
  );

  notification_title := case next_status
    when 'approved' then 'Your profile is approved'
    when 'changes_requested' then 'Changes needed on your profile'
    else 'Your profile was not approved' end;
  notification_body := case next_status
    when 'approved' then 'You now have full access to GoWorkora.'
    when 'changes_requested' then 'Review the requested changes, update your profile and resubmit it.'
    else 'Contact GoWorkora support if you have questions about this decision.' end;
  notification_url := case next_status
    when 'changes_requested' then '#onboarding/' || profile_record.role
    else '#dashboard/' || profile_record.role end;
  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (p_user_id, 'profile_approval_' || next_status, notification_title, notification_body, notification_url,
    jsonb_build_object('profile_review_status', next_status, 'reasons', to_jsonb(reasons)));

  return jsonb_build_object('user_id', p_user_id, 'status', next_status, 'reasons', to_jsonb(reasons));
end;
$$;

revoke all on function public.admin_review_profile(uuid, text, text[], text) from public, anon;
grant execute on function public.admin_review_profile(uuid, text, text[], text) to authenticated;

-- Notes, the activity history and a user's audit trail use the standard tier.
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

revoke all on function public.admin_add_note(text, uuid, text) from public, anon;
grant execute on function public.admin_add_note(text, uuid, text) to authenticated;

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
  perform public.require_admin_permission('audit.read', false);
  perform public.require_admin_step_up('standard', 'activity history');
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

revoke all on function public.admin_activity_feed(text, text, uuid, integer, integer) from public, anon;
grant execute on function public.admin_activity_feed(text, text, uuid, integer, integer) to authenticated;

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
  audit_open := can_audit and public.has_recent_admin_verification_for('standard');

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

revoke all on function public.admin_user_360(uuid) from public, anon;
grant execute on function public.admin_user_360(uuid) to authenticated;

-- 4. Companies -------------------------------------------------------------------------------

create table if not exists public.company_admin_records (
  company_id uuid primary key references public.companies(id) on delete cascade,
  website_checked boolean not null default false,
  website_checked_at timestamptz,
  registry_number text check (registry_number is null or length(registry_number) <= 80),
  registry_country text check (registry_country is null or registry_country ~ '^[A-Z]{2}$'),
  evidence_notes text check (evidence_notes is null or length(evidence_notes) <= 2000),
  evidence_updated_at timestamptz,
  evidence_updated_by uuid references auth.users(id) on delete set null,
  archived_at timestamptz,
  archived_by uuid references auth.users(id) on delete set null,
  archive_reason text check (archive_reason is null or length(archive_reason) <= 1000),
  duplicate_of_company_id uuid references public.companies(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.company_admin_records enable row level security;
alter table public.company_admin_records force row level security;
revoke all on public.company_admin_records from public, anon, authenticated;
grant all on public.company_admin_records to service_role;
comment on table public.company_admin_records is
  'Administrator-only company verification evidence and duplicate archive markers. The companies row itself is never changed by an archive.';

-- Letters and digits only, lower case: "Harbourline Studio Ltd." -> "harbourlinestudioltd".
create or replace function public.company_name_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '', 'g'), '')
$$;

revoke all on function public.company_name_key(text) from public, anon, authenticated;

-- Other non-archived companies with the same name key, the same slug stem or
-- the same owner.
create or replace function public.admin_company_duplicates(p_company_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', other.id, 'name', other.name,
      'reason', case when other.owner_user_id = company.owner_user_id then 'same owner'
        when public.company_name_key(other.name) = public.company_name_key(company.name) then 'same name'
        else 'similar web address' end) order by other.created_at), '[]'::jsonb)
  from public.companies company
  join public.companies other on other.id <> company.id
    and (other.owner_user_id = company.owner_user_id
      or public.company_name_key(other.name) = public.company_name_key(company.name)
      or regexp_replace(other.slug, '-[a-z0-9]{1,8}$', '') = regexp_replace(company.slug, '-[a-z0-9]{1,8}$', ''))
  left join public.company_admin_records record on record.company_id = other.id
  where company.id = p_company_id and record.archived_at is null
$$;

revoke all on function public.admin_company_duplicates(uuid) from public, anon, authenticated;

-- Pending invitations, when a company_invitations table with a company_id
-- column exists (another workstream adds it). Empty otherwise.
create or replace function public.admin_company_invitations(p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if to_regclass('public.company_invitations') is null or not exists (
    select 1 from information_schema.columns where table_schema = 'public' and table_name = 'company_invitations' and column_name = 'company_id'
  ) then
    return '[]'::jsonb;
  end if;
  execute 'select coalesce(jsonb_agg(to_jsonb(invite) - ''token'' - ''token_hash'' - ''code''), ''[]''::jsonb) from public.company_invitations invite where invite.company_id = $1'
    into result using p_company_id;
  return coalesce(result, '[]'::jsonb);
exception when others then
  return '[]'::jsonb;
end;
$$;

revoke all on function public.admin_company_invitations(uuid) from public, anon, authenticated;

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
        when 'unverified' then archived_at is null and verification_status <> 'verified'
        when 'duplicates' then archived_at is null and jsonb_array_length(duplicates) > 0
        else archived_at is null end
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'counts', (select jsonb_build_object(
      'active', count(*) filter (where archived_at is null),
      'unverified', count(*) filter (where archived_at is null and verification_status <> 'verified'),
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

revoke all on function public.admin_companies_overview(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_companies_overview(text, text, integer, integer) to authenticated;

create or replace function public.admin_save_company_evidence(
  p_company_id uuid,
  p_website_checked boolean,
  p_registry_number text,
  p_registry_country text,
  p_notes text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_record jsonb;
  clean_number text := nullif(btrim(regexp_replace(coalesce(p_registry_number, ''), '\s+', ' ', 'g')), '');
  clean_country text := nullif(upper(btrim(coalesce(p_registry_country, ''))), '');
  clean_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  perform public.require_admin_permission('companies.manage', false);
  perform public.require_admin_step_up('standard', 'company.evidence_saved');
  if not exists (select 1 from public.companies where id = p_company_id) then
    raise exception 'Company not found' using errcode = 'P0002';
  end if;
  if clean_number is not null and length(clean_number) > 80 then
    raise exception 'Keep the registry number under 80 characters.' using errcode = '22023';
  end if;
  if clean_country is not null and clean_country !~ '^[A-Z]{2}$' then
    raise exception 'Use a two-letter country code for the registry, for example NZ.' using errcode = '22023';
  end if;
  if clean_notes is not null and length(clean_notes) > 2000 then
    raise exception 'Keep the evidence notes under 2,000 characters.' using errcode = '22023';
  end if;
  select to_jsonb(record) - 'created_at' - 'updated_at' into before_record from public.company_admin_records record where company_id = p_company_id;
  insert into public.company_admin_records (company_id, website_checked, website_checked_at, registry_number, registry_country,
    evidence_notes, evidence_updated_at, evidence_updated_by)
  values (p_company_id, coalesce(p_website_checked, false), case when p_website_checked then now() end, clean_number, clean_country,
    clean_notes, now(), auth.uid())
  on conflict (company_id) do update set
    website_checked = excluded.website_checked,
    website_checked_at = case when excluded.website_checked and not public.company_admin_records.website_checked then now()
      when excluded.website_checked then public.company_admin_records.website_checked_at else null end,
    registry_number = excluded.registry_number, registry_country = excluded.registry_country,
    evidence_notes = excluded.evidence_notes, evidence_updated_at = now(), evidence_updated_by = auth.uid(), updated_at = now();
  perform public.append_admin_action(
    'company.evidence_saved', 'companies', p_company_id, (select owner_user_id from public.companies where id = p_company_id),
    p_reason, before_record,
    jsonb_build_object('website_checked', coalesce(p_website_checked, false), 'registry_number', clean_number, 'registry_country', clean_country),
    '{}'::jsonb
  );
  return jsonb_build_object('company_id', p_company_id, 'saved', true);
end;
$$;

revoke all on function public.admin_save_company_evidence(uuid, boolean, text, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_save_company_evidence(uuid, boolean, text, text, text, text) to authenticated;

-- Marks a company as an archived duplicate of another. Only allowed when it
-- really is a duplicate candidate and nothing depends on it (no jobs,
-- contracts or client profiles point at it). The companies row is untouched;
-- restoring removes the marker.
create or replace function public.admin_archive_company(p_company_id uuid, p_keep_company_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.companies%rowtype;
begin
  perform public.require_admin_permission('companies.manage', true);
  select * into target from public.companies where id = p_company_id;
  if not found then raise exception 'Company not found' using errcode = 'P0002'; end if;
  if p_keep_company_id is null or p_keep_company_id = p_company_id then
    raise exception 'Choose the company to keep.' using errcode = '22023';
  end if;
  if exists (select 1 from public.company_admin_records where company_id = p_company_id and archived_at is not null) then
    raise exception 'This company is already archived.' using errcode = '23514';
  end if;
  if not exists (select 1 from jsonb_array_elements(public.admin_company_duplicates(p_company_id)) candidate where (candidate ->> 'id')::uuid = p_keep_company_id) then
    raise exception 'Only a likely duplicate (same owner, name or web address) can be archived against that company.' using errcode = '23514';
  end if;
  if exists (select 1 from public.jobs where company_id = p_company_id)
    or exists (select 1 from public.contracts where company_id = p_company_id)
    or exists (select 1 from public.client_profiles where company_id = p_company_id) then
    raise exception 'This company is in use by jobs, contracts or a client profile, so it cannot be archived.' using errcode = '23514';
  end if;
  insert into public.company_admin_records (company_id, archived_at, archived_by, archive_reason, duplicate_of_company_id)
  values (p_company_id, now(), auth.uid(), left(btrim(p_reason), 1000), p_keep_company_id)
  on conflict (company_id) do update set archived_at = now(), archived_by = auth.uid(),
    archive_reason = left(btrim(p_reason), 1000), duplicate_of_company_id = p_keep_company_id, updated_at = now();
  perform public.append_admin_action(
    'company.archived', 'companies', p_company_id, target.owner_user_id, p_reason,
    null, jsonb_build_object('duplicate_of_company_id', p_keep_company_id), jsonb_build_object('name', target.name)
  );
  return jsonb_build_object('company_id', p_company_id, 'archived', true);
end;
$$;

revoke all on function public.admin_archive_company(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_archive_company(uuid, uuid, text) to authenticated;

create or replace function public.admin_restore_company(p_company_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('companies.manage', true);
  if not exists (select 1 from public.company_admin_records where company_id = p_company_id and archived_at is not null) then
    raise exception 'This company is not archived.' using errcode = '23514';
  end if;
  update public.company_admin_records set archived_at = null, archived_by = null, archive_reason = null,
    duplicate_of_company_id = null, updated_at = now()
  where company_id = p_company_id;
  perform public.append_admin_action('company.restored', 'companies', p_company_id,
    (select owner_user_id from public.companies where id = p_company_id), p_reason, null, null, '{}'::jsonb);
  return jsonb_build_object('company_id', p_company_id, 'archived', false);
end;
$$;

revoke all on function public.admin_restore_company(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_restore_company(uuid, text) to authenticated;

-- 5. Delivery health ---------------------------------------------------------------------------

insert into public.admin_permissions (permission_key, description, risk_level, area, label, sort_order, custom_role_grantable)
values ('system.manage', 'Retry email and push notifications that failed to send.', 'standard', 'System', 'Retry failed notifications', 141, true)
on conflict (permission_key) do update
set description = excluded.description, risk_level = excluded.risk_level, area = excluded.area,
  label = excluded.label, sort_order = excluded.sort_order;

insert into public.admin_role_permissions (role_key, permission_key)
select role_key, 'system.manage' from public.admin_roles where role_key in ('super_admin', 'operations_admin')
on conflict do nothing;

create or replace function public.admin_delivery_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  email jsonb;
  push jsonb;
begin
  perform public.require_admin_permission('system.read', false);
  select jsonb_build_object(
    'pending', count(*) filter (where status = 'pending'),
    'processing', count(*) filter (where status = 'processing'),
    'failed', count(*) filter (where status = 'failed'),
    'suppressed', count(*) filter (where status = 'suppressed'),
    'delivered_24h', count(*) filter (where status = 'delivered' and delivered_at > now() - interval '24 hours'),
    'oldest_pending_at', min(created_at) filter (where status in ('pending', 'processing')),
    'last_delivered_at', max(delivered_at)
  ) into email from public.notification_email_queue;
  select jsonb_build_object(
    'pending', count(*) filter (where status = 'pending'),
    'processing', count(*) filter (where status = 'processing'),
    'failed', count(*) filter (where status = 'failed'),
    'suppressed', count(*) filter (where status = 'suppressed'),
    'delivered_24h', count(*) filter (where status = 'delivered' and delivered_at > now() - interval '24 hours'),
    'oldest_pending_at', min(created_at) filter (where status in ('pending', 'processing')),
    'last_delivered_at', max(delivered_at)
  ) into push from public.notification_push_queue;
  -- Stalled: something has waited over 30 minutes and nothing was delivered
  -- in the last 30 minutes.
  email := email || jsonb_build_object('stalled',
    coalesce((email ->> 'oldest_pending_at')::timestamptz < now() - interval '30 minutes', false)
    and coalesce((email ->> 'last_delivered_at')::timestamptz < now() - interval '30 minutes', true));
  push := push || jsonb_build_object('stalled',
    coalesce((push ->> 'oldest_pending_at')::timestamptz < now() - interval '30 minutes', false)
    and coalesce((push ->> 'last_delivered_at')::timestamptz < now() - interval '30 minutes', true));
  return jsonb_build_object('email', email, 'push', push, 'checked_at', now(),
    'can_retry', public.admin_has_permission('system.manage'));
end;
$$;

revoke all on function public.admin_delivery_health() from public, anon, authenticated;
grant execute on function public.admin_delivery_health() to authenticated;

create or replace function public.admin_delivery_queue(
  p_channel text default 'email',
  p_status text default null,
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
  safe_status text := case when p_status in ('pending', 'processing', 'delivered', 'failed', 'suppressed') then p_status else null end;
  safe_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  safe_offset integer := greatest(coalesce(p_offset, 0), 0);
  show_people boolean;
  result jsonb;
begin
  perform public.require_admin_permission('system.read', false);
  show_people := public.admin_has_permission('users.read');
  if p_channel = 'push' then
    select jsonb_build_object(
      'total', (select count(*) from public.notification_push_queue where safe_status is null or status = safe_status),
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'id', item.id, 'user_id', case when show_people then item.user_id end,
          'recipient', case when show_people then public.admin_display_name(item.user_id) end,
          'kind', coalesce(item.payload ->> 'type', 'push'), 'title', left(coalesce(item.payload ->> 'title', ''), 180),
          'status', item.status, 'attempts', item.attempts, 'last_error', left(item.last_error, 300),
          'available_at', item.available_at, 'created_at', item.created_at, 'delivered_at', item.delivered_at
        ) order by item.created_at desc)
        from (select * from public.notification_push_queue where safe_status is null or status = safe_status
          order by created_at desc limit safe_limit offset safe_offset) item), '[]'::jsonb)
    ) into result;
  else
    select jsonb_build_object(
      'total', (select count(*) from public.notification_email_queue where safe_status is null or status = safe_status),
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'id', item.id, 'user_id', case when show_people then item.user_id end,
          'recipient', case when show_people then public.admin_display_name(item.user_id) end,
          'kind', item.notification_type, 'title', left(coalesce(item.template_data ->> 'title', ''), 180),
          'status', item.status, 'attempts', item.attempts, 'last_error', left(item.last_error, 300),
          'available_at', item.available_at, 'created_at', item.created_at, 'delivered_at', item.delivered_at
        ) order by item.created_at desc)
        from (select * from public.notification_email_queue where safe_status is null or status = safe_status
          order by created_at desc limit safe_limit offset safe_offset) item), '[]'::jsonb)
    ) into result;
  end if;
  return result || jsonb_build_object('channel', case when p_channel = 'push' then 'push' else 'email' end, 'status', safe_status);
end;
$$;

revoke all on function public.admin_delivery_queue(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_delivery_queue(text, text, integer, integer) to authenticated;

-- Puts failed items back in the queue (status pending, available now,
-- attempts reset). Only failed items are touched.
create or replace function public.admin_retry_deliveries(p_channel text, p_ids uuid[], p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  retried integer;
begin
  perform public.require_admin_permission('system.manage', false);
  perform public.require_admin_step_up('standard', 'delivery.retried');
  if p_channel not in ('email', 'push') then
    raise exception 'Choose email or push.' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_ids), 0) = 0 or cardinality(p_ids) > 200 then
    raise exception 'Choose between 1 and 200 items to retry.' using errcode = '22023';
  end if;
  if p_channel = 'email' then
    update public.notification_email_queue set status = 'pending', attempts = 0, available_at = now(), updated_at = now()
    where id = any(p_ids) and status = 'failed';
  else
    update public.notification_push_queue set status = 'pending', attempts = 0, available_at = now(), updated_at = now()
    where id = any(p_ids) and status = 'failed';
  end if;
  get diagnostics retried = row_count;
  if retried = 0 then
    raise exception 'None of the chosen items had failed, so nothing was retried.' using errcode = '23514';
  end if;
  perform public.append_admin_action('delivery.retried', case when p_channel = 'email' then 'notification_email_queue' else 'notification_push_queue' end,
    null, null, p_reason, null, jsonb_build_object('retried', retried), jsonb_build_object('channel', p_channel, 'requested', cardinality(p_ids)));
  return jsonb_build_object('retried', retried);
end;
$$;

revoke all on function public.admin_retry_deliveries(text, uuid[], text) from public, anon, authenticated;
grant execute on function public.admin_retry_deliveries(text, uuid[], text) to authenticated;

-- 6. My queue ---------------------------------------------------------------------------------

create or replace function public.admin_my_queue()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('overview.read', false);
  return jsonb_build_object(
    'support', case when public.admin_has_permission('support.read') then coalesce((
      select jsonb_agg(jsonb_build_object('id', request.id, 'title', request.subject,
        'subtitle', request.reference_code || ' · ' || replace(request.status, '_', ' '),
        'since', request.created_at, 'overdue', request.service_deadline_at < now()) order by request.service_deadline_at nulls last)
      from public.support_requests request
      where request.assigned_admin_user_id = auth.uid() and request.status not in ('resolved', 'closed')), '[]'::jsonb) end,
    'disputes', case when public.admin_has_permission('trust.read') then coalesce((
      select jsonb_agg(jsonb_build_object('id', dispute.id, 'title', coalesce(contract.title, 'Contract dispute'),
        'subtitle', replace(dispute.status, '_', ' '), 'since', dispute.created_at,
        'overdue', dispute.created_at < now() - interval '5 days') order by dispute.created_at)
      from public.disputes dispute left join public.contracts contract on contract.id = dispute.contract_id
      where dispute.assigned_admin_user_id = auth.uid()
        and dispute.status in ('opened', 'awaiting_client', 'awaiting_freelancer', 'under_review')), '[]'::jsonb) end
  );
end;
$$;

revoke all on function public.admin_my_queue() from public, anon, authenticated;
grant execute on function public.admin_my_queue() to authenticated;

select public.attach_admin_view_session_guards();
