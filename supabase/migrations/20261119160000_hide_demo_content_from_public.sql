-- Hide demo content from the public marketplace.
--
-- Demo profiles and jobs (is_demo) stay in the database for sales demos but are
-- only listed to demo accounts and administrators. Relationship-based access
-- (invitations, proposals, company membership) is unchanged.
--
-- Function and view bodies are copied from their latest definitions
-- (20260717220000_talent_discovery_pipeline.sql, 20260823120000_freelancer_profile_depth.sql, 20260823150000_client_company_role_boundaries.sql) with one added demo condition each.

create or replace function public.viewer_sees_demo()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select profile.is_demo from public.profiles profile where profile.id = auth.uid()), false)
    or public.is_admin()
$$;

revoke all on function public.viewer_sees_demo() from public;
grant execute on function public.viewer_sees_demo() to anon, authenticated, service_role;

create or replace function public.can_view_job(p_job_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.jobs as job
    where job.id = p_job_id
      and (
        (
          job.status = 'published'
          and job.visibility = 'public'
          and job.moderation_status = 'visible'
          and (not job.is_demo or public.viewer_sees_demo())
        )
        or (auth.uid() is not null and public.has_active_job_invitation(job.id))
        or (
          auth.uid() is not null
          and exists (
            select 1
            from public.proposals as proposal
            where proposal.job_id = job.id
              and proposal.freelancer_user_id = auth.uid()
          )
        )
        or public.can_view_company_job(job.id)
        or public.is_admin()
      )
  )
$$;

create or replace view public.freelancer_public_profiles
with (security_barrier = true)
as
select
  profile.id as user_id,
  coalesce(nullif(profile.display_name, ''), profile.full_name) as display_name,
  profile.avatar_path,
  case profile.location_visibility
    when 'country' then profile.country_code
    when 'region' then nullif(profile.region, '')
    else null
  end as public_location,
  profile.timezone,
  freelancer.professional_title,
  freelancer.bio,
  freelancer.hourly_rate_minor,
  freelancer.currency,
  freelancer.experience_level,
  freelancer.availability_status,
  freelancer.weekly_capacity_hours,
  freelancer.minimum_project_minor,
  freelancer.profile_slug,
  freelancer.average_rating,
  freelancer.completed_contracts_count,
  freelancer.verification_status = 'verified' as is_verified,
  profile.is_demo,
  freelancer.primary_category,
  freelancer.years_experience
from public.profiles profile
join public.freelancer_profiles freelancer on freelancer.user_id = profile.id
where profile.account_status = 'active'
  and profile.onboarding_completed
  and profile.profile_visibility in ('marketplace', 'public')
  and (not profile.is_demo or public.viewer_sees_demo());

