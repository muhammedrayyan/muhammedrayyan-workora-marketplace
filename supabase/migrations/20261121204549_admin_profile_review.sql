-- Administrator approvals queue: automatic checks, decisions with reasons,
-- history, audit log entries and member notifications.

create or replace function public.profile_review_checks(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  profile_record public.profiles%rowtype;
  freelancer_record public.freelancer_profiles%rowtype;
  gaps text[];
  total_checks integer;
  normalized_name text;
  email_domain text;
  duplicate_names integer := 0;
  shared_domain integer := 0;
begin
  if not public.admin_has_permission('users.read') then
    raise exception 'Administrator permission is required' using errcode = '42501';
  end if;
  select * into profile_record from public.profiles where id = p_user_id;
  if not found then return null; end if;
  select * into freelancer_record from public.freelancer_profiles where user_id = p_user_id;

  gaps := public.profile_submission_gaps(p_user_id);
  total_checks := case profile_record.role when 'freelancer' then 17 else 11 end;

  normalized_name := lower(trim(regexp_replace(
    coalesce(nullif(trim(profile_record.first_name || ' ' || profile_record.last_name), ''),
      nullif(profile_record.display_name, ''), profile_record.full_name), '\s+', ' ', 'g')));
  if length(normalized_name) >= 3 then
    select count(*) into duplicate_names
    from public.profiles other
    where other.id <> p_user_id
      and not other.is_demo
      and lower(trim(regexp_replace(
        coalesce(nullif(trim(other.first_name || ' ' || other.last_name), ''),
          nullif(other.display_name, ''), other.full_name), '\s+', ' ', 'g'))) = normalized_name;
  end if;

  email_domain := lower(split_part(profile_record.email, '@', 2));
  if email_domain <> '' and email_domain not in (
    'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com',
    'icloud.com', 'me.com', 'proton.me', 'protonmail.com', 'aol.com', 'gmx.com', 'mail.com'
  ) then
    select count(*) into shared_domain
    from public.profiles other
    where other.id <> p_user_id
      and not other.is_demo
      and other.role in ('client', 'freelancer')
      and lower(split_part(other.email, '@', 2)) = email_domain;
  end if;

  return jsonb_build_object(
    'missing', to_jsonb(gaps),
    'completeness', greatest(0, round(100.0 * (total_checks - cardinality(gaps)) / total_checks))::int,
    'missing_photo', profile_record.avatar_path is null,
    'contact_details', coalesce(public.text_contains_contact_details(freelancer_record.bio), false)
      or coalesce(public.text_contains_contact_details(freelancer_record.professional_title), false),
    'duplicate_name_count', duplicate_names,
    'same_email_domain_count', shared_domain,
    'email_domain', email_domain
  );
end;
$$;

revoke all on function public.profile_review_checks(uuid) from public, anon;
grant execute on function public.profile_review_checks(uuid) to authenticated, service_role;

create or replace function public.admin_profile_review_queue(
  p_status text default 'pending',
  p_role text default null,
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
  normalized_status text := coalesce(nullif(trim(p_status), ''), 'pending');
  normalized_role text := nullif(trim(coalesce(p_role, '')), '');
begin
  perform public.require_admin_permission('users.review', false);
  if normalized_status not in ('pending', 'changes_requested', 'rejected', 'approved') then
    raise exception 'Choose a valid review status' using errcode = '22023';
  end if;
  if normalized_role is not null and normalized_role not in ('client', 'freelancer') then
    raise exception 'Choose a valid account type' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'counts', (
      select jsonb_object_agg(status_key, (
        select count(*) from public.profiles profile
        where profile.role in ('client', 'freelancer')
          and profile.profile_review_status = status_key
          and (normalized_role is null or profile.role = normalized_role)
      ))
      from unnest(array['pending', 'changes_requested', 'rejected', 'approved']) as status_key
    ),
    'total', (
      select count(*) from public.profiles profile
      where profile.role in ('client', 'freelancer')
        and profile.profile_review_status = normalized_status
        and (normalized_role is null or profile.role = normalized_role)
    ),
    'rows', coalesce((
      select jsonb_agg(row_data order by sort_key, user_id)
      from (
        select profile.id as user_id,
          coalesce(profile.profile_review_submitted_at, profile.created_at) as sort_key,
          jsonb_build_object(
            'user_id', profile.id,
            'display_name', coalesce(nullif(trim(profile.first_name || ' ' || profile.last_name), ''), nullif(profile.display_name, ''), profile.full_name),
            'email', profile.email,
            'role', profile.role,
            'status', profile.profile_review_status,
            'submitted_at', profile.profile_review_submitted_at,
            'reviewed_at', profile.profile_reviewed_at,
            'created_at', profile.created_at,
            'country_code', profile.country_code,
            'is_demo', profile.is_demo,
            'headline', case profile.role
              when 'freelancer' then (select freelancer.professional_title from public.freelancer_profiles freelancer where freelancer.user_id = profile.id)
              else coalesce((select company.name from public.client_profiles client join public.companies company on company.id = client.company_id where client.user_id = profile.id and not client.independent_client), 'Individual client')
            end,
            'checks', public.profile_review_checks(profile.id)
          ) as row_data
        from public.profiles profile
        where profile.role in ('client', 'freelancer')
          and profile.profile_review_status = normalized_status
          and (normalized_role is null or profile.role = normalized_role)
        order by coalesce(profile.profile_review_submitted_at, profile.created_at), profile.id
        limit least(greatest(coalesce(p_limit, 30), 1), 100)
        offset greatest(coalesce(p_offset, 0), 0)
      ) page
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_profile_review_queue(text, text, integer, integer) from public, anon;
grant execute on function public.admin_profile_review_queue(text, text, integer, integer) to authenticated, service_role;

create or replace function public.admin_profile_review_detail(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  profile_record public.profiles%rowtype;
begin
  perform public.require_admin_permission('users.review', false);
  select * into profile_record from public.profiles where id = p_user_id and role in ('client', 'freelancer');
  if not found then return null; end if;

  return jsonb_build_object(
    'profile', jsonb_build_object(
      'id', profile_record.id, 'email', profile_record.email, 'role', profile_record.role,
      'first_name', profile_record.first_name, 'last_name', profile_record.last_name,
      'display_name', profile_record.display_name, 'full_name', profile_record.full_name,
      'country_code', profile_record.country_code, 'city', profile_record.city,
      'timezone', profile_record.timezone, 'avatar_path', profile_record.avatar_path,
      'phone_added', profile_record.phone is not null,
      'account_status', profile_record.account_status, 'is_demo', profile_record.is_demo,
      'created_at', profile_record.created_at,
      'review_status', profile_record.profile_review_status,
      'submitted_at', profile_record.profile_review_submitted_at,
      'reviewed_at', profile_record.profile_reviewed_at,
      'review_reasons', to_jsonb(profile_record.profile_review_reasons),
      'review_note', profile_record.profile_review_note
    ),
    'freelancer', (
      select jsonb_build_object(
        'professional_title', freelancer.professional_title, 'bio', freelancer.bio,
        'primary_category', freelancer.primary_category, 'specialties', to_jsonb(freelancer.specialties),
        'experience_level', freelancer.experience_level, 'years_experience', freelancer.years_experience,
        'hourly_rate_minor', freelancer.hourly_rate_minor, 'currency', freelancer.currency,
        'weekly_capacity_hours', freelancer.weekly_capacity_hours, 'minimum_project_minor', freelancer.minimum_project_minor,
        'profile_slug', freelancer.profile_slug, 'certifications', freelancer.certifications,
        'links', jsonb_strip_nulls(jsonb_build_object('linkedin', freelancer.linkedin_url, 'website', freelancer.website_url, 'github', freelancer.github_url, 'behance', freelancer.behance_url)),
        'skills', coalesce((select jsonb_agg(skill.name order by skill.name) from public.freelancer_skills link join public.skills skill on skill.id = link.skill_id where link.freelancer_user_id = freelancer.user_id), '[]'::jsonb),
        'languages', coalesce((select jsonb_agg(jsonb_build_object('name', language.language_name, 'level', language.proficiency_level) order by language.language_name) from public.freelancer_languages language where language.freelancer_user_id = freelancer.user_id), '[]'::jsonb),
        'work_history', coalesce((select jsonb_agg(jsonb_build_object('company', work.company_name, 'title', work.job_title, 'start', work.start_date, 'end', work.end_date, 'current', work.currently_working) order by work.start_date desc) from public.work_experience work where work.freelancer_user_id = freelancer.user_id), '[]'::jsonb),
        'education', coalesce((select jsonb_agg(jsonb_build_object('institution', item.institution, 'qualification', item.qualification, 'end_year', item.end_year)) from public.education item where item.freelancer_user_id = freelancer.user_id), '[]'::jsonb),
        'portfolio_count', (select count(*) from public.portfolio_items item where item.freelancer_user_id = freelancer.user_id)
      )
      from public.freelancer_profiles freelancer where freelancer.user_id = p_user_id
    ),
    'client', (
      select jsonb_build_object(
        'job_title', client.job_title, 'independent_client', client.independent_client,
        'hiring_categories', to_jsonb(client.hiring_categories), 'typical_project_size', client.typical_project_size,
        'preferred_engagement_type', client.preferred_engagement_type, 'hiring_urgency', client.hiring_urgency,
        'billing_country', client.billing_country, 'preferred_currency', client.preferred_currency,
        'company', (select jsonb_build_object('name', company.name, 'industry', company.industry, 'company_size', company.company_size, 'website', company.website, 'description', company.description) from public.companies company where company.id = client.company_id)
      )
      from public.client_profiles client where client.user_id = p_user_id
    ),
    'checks', public.profile_review_checks(p_user_id),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event_type', event.event_type, 'from_status', event.from_status, 'to_status', event.to_status,
        'reasons', to_jsonb(event.reasons), 'note', event.note, 'created_at', event.created_at,
        'actor', case when event.actor_user_id = p_user_id then 'Member'
          when event.actor_user_id is null then 'GoWorkora'
          else coalesce((select nullif(actor.display_name, '') from public.profiles actor where actor.id = event.actor_user_id), 'Administrator') end
      ) order by event.created_at desc)
      from public.profile_review_events event where event.user_id = p_user_id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_profile_review_detail(uuid) from public, anon;
grant execute on function public.admin_profile_review_detail(uuid) to authenticated, service_role;

create or replace function public.admin_review_profile(
  p_user_id uuid,
  p_decision text,
  p_reasons text[] default '{}',
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  perform public.require_admin_permission('users.review', true);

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
    when 'request_changes' then array['photo', 'bio', 'title', 'skills', 'rate', 'contact_details', 'category_oversupplied', 'other']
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
grant execute on function public.admin_review_profile(uuid, text, text[], text) to authenticated, service_role;

-- Overview tile: profiles waiting for review.
do $$
declare
  definition text;
  target constant text := '''incomplete_onboarding'', (select count(*) from public.profiles where not is_demo and not onboarding_completed)';
begin
  select pg_get_functiondef('public.admin_control_overview()'::regprocedure) into definition;
  if position('pending_approvals' in definition) > 0 then return; end if;
  if position(target in definition) = 0 then
    raise exception 'admin_control_overview was not in the expected form';
  end if;
  definition := replace(definition, target, target
    || E',\n      ''pending_approvals'', (select count(*) from public.profiles where role in (''client'', ''freelancer'') and profile_review_status = ''pending'')');
  execute definition;
end;
$$;

-- Directory rows carry the review status.
drop function if exists public.admin_user_directory(text, text, text, integer, integer);
create function public.admin_user_directory(
  p_query text default '',
  p_role text default null,
  p_status text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table(
  user_id uuid, display_name text, email text, marketplace_role text, administrator_role text,
  account_status text, verified boolean, onboarding_completed boolean, country_code text,
  created_at timestamptz, last_seen_at timestamptz, active_contracts bigint, risk_flags bigint,
  total_count bigint, profile_review_status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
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
  where (coalesce(trim(p_query), '') = '' or profile.id::text = trim(p_query)
      or profile.display_name ilike '%' || trim(p_query) || '%'
      or profile.full_name ilike '%' || trim(p_query) || '%'
      or profile.email ilike '%' || trim(p_query) || '%')
    and (p_role is null or profile.role = p_role)
    and (p_status is null or profile.account_status = p_status or profile.profile_review_status = p_status)
  order by profile.created_at desc
  limit least(greatest(p_limit, 1), 100)
  offset greatest(p_offset, 0);
end;
$$;

revoke all on function public.admin_user_directory(text, text, text, integer, integer) from public, anon;
grant execute on function public.admin_user_directory(text, text, text, integer, integer) to authenticated, service_role;
