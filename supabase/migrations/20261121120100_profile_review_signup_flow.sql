-- Unified "Continue with email" sign-up: a verified user without a profile
-- chooses a role once, completes the wizard, and submits it for review.

-- 1. Choose a role after email verification. Callable once, only by a
--    verified Auth identity without a profile, and never for 'admin'.
create or replace function public.choose_account_role(p_role text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  requested_role text := lower(trim(coalesce(p_role, '')));
  auth_record auth.users%rowtype;
  existing_role text;
begin
  if caller_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;
  if requested_role not in ('client', 'freelancer') then
    raise exception 'Choose either a client or a freelancer account' using errcode = '22023';
  end if;

  select * into auth_record from auth.users where id = caller_id;
  if not found or auth_record.email_confirmed_at is null then
    raise exception 'Verify your email address before choosing an account type' using errcode = '42501';
  end if;

  select role into existing_role from public.profiles where id = caller_id for update;
  if existing_role is not null then
    if existing_role = requested_role then
      return existing_role;
    end if;
    raise exception 'Your account type has already been chosen' using errcode = '42501';
  end if;

  insert into public.profiles (
    id, email, role, full_name, display_name, email_verified_at, account_status, created_at, updated_at
  ) values (
    caller_id, lower(auth_record.email), requested_role,
    coalesce(auth_record.raw_user_meta_data ->> 'full_name', ''),
    coalesce(auth_record.raw_user_meta_data ->> 'full_name', ''),
    auth_record.email_confirmed_at, 'active', now(), now()
  );

  if requested_role = 'client' then
    insert into public.client_profiles (user_id) values (caller_id) on conflict (user_id) do nothing;
  else
    insert into public.freelancer_profiles (user_id, profile_slug)
    values (caller_id, 'freelancer-' || replace(caller_id::text, '-', ''))
    on conflict (user_id) do nothing;
  end if;

  return requested_role;
end;
$$;

revoke all on function public.choose_account_role(text) from public, anon;
grant execute on function public.choose_account_role(text) to authenticated;

comment on function public.choose_account_role(text) is
  'Creates the client or freelancer profile for a verified user who has none yet. Never assigns admin and never changes an existing role.';

-- 2. What is still missing before a profile can be submitted for review
--    (onboarding version 3). Returns plain keys the UI and admins can read.
create or replace function public.profile_submission_gaps(p_user_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  profile_record public.profiles%rowtype;
  freelancer_record public.freelancer_profiles%rowtype;
  client_record public.client_profiles%rowtype;
  company_record public.companies%rowtype;
  gaps text[] := '{}';
  skill_count integer;
  language_count integer;
begin
  if auth.uid() is not null and auth.uid() <> p_user_id and not public.admin_has_permission('users.read') then
    raise exception 'Not authorized to read this profile' using errcode = '42501';
  end if;

  select * into profile_record from public.profiles where id = p_user_id;
  if not found then return array['profile']; end if;
  if profile_record.role = 'admin' then return '{}'; end if;

  if length(trim(profile_record.first_name)) = 0 then gaps := array_append(gaps, 'first_name'); end if;
  if length(trim(profile_record.last_name)) = 0 then gaps := array_append(gaps, 'last_name'); end if;
  if profile_record.country_code is null then gaps := array_append(gaps, 'country'); end if;
  if length(trim(profile_record.timezone)) = 0 then gaps := array_append(gaps, 'timezone'); end if;
  if profile_record.terms_accepted_at is null or profile_record.privacy_accepted_at is null then
    gaps := array_append(gaps, 'terms');
  end if;

  if profile_record.role = 'freelancer' then
    select * into freelancer_record from public.freelancer_profiles where user_id = p_user_id;
    if length(trim(coalesce(profile_record.city, ''))) = 0 then gaps := array_append(gaps, 'city'); end if;
    if profile_record.avatar_path is null then gaps := array_append(gaps, 'photo'); end if;
    if freelancer_record.user_id is null then
      return gaps || array['category', 'title', 'skills', 'bio', 'rate', 'availability'];
    end if;
    if freelancer_record.primary_category is null then gaps := array_append(gaps, 'category'); end if;
    if cardinality(freelancer_record.specialties) < 1 then gaps := array_append(gaps, 'specialties'); end if;
    if length(trim(freelancer_record.professional_title)) < 3
      or public.text_contains_contact_details(freelancer_record.professional_title) then
      gaps := array_append(gaps, 'title');
    end if;
    if freelancer_record.years_experience is null then gaps := array_append(gaps, 'years_experience'); end if;
    select count(*) into skill_count from public.freelancer_skills where freelancer_user_id = p_user_id;
    if skill_count < 3 or skill_count > 15 then gaps := array_append(gaps, 'skills'); end if;
    if length(trim(freelancer_record.bio)) < 100 then gaps := array_append(gaps, 'bio'); end if;
    if public.text_contains_contact_details(freelancer_record.bio) then gaps := array_append(gaps, 'bio_contact_details'); end if;
    if coalesce(freelancer_record.hourly_rate_minor, 0) <= 0 then gaps := array_append(gaps, 'rate'); end if;
    if coalesce(freelancer_record.weekly_capacity_hours, 0) <= 0 then gaps := array_append(gaps, 'availability'); end if;
    select count(*) into language_count from public.freelancer_languages where freelancer_user_id = p_user_id;
    if language_count < 1 then gaps := array_append(gaps, 'languages'); end if;
  elsif profile_record.role = 'client' then
    select * into client_record from public.client_profiles where user_id = p_user_id;
    if client_record.user_id is null then
      return gaps || array['hiring_as', 'hiring_categories', 'project_size', 'engagement', 'hiring_urgency', 'billing'];
    end if;
    if not client_record.independent_client then
      select * into company_record from public.companies where id = client_record.company_id;
      if company_record.id is null
        or length(trim(company_record.name)) = 0
        or length(trim(company_record.industry)) = 0
        or company_record.company_size is null then
        gaps := array_append(gaps, 'hiring_as');
      end if;
    end if;
    if cardinality(client_record.hiring_categories) < 1 then gaps := array_append(gaps, 'hiring_categories'); end if;
    if client_record.typical_project_size is null then gaps := array_append(gaps, 'project_size'); end if;
    if client_record.preferred_engagement_type is null then gaps := array_append(gaps, 'engagement'); end if;
    if client_record.hiring_urgency is null then gaps := array_append(gaps, 'hiring_urgency'); end if;
    if client_record.billing_country is null or client_record.preferred_currency !~ '^[A-Z]{3}$' then
      gaps := array_append(gaps, 'billing');
    end if;
  else
    gaps := array_append(gaps, 'role');
  end if;
  return gaps;
end;
$$;

revoke all on function public.profile_submission_gaps(uuid) from public, anon;
grant execute on function public.profile_submission_gaps(uuid) to authenticated, service_role;

-- 3. Version 3 profiles use the submission rules; older versions keep the
--    rules they were completed under.
create or replace function public.onboarding_requirements_met(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $_$
  select coalesce((
    select case
      when profile.role = 'admin' then true
      when profile.onboarding_version >= 3 then cardinality(public.profile_submission_gaps(profile.id)) = 0
      when profile.role = 'client' then
        length(trim(coalesce(nullif(profile.display_name, ''), profile.full_name))) > 0
        and profile.country_code is not null
        and length(trim(profile.timezone)) > 0
        and profile.terms_accepted_at is not null
        and profile.privacy_accepted_at is not null
        and exists (
          select 1
          from public.client_profiles client
          where client.user_id = profile.id
            and length(trim(client.job_title)) > 0
            and client.billing_country is not null
            and client.preferred_currency ~ '^[A-Z]{3}$'
            and cardinality(client.hiring_categories) >= 1
            and (
              client.independent_client
              or exists (
                select 1
                from public.companies company
                where company.id = client.company_id
                  and length(trim(company.name)) > 0
                  and length(trim(company.industry)) > 0
                  and company.company_size is not null
                  and company.country_code is not null
              )
            )
        )
      when profile.role = 'freelancer' then
        length(trim(coalesce(nullif(profile.display_name, ''), profile.full_name))) > 0
        and profile.country_code is not null
        and length(trim(profile.timezone)) > 0
        and profile.terms_accepted_at is not null
        and profile.privacy_accepted_at is not null
        and exists (
          select 1
          from public.freelancer_profiles freelancer
          where freelancer.user_id = profile.id
            and length(trim(freelancer.professional_title)) > 0
            and length(trim(freelancer.bio)) >= 80
            and freelancer.hourly_rate_minor is not null
            and freelancer.hourly_rate_minor > 0
            and freelancer.currency ~ '^[A-Z]{3}$'
            and freelancer.weekly_capacity_hours is not null
            and freelancer.weekly_capacity_hours > 0
            and freelancer.country_code = profile.country_code
            and freelancer.timezone = profile.timezone
            and length(trim(freelancer.profile_slug)) > 0
        )
        and (
          select count(*)
          from public.freelancer_skills skill
          where skill.freelancer_user_id = profile.id
        ) >= 3
      else false
    end
    from public.profiles profile
    where profile.id = p_user_id
      and profile.account_status = 'active'
  ), false)
$_$;

revoke all on function public.onboarding_requirements_met(uuid) from public, anon, authenticated;
grant execute on function public.onboarding_requirements_met(uuid) to service_role;

-- 4. Wizard steps: client 4, freelancer 5.
create or replace function public.set_onboarding_step(p_step smallint)
returns smallint
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  caller_role text;
  maximum_step smallint;
  saved_step smallint;
begin
  if caller_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;
  select role into caller_role
  from public.profiles
  where id = caller_id and account_status = 'active';
  maximum_step := case caller_role when 'client' then 4 when 'freelancer' then 5 else null end;
  if maximum_step is null or p_step not between 1 and maximum_step then
    raise exception 'Invalid onboarding step' using errcode = '22023';
  end if;
  perform set_config('workora.allow_onboarding_step', 'on', true);
  update public.profiles
  set onboarding_step = greatest(least(onboarding_step, maximum_step), p_step),
      updated_at = now()
  where id = caller_id
  returning onboarding_step into saved_step;
  return saved_step;
end;
$$;

revoke all on function public.set_onboarding_step(smallint) from public, anon;
grant execute on function public.set_onboarding_step(smallint) to authenticated;

-- 5. Submitting the wizard completes onboarding and sends the profile to
--    review. Approved and rejected profiles keep their decision.
create or replace function public.finalize_profile_onboarding()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  profile_record public.profiles%rowtype;
  gaps text[];
  maximum_step smallint;
begin
  if caller_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;
  select * into profile_record
  from public.profiles
  where id = caller_id and account_status = 'active'
  for update;
  if not found or profile_record.role not in ('client', 'freelancer') then
    raise exception 'A client or freelancer profile is required' using errcode = '42501';
  end if;
  if profile_record.profile_review_status = 'rejected' then
    raise exception 'This profile was not approved. Contact GoWorkora support for help.' using errcode = '42501';
  end if;

  gaps := public.profile_submission_gaps(caller_id);
  if cardinality(gaps) > 0 then
    raise exception 'Some required profile details are missing'
      using errcode = '23514', detail = array_to_string(gaps, ',');
  end if;

  maximum_step := case profile_record.role when 'client' then 4 else 5 end;
  perform set_config('workora.allow_profile_completeness', 'on', true);
  update public.profiles
  set onboarding_confirmed_at = now(),
      onboarding_completed = true,
      onboarding_version = 3,
      onboarding_step = greatest(onboarding_step, maximum_step),
      updated_at = now()
  where id = caller_id;

  if profile_record.profile_review_status in ('draft', 'changes_requested') then
    perform set_config('workora.allow_profile_review', 'on', true);
    update public.profiles
    set profile_review_status = 'pending',
        profile_review_submitted_at = now(),
        updated_at = now()
    where id = caller_id;
    insert into public.profile_review_events (user_id, actor_user_id, event_type, from_status, to_status)
    values (
      caller_id, caller_id,
      case when profile_record.profile_review_status = 'changes_requested' then 'resubmitted' else 'submitted' end,
      profile_record.profile_review_status, 'pending'
    );
    perform set_config('workora.allow_profile_review', 'off', true);
  end if;
  return true;
end;
$$;

revoke all on function public.finalize_profile_onboarding() from public, anon;
grant execute on function public.finalize_profile_onboarding() to authenticated;
