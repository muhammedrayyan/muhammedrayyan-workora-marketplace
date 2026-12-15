-- Completing a contract (and leaving a review) failed for the client with
-- "Not authorized to read this profile".
--
-- change_contract_state and recalculate_user_review_aggregate update the
-- other party's freelancer_profiles / client_profiles row (completed
-- contracts count, rating). That fires refresh_related_profile_completeness,
-- which recomputes onboarding completeness through
-- onboarding_requirements_met -> profile_submission_gaps. For profiles on
-- onboarding version 3, profile_submission_gaps refused because the caller
-- (the client) is not the profile owner, so the whole action rolled back.
--
-- The refresh trigger already marks its work with the transaction-local
-- workora.allow_profile_completeness flag. profile_submission_gaps now trusts
-- that flag, so the internal recomputation works for any caller, while a
-- direct call for somebody else's profile is still refused. The gaps list
-- never leaves the trigger: it only feeds profiles.onboarding_completed.
--
-- Re-runnable: create or replace only.

create or replace function public.profile_submission_gaps(p_user_id uuid)
returns text[]
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  profile_record public.profiles%rowtype;
  freelancer_record public.freelancer_profiles%rowtype;
  client_record public.client_profiles%rowtype;
  company_record public.companies%rowtype;
  gaps text[] := '{}';
  skill_count integer;
  language_count integer;
begin
  if auth.uid() is not null and auth.uid() <> p_user_id
    and coalesce(current_setting('workora.allow_profile_completeness', true), '') <> 'on'
    and not public.admin_has_permission('users.read') then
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
      -- People who joined a company by invitation do not manage its details;
      -- the owner does. An active membership is enough for them.
      if company_record.id is not null and company_record.owner_user_id <> p_user_id
         and exists (
           select 1 from public.company_members member
           where member.company_id = company_record.id and member.user_id = p_user_id and member.status = 'active'
         ) then
        null;
      elsif company_record.id is null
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
$function$;

revoke all on function public.profile_submission_gaps(uuid) from public, anon;
grant execute on function public.profile_submission_gaps(uuid) to authenticated, service_role;