create or replace function public.search_freelancers(
  p_query text default null,
  p_skill_slugs text[] default '{}'::text[],
  p_category text default null,
  p_experience_level text default null,
  p_rate_min_minor bigint default null,
  p_rate_max_minor bigint default null,
  p_currency text default null,
  p_country_code text default null,
  p_region text default null,
  p_timezone_min_offset integer default null,
  p_timezone_max_offset integer default null,
  p_availability text default null,
  p_verified boolean default null,
  p_min_rating numeric default null,
  p_min_completed_contracts integer default null,
  p_saved_only boolean default false,
  p_sort text default 'relevance',
  p_page integer default 1,
  p_page_size integer default 12
)
returns table (
  user_id uuid,
  profile_slug text,
  display_name text,
  avatar_path text,
  public_location text,
  timezone text,
  timezone_offset_minutes integer,
  professional_title text,
  bio text,
  hourly_rate_minor bigint,
  currency text,
  experience_level text,
  availability_status text,
  weekly_capacity_hours smallint,
  average_rating numeric,
  completed_contracts_count integer,
  is_verified boolean,
  skill_names text[],
  skill_slugs text[],
  skill_categories text[],
  relevance real,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  caller_role text;
  normalized_query text := nullif(trim(coalesce(p_query, '')), '');
  normalized_skills text[] := coalesce(p_skill_slugs, '{}'::text[]);
  normalized_page integer := greatest(coalesce(p_page, 1), 1);
  normalized_size integer := least(greatest(coalesce(p_page_size, 12), 1), 24);
begin
  if caller_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select profile.role into caller_role
  from public.profiles profile
  where profile.id = caller_id and profile.account_status = 'active';
  if caller_role <> 'client' and not public.is_admin() then
    raise exception 'Only active clients may search freelancer talent' using errcode = '42501';
  end if;
  if p_experience_level is not null and p_experience_level not in ('entry', 'intermediate', 'expert') then
    raise exception 'Invalid experience filter' using errcode = '22023';
  end if;
  if p_availability is not null and p_availability not in ('available', 'limited', 'unavailable') then
    raise exception 'Invalid availability filter' using errcode = '22023';
  end if;
  if p_sort not in ('relevance', 'rating', 'rate_low', 'contracts', 'newest') then
    raise exception 'Invalid talent sort' using errcode = '22023';
  end if;
  if p_currency is not null and p_currency !~ '^[A-Z]{3}$' then
    raise exception 'Invalid currency filter' using errcode = '22023';
  end if;
  if (p_rate_min_minor is not null or p_rate_max_minor is not null) and p_currency is null then
    raise exception 'Currency is required when filtering by rate' using errcode = '22023';
  end if;
  if coalesce(p_rate_min_minor, 0) < 0
    or coalesce(p_rate_max_minor, p_rate_min_minor, 0) < coalesce(p_rate_min_minor, 0) then
    raise exception 'Invalid hourly-rate range' using errcode = '22023';
  end if;

  return query
  with candidates as (
    select
      profile.id,
      freelancer.profile_slug,
      coalesce(nullif(profile.display_name, ''), nullif(profile.full_name, ''), 'Workora freelancer') as safe_display_name,
      profile.avatar_path,
      case profile.location_visibility
        when 'country' then profile.country_code
        when 'region' then nullif(profile.region, '')
        else null
      end as safe_location,
      profile.timezone as profile_timezone,
      round(extract(epoch from (
        (now() at time zone profile.timezone) - (now() at time zone 'UTC')
      )) / 60)::integer as utc_offset,
      freelancer.professional_title,
      freelancer.bio,
      freelancer.hourly_rate_minor,
      freelancer.currency,
      freelancer.experience_level,
      freelancer.availability_status,
      freelancer.weekly_capacity_hours,
      freelancer.average_rating,
      freelancer.completed_contracts_count,
      freelancer.verification_status = 'verified' as verified,
      freelancer.created_at,
      coalesce(skill_data.names, '{}'::text[]) as names,
      coalesce(skill_data.slugs, '{}'::text[]) as slugs,
      coalesce(skill_data.categories, '{}'::text[]) as categories,
      case when normalized_query is null then 0::real else
        ts_rank(
          to_tsvector('simple', coalesce(freelancer.professional_title, '') || ' ' || coalesce(freelancer.bio, '')),
          websearch_to_tsquery('simple', normalized_query)
        )
      end as search_rank
    from public.profiles profile
    join public.freelancer_profiles freelancer on freelancer.user_id = profile.id
    left join lateral (
      select
        array_agg(distinct skill.name order by skill.name) as names,
        array_agg(distinct skill.slug order by skill.slug) as slugs,
        array_agg(distinct skill.category order by skill.category) as categories
      from public.freelancer_skills freelancer_skill
      join public.skills skill on skill.id = freelancer_skill.skill_id
      where freelancer_skill.freelancer_user_id = profile.id and skill.is_active
    ) skill_data on true
    where profile.role = 'freelancer'
      and profile.account_status = 'active'
      and profile.onboarding_completed
      and profile.profile_visibility in ('marketplace', 'public')
      and (not profile.is_demo or public.viewer_sees_demo())
      and length(trim(coalesce(freelancer.professional_title, ''))) >= 3
      and length(trim(coalesce(freelancer.bio, ''))) >= 20
      and coalesce(freelancer.hourly_rate_minor, 0) > 0
      and length(trim(coalesce(freelancer.profile_slug, ''))) > 0
      and (
        select count(distinct completeness_skill.skill_id)
        from public.freelancer_skills completeness_skill
        join public.skills active_skill on active_skill.id = completeness_skill.skill_id and active_skill.is_active
        where completeness_skill.freelancer_user_id = profile.id
      ) >= 3
      and (
        normalized_query is null
        or to_tsvector('simple', coalesce(freelancer.professional_title, '') || ' ' || coalesce(freelancer.bio, ''))
          @@ websearch_to_tsquery('simple', normalized_query)
        or coalesce(profile.display_name, profile.full_name, '') ilike '%' || normalized_query || '%'
        or exists (
          select 1
          from public.freelancer_skills query_skill_link
          join public.skills query_skill on query_skill.id = query_skill_link.skill_id and query_skill.is_active
          where query_skill_link.freelancer_user_id = profile.id
            and (query_skill.name ilike '%' || normalized_query || '%' or query_skill.category ilike '%' || normalized_query || '%')
        )
      )
      and (p_category is null or p_category = any(coalesce(skill_data.categories, '{}'::text[])))
      and (cardinality(normalized_skills) = 0 or normalized_skills <@ coalesce(skill_data.slugs, '{}'::text[]))
      and (p_experience_level is null or freelancer.experience_level = p_experience_level)
      and (p_currency is null or freelancer.currency = p_currency)
      and (p_rate_min_minor is null or freelancer.hourly_rate_minor >= p_rate_min_minor)
      and (p_rate_max_minor is null or freelancer.hourly_rate_minor <= p_rate_max_minor)
      and (p_country_code is null or (
        profile.location_visibility = 'country' and profile.country_code = upper(p_country_code)
      ))
      and (p_region is null or (
        profile.location_visibility = 'region' and lower(coalesce(profile.region, '')) = lower(p_region)
      ))
      and (p_availability is null or freelancer.availability_status = p_availability)
      and (p_verified is null or (freelancer.verification_status = 'verified') = p_verified)
      and (p_min_rating is null or freelancer.average_rating >= p_min_rating)
      and (p_min_completed_contracts is null or freelancer.completed_contracts_count >= p_min_completed_contracts)
      and (not p_saved_only or exists (
        select 1 from public.saved_freelancers saved
        where saved.client_user_id = caller_id and saved.freelancer_user_id = profile.id
      ))
  ), filtered as (
    select candidate.*
    from candidates candidate
    where (p_timezone_min_offset is null or candidate.utc_offset >= p_timezone_min_offset)
      and (p_timezone_max_offset is null or candidate.utc_offset <= p_timezone_max_offset)
  ), counted as (
    select filtered.*, count(*) over () as matching_count
    from filtered
  )
  select
    counted.id,
    counted.profile_slug,
    counted.safe_display_name,
    counted.avatar_path,
    counted.safe_location,
    counted.profile_timezone,
    counted.utc_offset,
    counted.professional_title,
    counted.bio,
    counted.hourly_rate_minor,
    counted.currency,
    counted.experience_level,
    counted.availability_status,
    counted.weekly_capacity_hours,
    counted.average_rating,
    counted.completed_contracts_count,
    counted.verified,
    counted.names,
    counted.slugs,
    counted.categories,
    counted.search_rank,
    counted.matching_count
  from counted
  order by
    case when p_sort = 'relevance' and normalized_query is not null then counted.search_rank end desc,
    case when p_sort in ('relevance', 'rating') then counted.average_rating end desc,
    case when p_sort = 'rate_low' then counted.hourly_rate_minor end asc,
    case when p_sort = 'contracts' then counted.completed_contracts_count end desc,
    case when p_sort = 'newest' then counted.created_at end desc,
    counted.id
  limit normalized_size
  offset (normalized_page - 1) * normalized_size;
end;
$$;
