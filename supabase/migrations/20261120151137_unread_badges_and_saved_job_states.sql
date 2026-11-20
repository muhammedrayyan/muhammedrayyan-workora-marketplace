-- Workspace unread badges and saved jobs that outlive their listing.
--
-- 1. get_unread_counts() gives the workspace sidebar and mobile tab bar one
--    cheap call for the Messages and Notifications badges. Message counting
--    matches list_user_conversations (messages from other people after the
--    member's last read), skipping conversations the member left or muted.
-- 2. list_saved_jobs() returns the caller's saved jobs including ones that
--    were filled, closed, paused or cancelled after they were saved. The jobs
--    RLS policy hides those listings, so without this the Saved jobs page
--    silently dropped them. Hidden (moderated) jobs stay out, demo jobs follow
--    viewer_sees_demo(), and non-public jobs still require can_view_job().

create or replace function public.get_unread_counts()
returns table (unread_messages bigint, unread_notifications bigint)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller_id uuid := public.current_active_user();
begin
  if caller_id is null then
    return query select 0::bigint, 0::bigint;
    return;
  end if;

  return query
  select
    (
      select count(*)
      from public.conversation_members as member
      join public.messages as message
        on message.conversation_id = member.conversation_id
      where member.user_id = caller_id
        and member.left_at is null
        and member.muted_at is null
        and message.sender_user_id <> caller_id
        and message.created_at > coalesce(member.last_read_at, member.joined_at)
    ),
    (
      select count(*)
      from public.notifications as notification
      where notification.user_id = caller_id
        and notification.read_at is null
    );
end;
$function$;

revoke all on function public.get_unread_counts() from public, anon;
grant execute on function public.get_unread_counts() to authenticated;

comment on function public.get_unread_counts() is
  'Unread message and notification totals for the signed-in user''s workspace badges.';

create or replace function public.list_saved_jobs()
returns table (
  job_id uuid,
  saved_at timestamptz,
  slug text,
  title text,
  description text,
  category text,
  experience_level text,
  engagement_type text,
  location_type text,
  budget_min_minor bigint,
  budget_max_minor bigint,
  hourly_min_minor bigint,
  hourly_max_minor bigint,
  currency text,
  status text,
  published_at timestamptz,
  application_deadline timestamptz,
  created_at timestamptz,
  is_demo boolean,
  accepting_proposals boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller_id uuid := public.current_active_user();
begin
  if caller_id is null then
    raise exception 'A verified active account is required' using errcode = '42501';
  end if;

  return query
  select
    job.id,
    saved.created_at,
    job.slug,
    job.title,
    left(job.description, 600),
    job.category,
    job.experience_level,
    job.engagement_type,
    job.location_type,
    job.budget_min_minor,
    job.budget_max_minor,
    job.hourly_min_minor,
    job.hourly_max_minor,
    job.currency,
    job.status,
    job.published_at,
    job.application_deadline,
    job.created_at,
    job.is_demo,
    (
      job.status = 'published'
      and (job.application_deadline is null or job.application_deadline > now())
    )
  from public.saved_jobs as saved
  join public.jobs as job on job.id = saved.job_id
  where saved.user_id = caller_id
    and job.status <> 'draft'
    and job.moderation_status = 'visible'
    and (not job.is_demo or public.viewer_sees_demo())
    and (job.visibility = 'public' or public.can_view_job(job.id))
  order by saved.created_at desc, job.id;
end;
$function$;

revoke all on function public.list_saved_jobs() from public, anon;
grant execute on function public.list_saved_jobs() to authenticated;

comment on function public.list_saved_jobs() is
  'The caller''s saved jobs, including listings that stopped accepting proposals after they were saved.';
