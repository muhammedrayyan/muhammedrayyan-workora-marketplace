-- Proposal ranking for clients: a match score per proposal and a
-- "tailored vs generic" writing signal.
--
-- proposal_ai_signals holds how specific each cover letter is to its job
-- (tailoring_score 0-100, signal tailored/mixed/templated, short reasons).
-- It is written only by the assess-proposals edge function (service role),
-- either from Claude or, when AI is not configured, from a rule-based check
-- (source says which). Only people who can see the job's proposals on the
-- client side can read it; the freelancer never sees it. A signal is a hint
-- for the client, never a verdict, and the cover-letter hash lets the
-- function re-check a proposal whose text changed.
--
-- rank_job_proposals(job) scores every sent proposal against the job:
-- skills (30), bid versus budget (15), experience level (15), screening
-- answers (10), track record (15; new freelancers count as neutral) and tailoring (15, left out until a
-- signal exists, with the other weights scaled up). Each proposal comes
-- back with its parts and plain-language reasons.
--
-- Re-runnable: every statement is idempotent.

create table if not exists public.proposal_ai_signals (
  proposal_id uuid primary key references public.proposals(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  tailoring_score smallint not null check (tailoring_score between 0 and 100),
  signal text not null check (signal in ('tailored', 'mixed', 'templated')),
  reasons jsonb not null default '[]'::jsonb check (jsonb_typeof(reasons) = 'array' and jsonb_array_length(reasons) <= 5),
  source text not null check (source in ('ai', 'rules')),
  cover_letter_hash text not null check (length(cover_letter_hash) between 16 and 128),
  assessed_at timestamptz not null default now()
);
create index if not exists proposal_ai_signals_job_idx on public.proposal_ai_signals (job_id);

alter table public.proposal_ai_signals enable row level security;
alter table public.proposal_ai_signals force row level security;
revoke all on public.proposal_ai_signals from public, anon, authenticated;
grant select on public.proposal_ai_signals to authenticated;
grant all on public.proposal_ai_signals to service_role;

drop policy if exists proposal_ai_signals_select_job_team on public.proposal_ai_signals;
create policy proposal_ai_signals_select_job_team on public.proposal_ai_signals for select to authenticated
using (public.can_manage_job(job_id) or public.can_view_company_job(job_id));

-- The edge function logs each review run like the other AI features.
do $$
begin
  alter table public.ai_requests drop constraint if exists ai_requests_feature_check;
  alter table public.ai_requests add constraint ai_requests_feature_check
    check (feature in ('contract_plan', 'job_brief', 'progress_update', 'delivery_check', 'proposal_review'));
end $$;

create or replace function public.rank_job_proposals(p_job_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  job_record public.jobs%rowtype;
  job_skill_ids uuid[];
  required_questions text[];
  result jsonb;
begin
  if public.current_active_user() is null or not (public.can_manage_job(p_job_id) or public.can_view_company_job(p_job_id)) then
    raise exception 'Only the hiring team for this job can rank its proposals' using errcode = '42501';
  end if;
  select * into job_record from public.jobs where id = p_job_id;
  if not found then raise exception 'Job not found' using errcode = 'P0002'; end if;

  select coalesce(array_agg(skill_id), '{}') into job_skill_ids from public.job_skills where job_id = p_job_id;
  select coalesce(array_agg(question->>'id'), '{}') into required_questions
  from jsonb_array_elements(coalesce(job_record.screening_questions, '[]'::jsonb)) question
  where coalesce((question->>'required')::boolean, false);

  with sent as (
    select proposal.*
    from public.proposals proposal
    where proposal.job_id = p_job_id and proposal.status <> 'draft' and proposal.submitted_at is not null
  ),
  parts as (
    select
      sent.id as proposal_id,
      sent.status,
      -- Skills: share of the job's skills the freelancer lists.
      case when cardinality(job_skill_ids) = 0 then null else (
        select count(*)::numeric from public.freelancer_skills fs
        where fs.freelancer_user_id = sent.freelancer_user_id and fs.skill_id = any(job_skill_ids)
      ) / cardinality(job_skill_ids) end as skills_ratio,
      (select count(*) from public.freelancer_skills fs where fs.freelancer_user_id = sent.freelancer_user_id and fs.skill_id = any(job_skill_ids)) as skills_matched,
      cardinality(job_skill_ids) as skills_wanted,
      -- Bid against the budget or rate range.
      case when job_record.engagement_type = 'hourly' then sent.proposed_rate_minor else sent.proposed_budget_minor end as bid,
      case when job_record.engagement_type = 'hourly' then job_record.hourly_min_minor else job_record.budget_min_minor end as low,
      case when job_record.engagement_type = 'hourly' then coalesce(job_record.hourly_max_minor, job_record.hourly_min_minor) else coalesce(job_record.budget_max_minor, job_record.budget_min_minor) end as high,
      profile.experience_level as freelancer_level,
      coalesce(profile.average_rating, 0) as rating,
      coalesce(profile.completed_contracts_count, 0) as completed,
      -- Required screening questions with a real answer.
      case when cardinality(required_questions) = 0 then null else (
        select count(*)::numeric from unnest(required_questions) question_id
        where length(trim(coalesce(sent.answers->>question_id, ''))) >= 15
      ) / cardinality(required_questions) end as answers_ratio,
      signal.tailoring_score,
      signal.signal,
      signal.reasons as signal_reasons,
      signal.source as signal_source,
      signal.assessed_at
    from sent
    left join public.freelancer_profiles profile on profile.user_id = sent.freelancer_user_id
    left join public.proposal_ai_signals signal on signal.proposal_id = sent.id
  ),
  scored as (
    select parts.*,
      case
        when bid is null or bid <= 0 or high is null or high <= 0 then null
        when bid between coalesce(low, 0) and high then 1.0
        when bid < coalesce(low, 0) then 0.8
        else greatest(0, 1 - (bid - high)::numeric / high)
      end as rate_fit,
      case
        when job_record.experience_level is null or freelancer_level is null then null
        when (case freelancer_level when 'entry' then 1 when 'intermediate' then 2 else 3 end)
          >= (case job_record.experience_level when 'entry' then 1 when 'intermediate' then 2 else 3 end) then 1.0
        when (case job_record.experience_level when 'entry' then 1 when 'intermediate' then 2 else 3 end)
          - (case freelancer_level when 'entry' then 1 when 'intermediate' then 2 else 3 end) = 1 then 0.5
        else 0.0
      end as level_fit,
      -- New freelancers count as neutral, not as a bad record.
      case when completed = 0 then 0.5 else least(1.0, (least(rating, 5) / 5.0) * 0.6 + (least(completed, 10) / 10.0) * 0.4) end as track
    from parts
  ),
  weighted as (
    select scored.*,
      (coalesce(skills_ratio, 0) * 30 * (skills_ratio is not null)::int
        + coalesce(rate_fit, 0) * 15 * (rate_fit is not null)::int
        + coalesce(level_fit, 0) * 15 * (level_fit is not null)::int
        + coalesce(answers_ratio, 0) * 10 * (answers_ratio is not null)::int
        + track * 15
        + coalesce(tailoring_score, 0) / 100.0 * 15 * (tailoring_score is not null)::int)
      / nullif(30 * (skills_ratio is not null)::int + 15 * (rate_fit is not null)::int + 15 * (level_fit is not null)::int
        + 10 * (answers_ratio is not null)::int + 15 + 15 * (tailoring_score is not null)::int, 0) * 100 as score
    from scored
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'proposal_id', proposal_id,
      'score', round(coalesce(score, 0)),
      'parts', jsonb_build_object('skills', round(skills_ratio, 2), 'rate', round(rate_fit, 2), 'experience', round(level_fit, 2), 'answers', round(answers_ratio, 2), 'track', round(track, 2), 'tailoring', tailoring_score),
      'reasons', to_jsonb(array_remove(array[
        case when skills_wanted > 0 then skills_matched || ' of ' || skills_wanted || ' skills you asked for' end,
        case when rate_fit = 1 then 'Bid within your budget' when rate_fit = 0.8 then 'Bid below your budget' when rate_fit is not null and rate_fit < 1 then 'Bid above your budget' end,
        case when level_fit = 1 then 'Experience level matches' when level_fit is not null and level_fit < 1 then 'Less experienced than you asked for' end,
        case when answers_ratio = 1 then 'Answered every required question' when answers_ratio is not null and answers_ratio < 1 then 'Skipped or thin screening answers' end,
        case when completed > 0 and rating > 0 then round(rating::numeric, 1) || '★ from ' || completed || ' contract' || case when completed = 1 then '' else 's' end when completed = 0 then 'New to GoWorkora' end,
        case signal when 'tailored' then 'Written for this job' when 'templated' then 'Looks templated' end
      ], null)),
      'signal', signal,
      'signal_reasons', coalesce(signal_reasons, '[]'::jsonb),
      'signal_source', signal_source,
      'assessed_at', assessed_at,
      'status', status
    ) order by score desc nulls last), '[]'::jsonb)
  into result
  from weighted;
  return result;
end;
$$;

revoke all on function public.rank_job_proposals(uuid) from public, anon, authenticated;
grant execute on function public.rank_job_proposals(uuid) to authenticated;

comment on table public.proposal_ai_signals is 'How specific each proposal is to its job (tailored / mixed / templated) with reasons. Client-side hiring team only; written by the assess-proposals function.';
