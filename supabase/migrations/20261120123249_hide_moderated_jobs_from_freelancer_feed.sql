-- Keep moderated jobs out of the freelancer job feed.
--
-- get_freelancer_job_feed is SECURITY DEFINER, so it bypasses the jobs RLS
-- policy (can_view_job) and only filtered on status and visibility. A job an
-- administrator had hidden kept appearing in every matching freelancer's
-- "Recommended jobs", and demo jobs leaked past the demo-visibility rule.
-- The feed now applies the same moderation and demo rules as can_view_job.

create or replace function public.get_freelancer_job_feed(p_limit integer DEFAULT 12)
 RETURNS SETOF jobs
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller_id uuid := public.current_active_user();
begin
  if caller_id is null or public.current_user_role() <> 'freelancer' then
    raise exception 'An active freelancer account is required' using errcode = '42501';
  end if;
  return query
  select job.*
  from public.jobs job
  left join public.freelancer_profiles freelancer on freelancer.user_id = caller_id
  where job.status = 'published'
    and job.visibility = 'public'
    and job.moderation_status = 'visible'
    and (not job.is_demo or public.viewer_sees_demo())
    and (job.application_deadline is null or job.application_deadline > now())
    and exists (
      select 1
      from public.job_skills matching_job_skill
      join public.freelancer_skills matching_freelancer_skill
        on matching_freelancer_skill.skill_id = matching_job_skill.skill_id
      where matching_job_skill.job_id = job.id
        and matching_freelancer_skill.freelancer_user_id = caller_id
    )
  order by
    (select count(*)
     from public.job_skills job_skill
     join public.freelancer_skills freelancer_skill
       on freelancer_skill.skill_id = job_skill.skill_id
     where job_skill.job_id = job.id
       and freelancer_skill.freelancer_user_id = caller_id) desc,
    (lower(trim(job.category)) = lower(trim(coalesce(freelancer.primary_category, '')))) desc,
    job.published_at desc nulls last,
    job.id
  limit greatest(1, least(coalesce(p_limit, 12), 50));
end;
$function$;
