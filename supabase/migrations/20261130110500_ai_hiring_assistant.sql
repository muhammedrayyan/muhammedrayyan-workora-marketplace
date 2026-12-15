-- AI hiring assistant: a chat where a client describes the work in plain
-- words and GoWorkora drafts the job post, then finds and ranks freelancers.
--
-- ai_assistant_threads / ai_assistant_messages hold each client's chats so
-- they can come back to them. Only the owner can read their own chats (and
-- delete a chat). Messages are written only by the ai-hiring-assistant edge
-- function (service role), which also records whether a reply came from
-- GoWorkora AI (Claude) or the rule-based fallback (source).
--
-- match_talent_for_job(job) scores discoverable freelancers (active,
-- approved, visible, complete profiles; no invitation, proposal or
-- whole-account restriction; demo profiles only for demo viewers) for a job
-- the caller may recruit for: skills, rate against the budget, experience
-- level, completed contracts and rating, verified certifications, on-time
-- milestone delivery and first-time acceptance (when there is history) and
-- availability. Each candidate gets three lens scores (best value, most
-- experienced, most likely to deliver) and an overall score. Only public
-- profile facts are returned, never emails or earnings.
--
-- ai_talent_match_runs logs each match run (who ran it, for which job, AI or
-- rules, the top pick). Admins with marketplace.read see usage through
-- admin_ai_assistant_overview(): counts and thread metadata, never the text
-- of a member's chat. The ai_hiring_assistant feature flag switches the
-- whole assistant off (entry points hide and the function refuses).
--
-- Re-runnable: every statement is idempotent.

-- ---------------------------------------------------------------------------
-- Feature flag (seeded on; an administrator's later choice is kept).
-- ---------------------------------------------------------------------------
insert into public.feature_flags (flag_key, description, enabled, client_visible)
values ('ai_hiring_assistant', 'AI hiring assistant: clients describe the work in a chat, get a drafted job post and ranked freelancer matches. Off hides the entry points and the assistant refuses new requests.', true, true)
on conflict (flag_key) do nothing;

-- ---------------------------------------------------------------------------
-- AI request log features (shared list, kept identical across builders).
-- ---------------------------------------------------------------------------
do $$
begin
  alter table public.ai_requests drop constraint if exists ai_requests_feature_check;
  alter table public.ai_requests add constraint ai_requests_feature_check
    check (feature in ('contract_plan','job_brief','progress_update','delivery_check','proposal_review','hiring_assistant','talent_match','criteria_suggest','scope_check','dispute_summary'));
end $$;

-- ---------------------------------------------------------------------------
-- Threads and messages.
-- ---------------------------------------------------------------------------
create table if not exists public.ai_assistant_threads (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New chat' check (length(title) between 1 and 160),
  status text not null default 'open' check (status in ('open', 'posted', 'discarded')),
  draft jsonb check (draft is null or (jsonb_typeof(draft) = 'object' and pg_column_size(draft) <= 32768)),
  draft_source text check (draft_source is null or draft_source in ('ai', 'rules')),
  job_id uuid references public.jobs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_assistant_threads_owner_idx on public.ai_assistant_threads (owner_user_id, updated_at desc);
create index if not exists ai_assistant_threads_job_idx on public.ai_assistant_threads (job_id);

create table if not exists public.ai_assistant_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.ai_assistant_threads(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  kind text not null default 'chat' check (kind in ('chat', 'question', 'draft', 'matches', 'notice')),
  content text not null default '' check (length(content) <= 4000),
  payload jsonb check (payload is null or (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 65536)),
  source text check (source is null or source in ('ai', 'rules')),
  created_at timestamptz not null default now()
);
create index if not exists ai_assistant_messages_thread_idx on public.ai_assistant_messages (thread_id, created_at);

create table if not exists public.ai_talent_match_runs (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  requested_by_user_id uuid not null references auth.users(id) on delete cascade,
  thread_id uuid references public.ai_assistant_threads(id) on delete set null,
  source text not null check (source in ('ai', 'rules')),
  candidate_count integer not null default 0 check (candidate_count >= 0),
  top_pick_user_id uuid,
  lens_picks jsonb not null default '{}'::jsonb check (jsonb_typeof(lens_picks) = 'object'),
  created_at timestamptz not null default now()
);
create index if not exists ai_talent_match_runs_job_idx on public.ai_talent_match_runs (job_id, created_at desc);
create index if not exists ai_talent_match_runs_user_idx on public.ai_talent_match_runs (requested_by_user_id, created_at desc);

alter table public.ai_assistant_threads enable row level security;
alter table public.ai_assistant_threads force row level security;
alter table public.ai_assistant_messages enable row level security;
alter table public.ai_assistant_messages force row level security;
alter table public.ai_talent_match_runs enable row level security;
alter table public.ai_talent_match_runs force row level security;

revoke all on public.ai_assistant_threads from public, anon, authenticated;
revoke all on public.ai_assistant_messages from public, anon, authenticated;
revoke all on public.ai_talent_match_runs from public, anon, authenticated;
grant select, delete on public.ai_assistant_threads to authenticated;
grant select on public.ai_assistant_messages to authenticated;
grant select on public.ai_talent_match_runs to authenticated;
grant all on public.ai_assistant_threads to service_role;
grant all on public.ai_assistant_messages to service_role;
grant all on public.ai_talent_match_runs to service_role;

drop policy if exists ai_assistant_threads_select_owner on public.ai_assistant_threads;
create policy ai_assistant_threads_select_owner on public.ai_assistant_threads for select to authenticated
using (owner_user_id = (select auth.uid()) and (select public.current_active_user()) is not null);

drop policy if exists ai_assistant_threads_delete_owner on public.ai_assistant_threads;
create policy ai_assistant_threads_delete_owner on public.ai_assistant_threads for delete to authenticated
using (owner_user_id = (select auth.uid()) and (select public.current_active_user()) is not null);

drop policy if exists ai_assistant_messages_select_owner on public.ai_assistant_messages;
create policy ai_assistant_messages_select_owner on public.ai_assistant_messages for select to authenticated
using (exists (
  select 1 from public.ai_assistant_threads thread
  where thread.id = thread_id and thread.owner_user_id = (select auth.uid())
) and (select public.current_active_user()) is not null);

drop policy if exists ai_talent_match_runs_select_owner on public.ai_talent_match_runs;
create policy ai_talent_match_runs_select_owner on public.ai_talent_match_runs for select to authenticated
using (requested_by_user_id = (select auth.uid()) and (select public.current_active_user()) is not null);

-- Admin "view as user" sessions must not change data here either.
drop trigger if exists zz_guard_admin_view_session on public.ai_assistant_threads;
create trigger zz_guard_admin_view_session after insert or update or delete on public.ai_assistant_threads
for each row execute function public.guard_admin_view_session_writes();

-- ---------------------------------------------------------------------------
-- Talent matching.
-- ---------------------------------------------------------------------------
create or replace function public.match_talent_for_job(p_job_id uuid, p_limit integer default 12)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  job_record public.jobs%rowtype;
  job_skill_ids uuid[];
  wanted integer;
  row_limit integer := least(greatest(coalesce(p_limit, 12), 1), 24);
  low bigint;
  high bigint;
  result jsonb;
begin
  if public.current_active_user() is null or public.current_user_role() <> 'client'
     or not public.can_recruit_for_job(p_job_id) then
    raise exception 'Only the hiring team for this job can match talent to it' using errcode = '42501';
  end if;
  select * into job_record from public.jobs where id = p_job_id;
  if not found then raise exception 'Job not found' using errcode = 'P0002'; end if;

  select coalesce(array_agg(skill_id), '{}') into job_skill_ids from public.job_skills where job_id = p_job_id;
  wanted := cardinality(job_skill_ids);
  low := case when job_record.engagement_type = 'hourly' then job_record.hourly_min_minor else job_record.budget_min_minor end;
  high := case when job_record.engagement_type = 'hourly' then coalesce(job_record.hourly_max_minor, job_record.hourly_min_minor)
               else coalesce(job_record.budget_max_minor, job_record.budget_min_minor) end;

  with pool as (
    select profile.id as user_id,
      coalesce(nullif(profile.display_name, ''), nullif(profile.full_name, ''), 'GoWorkora freelancer') as display_name,
      case profile.location_visibility when 'country' then profile.country_code when 'region' then nullif(profile.region, '') else null end as public_location,
      freelancer.professional_title, freelancer.profile_slug, freelancer.hourly_rate_minor, freelancer.currency,
      freelancer.minimum_project_minor, freelancer.experience_level, freelancer.availability_status,
      coalesce(freelancer.average_rating, 0) as rating, coalesce(freelancer.completed_contracts_count, 0) as completed,
      coalesce(freelancer.years_experience, 0) as years, freelancer.verification_status = 'verified' as is_verified,
      freelancer.primary_category
    from public.profiles profile
    join public.freelancer_profiles freelancer on freelancer.user_id = profile.id
    where public.is_discoverable_freelancer(profile.id)
      and (not profile.is_demo or public.viewer_sees_demo())
      and not public.account_has_restriction(profile.id, 'invitation')
      and not public.account_has_restriction(profile.id, 'proposal_submission')
  ),
  facts as (
    select pool.*,
      (select count(*) from public.freelancer_skills fs where fs.freelancer_user_id = pool.user_id and fs.skill_id = any(job_skill_ids)) as skills_matched,
      (select coalesce(array_agg(skill.name order by skill.name), '{}') from public.freelancer_skills fs join public.skills skill on skill.id = fs.skill_id
        where fs.freelancer_user_id = pool.user_id and fs.skill_id = any(job_skill_ids)) as matched_skill_names,
      (select count(*) from public.freelancer_certifications cert where cert.freelancer_user_id = pool.user_id
        and cert.verification_status = 'verified' and (cert.expires_on is null or cert.expires_on >= current_date)) as verified_certs,
      delivery.measured, delivery.on_time, delivery.accepted, delivery.first_time,
      exists (select 1 from public.job_invitations invitation where invitation.job_id = p_job_id and invitation.freelancer_user_id = pool.user_id
        and invitation.status in ('pending', 'viewed', 'accepted') and (invitation.expires_at is null or invitation.expires_at > now())) as invited,
      exists (select 1 from public.proposals proposal where proposal.job_id = p_job_id and proposal.freelancer_user_id = pool.user_id
        and proposal.status not in ('draft', 'withdrawn')) as applied
    from pool
    left join lateral (
      select
        count(*) filter (where milestone.due_at is not null and milestone.submitted_at is not null) as measured,
        count(*) filter (where milestone.due_at is not null and milestone.submitted_at is not null and milestone.submitted_at <= milestone.due_at) as on_time,
        count(*) filter (where milestone.status in ('approved', 'released')) as accepted,
        count(*) filter (where milestone.status in ('approved', 'released')
          and coalesce((select max(deliverable.version_number) from public.deliverables deliverable where deliverable.milestone_id = milestone.id), 1) <= 1) as first_time
      from public.milestones milestone
      join public.contracts contract on contract.id = milestone.contract_id
      where contract.freelancer_user_id = pool.user_id
    ) delivery on true
  ),
  eligible as (
    select facts.* from facts
    where (wanted > 0 and skills_matched > 0)
       or (wanted = 0 and public.canonical_marketplace_category(coalesce(primary_category, '')) = public.canonical_marketplace_category(coalesce(job_record.category, '')))
  ),
  parts as (
    select eligible.*,
      case when wanted = 0 then 0.6 else skills_matched::numeric / wanted end as skills_fit,
      case
        when high is null or high <= 0 then null
        when job_record.engagement_type = 'hourly' then
          case when hourly_rate_minor between coalesce(low, 0) and high then 1.0
               when hourly_rate_minor < coalesce(low, 0) then 0.9
               else greatest(0, 1 - (hourly_rate_minor - high)::numeric / high) end
        else case when minimum_project_minor is null or minimum_project_minor <= high then 1.0 else 0.3 end
      end as rate_fit,
      case
        when job_record.experience_level is null then null
        when (case experience_level when 'entry' then 1 when 'intermediate' then 2 else 3 end)
          >= (case job_record.experience_level when 'entry' then 1 when 'intermediate' then 2 else 3 end) then 1.0
        when (case job_record.experience_level when 'entry' then 1 when 'intermediate' then 2 else 3 end)
          - (case experience_level when 'entry' then 1 when 'intermediate' then 2 else 3 end) = 1 then 0.5
        else 0.0
      end as level_fit,
      case when completed = 0 then 0.5 else least(1.0, (least(rating, 5) / 5.0) * 0.6 + (least(completed, 10) / 10.0) * 0.4) end as track,
      case when measured >= 2 then on_time::numeric / measured end as on_time_rate,
      case when accepted >= 2 then first_time::numeric / accepted end as first_time_rate,
      case availability_status when 'available' then 1.0 when 'limited' then 0.6 else 0.1 end as availability_fit,
      case experience_level when 'entry' then 0.33 when 'intermediate' then 0.66 else 1.0 end as level_value,
      percent_rank() over (order by hourly_rate_minor) as rate_rank
    from eligible
  ),
  scored as (
    select parts.*,
      0.35 * skills_fit + 0.30 * (1 - rate_rank) + 0.15 * coalesce(rate_fit, 0.7) + 0.20 * track as value_score,
      0.30 * level_value + 0.30 * least(completed, 20) / 20.0 + 0.15 * least(years, 10) / 10.0 + 0.10 * least(rating, 5) / 5.0
        + 0.10 * least(verified_certs, 3) / 3.0 + 0.05 * skills_fit as experience_score,
      0.30 * coalesce(on_time_rate, 0.6) + 0.25 * coalesce(first_time_rate, 0.6) + 0.20 * availability_fit + 0.15 * track + 0.10 * skills_fit as delivery_score
    from parts
  ),
  ranked as (
    select scored.*,
      0.30 * skills_fit + 0.15 * coalesce(rate_fit, 0.7) + 0.15 * coalesce(level_fit, 0.7) + 0.15 * track
        + 0.15 * (coalesce(on_time_rate, 0.6) + coalesce(first_time_rate, 0.6)) / 2 + 0.10 * availability_fit as overall_score,
      rank() over (order by value_score desc, user_id) as value_rank,
      rank() over (order by experience_score desc, user_id) as experience_rank,
      rank() over (order by delivery_score desc, user_id) as delivery_rank
    from scored
  ),
  picked as (
    select ranked.*, row_number() over (order by overall_score desc, user_id) as overall_rank from ranked
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', user_id, 'display_name', display_name, 'professional_title', professional_title, 'profile_slug', profile_slug,
      'public_location', public_location, 'hourly_rate_minor', hourly_rate_minor, 'currency', currency,
      'experience_level', experience_level, 'availability_status', availability_status,
      'average_rating', round(rating::numeric, 2), 'completed_contracts', completed, 'years_experience', years,
      'is_verified', is_verified, 'verified_certifications', verified_certs,
      'skills_matched', skills_matched, 'skills_wanted', wanted, 'matched_skills', to_jsonb(matched_skill_names),
      'on_time_rate', round(on_time_rate, 2), 'first_time_rate', round(first_time_rate, 2), 'milestones_measured', measured,
      'invited', invited, 'applied', applied,
      'parts', jsonb_build_object('skills', round(skills_fit, 2), 'rate', round(rate_fit, 2), 'experience', round(level_fit, 2), 'track', round(track, 2), 'availability', availability_fit),
      'scores', jsonb_build_object('overall', round(overall_score * 100), 'value', round(value_score * 100), 'experience', round(experience_score * 100), 'delivery', round(delivery_score * 100)),
      'best_for', to_jsonb(array_remove(array[
        case when value_rank = 1 then 'value' end, case when experience_rank = 1 then 'experience' end, case when delivery_rank = 1 then 'delivery' end
      ], null))
    ) order by overall_score desc, user_id), '[]'::jsonb)
  into result
  from picked
  where overall_rank <= row_limit or value_rank = 1 or experience_rank = 1 or delivery_rank = 1;

  return jsonb_build_object(
    'job', jsonb_build_object('id', job_record.id, 'title', job_record.title, 'slug', job_record.slug, 'status', job_record.status,
      'engagement_type', job_record.engagement_type, 'experience_level', job_record.experience_level, 'category', job_record.category,
      'low_minor', low, 'high_minor', high, 'currency', job_record.currency, 'skills_wanted', wanted),
    'candidates', result
  );
end;
$$;

revoke all on function public.match_talent_for_job(uuid, integer) from public, anon, authenticated;
grant execute on function public.match_talent_for_job(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin usage view (metadata only, never chat text).
-- ---------------------------------------------------------------------------
create or replace function public.admin_ai_assistant_overview(p_limit integer default 25)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  row_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
begin
  perform public.require_admin_permission('marketplace.read', false);
  return jsonb_build_object(
    'flag_enabled', coalesce((select enabled from public.feature_flags where flag_key = 'ai_hiring_assistant'), false),
    'counts', jsonb_build_object(
      'threads', (select count(*) from public.ai_assistant_threads),
      'threads_7d', (select count(*) from public.ai_assistant_threads where created_at > now() - interval '7 days'),
      'clients_7d', (select count(distinct owner_user_id) from public.ai_assistant_threads where updated_at > now() - interval '7 days'),
      'jobs_posted', (select count(*) from public.ai_assistant_threads where status = 'posted'),
      'client_messages_24h', (select count(*) from public.ai_assistant_messages where role = 'user' and created_at > now() - interval '24 hours'),
      'match_runs', (select count(*) from public.ai_talent_match_runs),
      'match_runs_7d', (select count(*) from public.ai_talent_match_runs where created_at > now() - interval '7 days')
    ),
    'ai_requests_30d', (
      select coalesce(jsonb_object_agg(feature, counts), '{}'::jsonb) from (
        select feature, jsonb_build_object(
          'succeeded', count(*) filter (where status = 'succeeded'), 'failed', count(*) filter (where status = 'failed'),
          'refused', count(*) filter (where status = 'refused'), 'input_tokens', coalesce(sum(input_tokens), 0), 'output_tokens', coalesce(sum(output_tokens), 0)) as counts
        from public.ai_requests
        where feature in ('hiring_assistant', 'talent_match') and created_at > now() - interval '30 days'
        group by feature
      ) grouped
    ),
    'recent_threads', (
      select coalesce(jsonb_agg(item order by (item->>'updated_at') desc), '[]'::jsonb) from (
        select jsonb_build_object(
          'id', thread.id, 'owner_user_id', thread.owner_user_id,
          'owner_name', coalesce(nullif(profile.display_name, ''), nullif(profile.full_name, ''), 'Client'),
          'status', thread.status, 'draft_source', thread.draft_source,
          'message_count', (select count(*) from public.ai_assistant_messages message where message.thread_id = thread.id),
          'job_id', thread.job_id, 'job_title', job.title, 'job_status', job.status,
          'created_at', thread.created_at, 'updated_at', thread.updated_at) as item
        from public.ai_assistant_threads thread
        left join public.profiles profile on profile.id = thread.owner_user_id
        left join public.jobs job on job.id = thread.job_id
        order by thread.updated_at desc
        limit row_limit
      ) recent
    ),
    'recent_matches', (
      select coalesce(jsonb_agg(item order by (item->>'created_at') desc), '[]'::jsonb) from (
        select jsonb_build_object(
          'id', run.id, 'job_id', run.job_id, 'job_title', job.title, 'requested_by_user_id', run.requested_by_user_id,
          'requested_by_name', coalesce(nullif(requester.display_name, ''), nullif(requester.full_name, ''), 'Client'),
          'source', run.source, 'candidate_count', run.candidate_count, 'top_pick_user_id', run.top_pick_user_id,
          'top_pick_name', coalesce(nullif(pick.display_name, ''), nullif(pick.full_name, '')),
          'created_at', run.created_at) as item
        from public.ai_talent_match_runs run
        left join public.jobs job on job.id = run.job_id
        left join public.profiles requester on requester.id = run.requested_by_user_id
        left join public.profiles pick on pick.id = run.top_pick_user_id
        order by run.created_at desc
        limit row_limit
      ) recent
    )
  );
end;
$$;

revoke all on function public.admin_ai_assistant_overview(integer) from public, anon, authenticated;
grant execute on function public.admin_ai_assistant_overview(integer) to authenticated;

comment on table public.ai_assistant_threads is 'AI hiring assistant chats. Owner-only; written by the ai-hiring-assistant function. Admins see metadata only via admin_ai_assistant_overview.';
comment on table public.ai_assistant_messages is 'Messages in AI hiring assistant chats (client prompts, drafted job posts, talent matches). Owner-only.';
comment on table public.ai_talent_match_runs is 'One row per talent-match run from the AI hiring assistant: job, requester, AI or rules, top pick.';

-- The structured brief behind a job written with "Hire with AI": deliverables,
-- requirements, what is not included, the milestone plan and its "done means"
-- checklists. Only the assistant (service role) writes it, when the client
-- saves the job; the hiring team reads it with the job. The contract planner
-- and the milestone checklist suggestions start from it after hiring.
alter table public.jobs add column if not exists ai_brief jsonb;
alter table public.jobs drop constraint if exists jobs_ai_brief_check;
alter table public.jobs add constraint jobs_ai_brief_check
  check (ai_brief is null or (jsonb_typeof(ai_brief) = 'object' and pg_column_size(ai_brief) <= 65536));
comment on column public.jobs.ai_brief is 'Structured brief from the AI hiring assistant (deliverables, requirements, milestones with done-means). Written by the ai-hiring-assistant function only.';

create or replace function public.guard_job_ai_brief()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' and new.ai_brief is not null or tg_op = 'UPDATE' and new.ai_brief is distinct from old.ai_brief)
    and coalesce(auth.role(), '') <> 'service_role' and current_user not in ('postgres', 'supabase_admin') then
    raise exception 'The job brief is written by the hiring assistant only' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_job_ai_brief() from public, anon, authenticated;
drop trigger if exists jobs_guard_ai_brief on public.jobs;
create trigger jobs_guard_ai_brief before insert or update of ai_brief on public.jobs
for each row execute function public.guard_job_ai_brief();
