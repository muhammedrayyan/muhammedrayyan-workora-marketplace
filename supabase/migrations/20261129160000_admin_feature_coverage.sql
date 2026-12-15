-- Admin coverage for the 2026-11-29 marketplace features, plus two admin fixes.
--
-- 1. Speed: the admin_security_events read policy called two security-definer
--    functions for every row (1.5 s per Control Center load with ~1,300
--    events, and every admin page loads it twice). The calls are now wrapped
--    in sub-selects so Postgres evaluates them once per query.
-- 2. Wording: GoSparks are now "Sparks" in the admin permission catalogue
--    and the approval-threshold setting description.
-- 3. admin_rank_job_proposals: the client's match score and the tailored /
--    templated writing signal (rank_job_proposals), readable by
--    administrators with marketplace.read. The scoring block is copied
--    verbatim from 20261129140000_proposal_ranking.sql; a test keeps the two
--    in step.
-- 4. admin_marketplace_extras: per-row detail the resource lists do not carry
--    (job display options and budget, proposal signal / score / latest offer,
--    hourly-contract timesheet rules, timesheet entry source and edits).
-- 5. Timesheets: admin_set_timesheet_settings (lock / unlock manual time,
--    tracker capture mode) and admin_open_tracker_snapshots (reasoned,
--    audited access to the tracker's screenshots).
-- 6. Certifications: admin_user_certifications, admin_moderate_certification
--    (invalidate, remove, allow again) and freelancer_certification_blocks,
--    which stops a blocked credential link being verified again by the
--    verify-certification function.
-- 7. Reviews: admin_user_reviews, and admin_moderate_review now checks the
--    trust.manage permission with a recent authenticator code instead of
--    any administrator identity.
-- 8. Sparks packs: admin_sparks_packs and admin_update_sparks_pack.
--
-- Every write is security definer with an empty search_path, checks a
-- permission through require_admin_permission and records the reason with
-- append_admin_action. Re-runnable: every statement is idempotent.

-- ---------------------------------------------------------------------------
-- 1. Security events read policy: evaluate the session checks once.
-- ---------------------------------------------------------------------------
drop policy if exists admin_security_events_select_recent_admin on public.admin_security_events;
create policy admin_security_events_select_recent_admin on public.admin_security_events
for select to authenticated
using (
  (select public.has_recent_admin_verification())
  and (actor_user_id = (select auth.uid()) or (select public.admin_has_permission('security.read')))
);

-- ---------------------------------------------------------------------------
-- 2. Sparks wording in admin-visible catalogue text.
-- ---------------------------------------------------------------------------
update public.admin_permissions
set description = replace(description, 'GoSparks', 'Sparks')
where description like '%GoSparks%';

update public.platform_settings
set description = replace(description, 'GoSparks', 'Sparks')
where key = 'admin.gosparks_approval_threshold' and description like '%GoSparks%';

-- ---------------------------------------------------------------------------
-- 3. Proposal ranking for administrators.
-- ---------------------------------------------------------------------------
create or replace function public.admin_rank_job_proposals(p_job_id uuid)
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
  perform public.require_admin_permission('marketplace.read', false);
  select * into job_record from public.jobs where id = p_job_id;
  if not found then raise exception 'Job not found' using errcode = 'P0002'; end if;

  -- BEGIN scoring copied from rank_job_proposals (keep in step).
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
  -- END scoring copied from rank_job_proposals.
  return result;
end;
$$;

revoke all on function public.admin_rank_job_proposals(uuid) from public, anon, authenticated;
grant execute on function public.admin_rank_job_proposals(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Extra detail for the marketplace resource lists, keyed by record id.
-- ---------------------------------------------------------------------------
create or replace function public.admin_marketplace_extras(p_resource text, p_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ids uuid[] := coalesce(p_ids, '{}'::uuid[]);
  result jsonb := '{}'::jsonb;
  job_value uuid;
  ranking jsonb;
begin
  perform public.require_admin_permission('marketplace.read', false);
  if cardinality(ids) > 100 then
    raise exception 'Send up to 100 records at a time' using errcode = '22023';
  end if;

  if p_resource = 'jobs' then
    select coalesce(jsonb_object_agg(job.id, jsonb_build_object(
      'show_engagement', job.show_engagement,
      'show_budget', job.show_budget,
      'engagement_type', job.engagement_type,
      'experience_level', job.experience_level,
      'budget_min_minor', job.budget_min_minor,
      'budget_max_minor', job.budget_max_minor,
      'hourly_min_minor', job.hourly_min_minor,
      'hourly_max_minor', job.hourly_max_minor,
      'currency', job.currency,
      'proposals', (select count(*) from public.proposals proposal
        where proposal.job_id = job.id and proposal.status <> 'draft'),
      'invitations', (select count(*) from public.job_invitations invitation where invitation.job_id = job.id),
      'offers', (select count(*) from public.proposal_offers offer
        join public.proposals proposal on proposal.id = offer.proposal_id where proposal.job_id = job.id),
      'signals', (select count(*) from public.proposal_ai_signals signal where signal.job_id = job.id)
    )), '{}'::jsonb)
    into result
    from public.jobs job
    where job.id = any(ids);

  elsif p_resource = 'proposals' then
    select coalesce(jsonb_object_agg(proposal.id, jsonb_build_object(
      'signal', signal.signal,
      'tailoring_score', signal.tailoring_score,
      'signal_reasons', coalesce(signal.reasons, '[]'::jsonb),
      'signal_source', signal.source,
      'assessed_at', signal.assessed_at,
      'offers', (select count(*) from public.proposal_offers offer where offer.proposal_id = proposal.id),
      'offer', (
        select jsonb_build_object('id', offer.id, 'status', offer.status,
          'offered_rate_minor', offer.offered_rate_minor, 'offered_budget_minor', offer.offered_budget_minor,
          'currency', offer.currency, 'created_at', offer.created_at, 'responded_at', offer.responded_at)
        from public.proposal_offers offer
        where offer.proposal_id = proposal.id
        order by offer.created_at desc
        limit 1
      )
    )), '{}'::jsonb)
    into result
    from public.proposals proposal
    left join public.proposal_ai_signals signal on signal.proposal_id = proposal.id
    where proposal.id = any(ids);

    -- The client's match score and position, one ranking per job on the page.
    for job_value in
      select distinct proposal.job_id from public.proposals proposal
      where proposal.id = any(ids) and proposal.status <> 'draft' and proposal.submitted_at is not null
    loop
      ranking := coalesce(public.admin_rank_job_proposals(job_value), '[]'::jsonb);
      select result || coalesce(jsonb_object_agg(ranked.item ->> 'proposal_id',
          coalesce(result -> (ranked.item ->> 'proposal_id'), '{}'::jsonb) || jsonb_build_object(
            'score', ranked.item -> 'score',
            'parts', ranked.item -> 'parts',
            'reasons', ranked.item -> 'reasons',
            'rank', ranked.position,
            'ranked', jsonb_array_length(ranking))), '{}'::jsonb)
      into result
      from jsonb_array_elements(ranking) with ordinality as ranked(item, position)
      where (ranked.item ->> 'proposal_id')::uuid = any(ids);
    end loop;

  elsif p_resource = 'contracts' then
    select coalesce(jsonb_object_agg(contract.id, jsonb_build_object(
      'contract_type', contract.contract_type,
      'timesheet', case when contract.contract_type = 'hourly' then jsonb_build_object(
        'edits_locked', coalesce(settings.edits_locked, false),
        'capture_mode', coalesce(settings.capture_mode, 'active_screen'),
        'webcam_consent', coalesce(settings.webcam_consent, false),
        'webcam_consent_at', settings.webcam_consent_at,
        'effective_capture_mode', case
          when coalesce(settings.capture_mode, 'active_screen') = 'all_displays_webcam'
            and not coalesce(settings.webcam_consent, false) then 'all_displays'
          else coalesce(settings.capture_mode, 'active_screen') end,
        'updated_at', settings.updated_at,
        'entries', (select count(*) from public.work_diary_entries entry
          where entry.contract_id = contract.id and entry.status <> 'void'),
        'minutes', (select coalesce(sum(entry.minutes), 0) from public.work_diary_entries entry
          where entry.contract_id = contract.id and entry.status <> 'void'),
        'edited_entries', (select count(*) from public.work_diary_entries entry
          where entry.contract_id = contract.id and entry.edited_at is not null and entry.status <> 'void'),
        'tracked_entries', (select count(*) from public.work_diary_entries entry
          where entry.contract_id = contract.id and entry.source = 'tracker' and entry.status <> 'void'),
        'snapshots', (select count(*) from public.tracker_snapshots snapshot where snapshot.contract_id = contract.id),
        'last_snapshot_at', (select max(snapshot.captured_at) from public.tracker_snapshots snapshot
          where snapshot.contract_id = contract.id)
      ) end
    )), '{}'::jsonb)
    into result
    from public.contracts contract
    left join public.contract_timesheet_settings settings on settings.contract_id = contract.id
    where contract.id = any(ids);

  elsif p_resource = 'work-diaries' then
    select coalesce(jsonb_object_agg(entry.id, jsonb_build_object(
      'source', entry.source,
      'original_minutes', entry.original_minutes,
      'edited_at', entry.edited_at,
      'memo', left(coalesce(entry.memo, ''), 500),
      'edits_locked', coalesce(settings.edits_locked, false),
      'capture_mode', coalesce(settings.capture_mode, 'active_screen')
    )), '{}'::jsonb)
    into result
    from public.work_diary_entries entry
    left join public.contract_timesheet_settings settings on settings.contract_id = entry.contract_id
    where entry.id = any(ids);

  else
    raise exception 'Unsupported administrator resource' using errcode = '22023';
  end if;
  return coalesce(result, '{}'::jsonb);
end;
$$;

revoke all on function public.admin_marketplace_extras(text, uuid[]) from public, anon, authenticated;
grant execute on function public.admin_marketplace_extras(text, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Timesheet rules and tracker snapshots.
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_timesheet_settings(
  p_contract_id uuid,
  p_edits_locked boolean default null,
  p_capture_mode text default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  contract_record public.contracts%rowtype;
  before_value jsonb;
  after_value jsonb;
  next_mode text := nullif(lower(trim(coalesce(p_capture_mode, ''))), '');
  lock_changed boolean;
  mode_changed boolean;
begin
  perform public.require_admin_permission('marketplace.moderate', true);
  if length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Enter a reason of at least 10 characters' using errcode = '22023';
  end if;
  if next_mode is not null and next_mode not in ('off', 'active_screen', 'all_displays', 'all_displays_webcam') then
    raise exception 'Choose off, active screen, all displays, or all displays with webcam' using errcode = '22023';
  end if;
  select * into contract_record from public.contracts where id = p_contract_id for update;
  if not found then raise exception 'Contract was not found' using errcode = 'P0002'; end if;
  if contract_record.contract_type <> 'hourly' then
    raise exception 'Timesheets apply to hourly contracts only' using errcode = '23514';
  end if;

  select to_jsonb(settings) into before_value
  from public.contract_timesheet_settings settings where settings.contract_id = p_contract_id;
  before_value := coalesce(before_value, jsonb_build_object('contract_id', p_contract_id,
    'edits_locked', false, 'capture_mode', 'active_screen', 'webcam_consent', false));
  lock_changed := p_edits_locked is not null and p_edits_locked is distinct from (before_value ->> 'edits_locked')::boolean;
  mode_changed := next_mode is not null and next_mode is distinct from (before_value ->> 'capture_mode');
  if not lock_changed and not mode_changed then
    raise exception 'The timesheet already uses these settings' using errcode = '23514';
  end if;

  insert into public.contract_timesheet_settings (contract_id, edits_locked, capture_mode, updated_by_user_id, updated_at)
  values (p_contract_id, coalesce(p_edits_locked, false), coalesce(next_mode, 'active_screen'), auth.uid(), now())
  on conflict (contract_id) do update
    set edits_locked = coalesce(p_edits_locked, public.contract_timesheet_settings.edits_locked),
        capture_mode = coalesce(next_mode, public.contract_timesheet_settings.capture_mode),
        updated_by_user_id = auth.uid(),
        updated_at = now();
  select to_jsonb(settings) into after_value
  from public.contract_timesheet_settings settings where settings.contract_id = p_contract_id;

  if lock_changed then
    insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
    values (p_contract_id, auth.uid(), case when p_edits_locked then 'timesheet_locked' else 'timesheet_unlocked' end,
      jsonb_build_object('source', 'administrator'));
    insert into public.notifications (user_id, notification_type, title, body, action_url, data)
    select participant, 'contract_timesheet_lock',
      case when p_edits_locked then 'Timesheet editing locked' else 'Timesheet editing unlocked' end,
      'GoWorkora support ' || case when p_edits_locked then 'locked manual time for ' else 'unlocked manual time for ' end
        || contract_record.title || '.',
      '#contracts/' || p_contract_id::text,
      jsonb_build_object('contract_id', p_contract_id, 'source', 'administrator')
    from unnest(array[contract_record.client_user_id, contract_record.freelancer_user_id]) as participant;
    perform public.append_admin_action(
      case when p_edits_locked then 'timesheet.locked' else 'timesheet.unlocked' end,
      'contract_timesheet_settings', p_contract_id, contract_record.freelancer_user_id, p_reason,
      before_value, after_value, jsonb_build_object('client_user_id', contract_record.client_user_id));
  end if;
  if mode_changed then
    insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
    values (p_contract_id, auth.uid(), 'tracker_capture_changed',
      jsonb_build_object('capture_mode', next_mode, 'reason', replace(next_mode, '_', ' '), 'source', 'administrator'));
    perform public.append_admin_action('timesheet.capture_changed',
      'contract_timesheet_settings', p_contract_id, contract_record.freelancer_user_id, p_reason,
      before_value, after_value, jsonb_build_object('capture_mode', next_mode));
  end if;
  return public.contract_timesheet_rules(p_contract_id);
end;
$$;

revoke all on function public.admin_set_timesheet_settings(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.admin_set_timesheet_settings(uuid, boolean, text, text) to authenticated;

-- Screenshots are personal: each look is reasoned and audited. The files
-- themselves are signed by the browser (the bucket already lets
-- administrators read them).
create or replace function public.admin_open_tracker_snapshots(p_contract_id uuid, p_reason text, p_limit integer default 60)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  contract_record public.contracts%rowtype;
  rows_value jsonb;
  total_value bigint;
begin
  perform public.require_admin_permission('marketplace.moderate', true);
  if length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Enter a reason of at least 10 characters' using errcode = '22023';
  end if;
  select * into contract_record from public.contracts where id = p_contract_id;
  if not found then raise exception 'Contract was not found' using errcode = 'P0002'; end if;
  select count(*) into total_value from public.tracker_snapshots where contract_id = p_contract_id;
  select coalesce(jsonb_agg(to_jsonb(item) order by item.captured_at desc), '[]'::jsonb) into rows_value
  from (
    select snapshot.id, snapshot.captured_at, snapshot.kind, snapshot.display_index,
      snapshot.file_path, snapshot.activity_percent
    from public.tracker_snapshots snapshot
    where snapshot.contract_id = p_contract_id
    order by snapshot.captured_at desc
    limit least(greatest(coalesce(p_limit, 60), 1), 200)
  ) item;
  perform public.append_admin_action('timesheet.snapshots_viewed', 'tracker_snapshots', p_contract_id,
    contract_record.freelancer_user_id, p_reason, null, null, jsonb_build_object('shown', jsonb_array_length(rows_value), 'total', total_value));
  return jsonb_build_object('contract_id', p_contract_id, 'title', contract_record.title,
    'total', total_value, 'rows', rows_value);
end;
$$;

revoke all on function public.admin_open_tracker_snapshots(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.admin_open_tracker_snapshots(uuid, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Certifications.
-- ---------------------------------------------------------------------------
create table if not exists public.freelancer_certification_blocks (
  id uuid primary key default gen_random_uuid(),
  credential_url text not null unique check (length(credential_url) between 10 and 2048),
  freelancer_user_id uuid references auth.users(id) on delete set null,
  title text,
  reason text not null check (length(trim(reason)) between 10 and 1000),
  blocked_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.freelancer_certification_blocks enable row level security;
alter table public.freelancer_certification_blocks force row level security;
revoke all on public.freelancer_certification_blocks from public, anon, authenticated;
grant select on public.freelancer_certification_blocks to service_role;

comment on table public.freelancer_certification_blocks is
  'Credential links an administrator invalidated or removed. A blocked link can never be marked verified again until an administrator allows it.';

-- Whoever writes the row (the verify-certification function uses the service
-- role), a blocked link is never stored as verified.
create or replace function public.enforce_certification_blocks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.verification_status = 'verified' and exists (
    select 1 from public.freelancer_certification_blocks block where block.credential_url = new.credential_url
  ) then
    new.verification_status := 'failed';
    new.verified_at := null;
    new.verification_detail := jsonb_build_object(
      'reason', 'GoWorkora removed this credential after a review. Contact support if you think this is a mistake.',
      'blocked', true,
      'checked_at', now());
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_certification_blocks() from public, anon, authenticated;

drop trigger if exists enforce_certification_blocks on public.freelancer_certifications;
create trigger enforce_certification_blocks before insert or update on public.freelancer_certifications
  for each row execute function public.enforce_certification_blocks();

create or replace function public.admin_user_certifications(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('users.read', false);
  return jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', cert.id,
        'provider', cert.provider,
        'credential_url', cert.credential_url,
        'title', cert.title,
        'issuer', cert.issuer,
        'issued_on', cert.issued_on,
        'expires_on', cert.expires_on,
        'verification_status', cert.verification_status,
        'verified_at', cert.verified_at,
        'reason', cert.verification_detail ->> 'reason',
        'earner_name', cert.verification_detail ->> 'earner_name',
        'matched_by', cert.verification_detail ->> 'matched_by',
        'checked_at', cert.verification_detail ->> 'checked_at',
        'blocked', exists (select 1 from public.freelancer_certification_blocks block where block.credential_url = cert.credential_url),
        'created_at', cert.created_at
      ) order by cert.display_order, cert.created_at)
      from public.freelancer_certifications cert
      where cert.freelancer_user_id = p_user_id
    ), '[]'::jsonb),
    'blocks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', block.id, 'credential_url', block.credential_url, 'title', block.title,
        'reason', block.reason, 'created_at', block.created_at,
        'blocked_by', public.admin_display_name(block.blocked_by_user_id)
      ) order by block.created_at desc)
      from public.freelancer_certification_blocks block
      where block.freelancer_user_id = p_user_id
    ), '[]'::jsonb),
    'can_manage', public.admin_has_permission('users.review')
  );
end;
$$;

revoke all on function public.admin_user_certifications(uuid) from public, anon, authenticated;
grant execute on function public.admin_user_certifications(uuid) to authenticated;

create or replace function public.admin_moderate_certification(p_certification_id uuid, p_action text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cert public.freelancer_certifications%rowtype;
  after_value jsonb;
begin
  perform public.require_admin_permission('users.review', true);
  if p_action not in ('invalidate', 'remove') then
    raise exception 'Choose invalidate or remove' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Enter a reason of at least 10 characters' using errcode = '22023';
  end if;
  select * into cert from public.freelancer_certifications where id = p_certification_id for update;
  if not found then raise exception 'Certification was not found' using errcode = 'P0002'; end if;
  if p_action = 'invalidate' and cert.verification_status = 'failed'
    and exists (select 1 from public.freelancer_certification_blocks block where block.credential_url = cert.credential_url) then
    raise exception 'This certification is already invalidated' using errcode = '23514';
  end if;

  insert into public.freelancer_certification_blocks (credential_url, freelancer_user_id, title, reason, blocked_by_user_id)
  values (cert.credential_url, cert.freelancer_user_id, cert.title, trim(p_reason), auth.uid())
  on conflict (credential_url) do update
    set reason = excluded.reason, blocked_by_user_id = excluded.blocked_by_user_id,
        freelancer_user_id = excluded.freelancer_user_id, title = coalesce(excluded.title, public.freelancer_certification_blocks.title),
        created_at = now();

  if p_action = 'invalidate' then
    update public.freelancer_certifications
    set verification_status = 'failed',
        verified_at = null,
        verification_detail = jsonb_build_object(
          'reason', 'GoWorkora removed this credential after a review. Contact support if you think this is a mistake.',
          'blocked', true, 'checked_at', now())
    where id = cert.id
    returning to_jsonb(public.freelancer_certifications.*) into after_value;
  else
    delete from public.freelancer_certifications where id = cert.id;
    after_value := null;
  end if;

  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (cert.freelancer_user_id, 'certification_moderated',
    case when p_action = 'invalidate' then 'A certification is no longer verified' else 'A certification was removed' end,
    coalesce(nullif(cert.title, ''), 'One of your certifications')
      || case when p_action = 'invalidate' then ' no longer shows as verified on your profile' else ' was removed from your profile' end
      || ' after a GoWorkora review. Contact support if you think this is a mistake.',
    '#profile/edit', jsonb_build_object('certification_id', cert.id));

  perform public.append_admin_action(
    case when p_action = 'invalidate' then 'certification.invalidated' else 'certification.removed' end,
    'freelancer_certifications', cert.id, cert.freelancer_user_id, p_reason,
    to_jsonb(cert) - 'verification_detail', after_value - 'verification_detail',
    jsonb_build_object('provider', cert.provider, 'credential_url', cert.credential_url));
  return jsonb_build_object('id', cert.id, 'action', p_action);
end;
$$;

revoke all on function public.admin_moderate_certification(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_moderate_certification(uuid, text, text) to authenticated;

-- Lets a blocked credential link be verified again (the freelancer re-checks it).
create or replace function public.admin_release_certification_block(p_block_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  block_record public.freelancer_certification_blocks%rowtype;
begin
  perform public.require_admin_permission('users.review', true);
  if length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Enter a reason of at least 10 characters' using errcode = '22023';
  end if;
  delete from public.freelancer_certification_blocks where id = p_block_id returning * into block_record;
  if not found then raise exception 'Block was not found' using errcode = 'P0002'; end if;
  perform public.append_admin_action('certification.allowed', 'freelancer_certification_blocks', p_block_id,
    block_record.freelancer_user_id, p_reason, to_jsonb(block_record), null,
    jsonb_build_object('credential_url', block_record.credential_url));
end;
$$;

revoke all on function public.admin_release_certification_block(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_release_certification_block(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Reviews.
-- ---------------------------------------------------------------------------
create or replace function public.admin_user_reviews(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('trust.read', false);
  return jsonb_build_object(
    'received', coalesce((select jsonb_agg(to_jsonb(item) order by item.created_at desc) from (
      select review.id, review.contract_id, contract.title as contract_title, review.direction,
        review.reviewer_user_id as other_user_id, public.admin_display_name(review.reviewer_user_id) as other_name,
        review.rating, review.title, left(review.body, 600) as body, review.status, review.visibility,
        review.published_at, review.hidden_at, review.hidden_reason, review.created_at
      from public.reviews review
      left join public.contracts contract on contract.id = review.contract_id
      where review.reviewee_user_id = p_user_id
      order by review.created_at desc limit 25) item), '[]'::jsonb),
    'given', coalesce((select jsonb_agg(to_jsonb(item) order by item.created_at desc) from (
      select review.id, review.contract_id, contract.title as contract_title, review.direction,
        review.reviewee_user_id as other_user_id, public.admin_display_name(review.reviewee_user_id) as other_name,
        review.rating, review.title, left(review.body, 600) as body, review.status, review.visibility,
        review.published_at, review.hidden_at, review.hidden_reason, review.created_at
      from public.reviews review
      left join public.contracts contract on contract.id = review.contract_id
      where review.reviewer_user_id = p_user_id
      order by review.created_at desc limit 25) item), '[]'::jsonb),
    'can_manage', public.admin_has_permission('trust.manage')
  );
end;
$$;

revoke all on function public.admin_user_reviews(uuid) from public, anon, authenticated;
grant execute on function public.admin_user_reviews(uuid) to authenticated;

-- Same behaviour as before, but gated by the trust.manage permission and a
-- recent authenticator code rather than any administrator identity.
create or replace function public.admin_moderate_review(p_review_id uuid, p_action text, p_reason text)
returns public.reviews
language plpgsql
security definer
set search_path = ''
as $$
declare before_row public.reviews%rowtype; after_row public.reviews%rowtype;
begin
  perform public.require_admin_permission('trust.manage', true);
  if p_action not in ('hide','restore') then raise exception 'Moderation action must be hide or restore' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'Enter a reason of at least 10 characters' using errcode = '22023'; end if;
  select * into before_row from public.reviews where id = p_review_id for update;
  if not found then raise exception 'Review not found' using errcode = 'P0002'; end if;
  if p_action = 'hide' and before_row.status = 'hidden' then raise exception 'This review is already hidden' using errcode = '23514'; end if;
  if p_action = 'restore' and before_row.status <> 'hidden' then raise exception 'Only a hidden review can be restored' using errcode = '23514'; end if;
  if p_action = 'restore' and before_row.published_at is null then raise exception 'An unpublished review cannot be restored publicly' using errcode = '23514'; end if;
  update public.reviews set status = case when p_action = 'hide' then 'hidden' else 'published' end,
    hidden_at = case when p_action = 'hide' then now() else null end,
    hidden_by_user_id = case when p_action = 'hide' then auth.uid() else null end,
    hidden_reason = case when p_action = 'hide' then trim(p_reason) else null end,
    updated_at = now()
  where id = p_review_id returning * into after_row;
  perform public.recalculate_user_review_aggregate(after_row.reviewee_user_id);
  perform public.append_admin_action('review.' || p_action, 'reviews', p_review_id, after_row.reviewee_user_id, p_reason, to_jsonb(before_row), to_jsonb(after_row));
  return after_row;
end;
$$;

revoke all on function public.admin_moderate_review(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_moderate_review(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Sparks packs.
-- ---------------------------------------------------------------------------
create or replace function public.admin_sparks_packs()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('credits.read', false);
  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(item) order by item.sort_order, item.code) from (
      select pack.id, pack.code, pack.name, pack.description, pack.credits, pack.amount_minor, pack.currency,
        pack.is_active, pack.is_test_mode, pack.sort_order, pack.updated_at,
        (select count(*) from public.gospark_purchases purchase where purchase.pack_id = pack.id and purchase.status = 'succeeded') as purchases,
        (select coalesce(sum(purchase.amount_minor), 0) from public.gospark_purchases purchase where purchase.pack_id = pack.id and purchase.status = 'succeeded') as revenue_minor
      from public.gospark_packs pack) item), '[]'::jsonb),
    'can_manage', public.admin_has_permission('finance.adjust')
  );
end;
$$;

revoke all on function public.admin_sparks_packs() from public, anon, authenticated;
grant execute on function public.admin_sparks_packs() to authenticated;

create or replace function public.admin_update_sparks_pack(
  p_pack_id uuid,
  p_name text default null,
  p_credits integer default null,
  p_amount_minor integer default null,
  p_is_active boolean default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_value jsonb;
  after_value jsonb;
begin
  perform public.require_admin_permission('finance.adjust', true);
  if length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Enter a reason of at least 10 characters' using errcode = '22023';
  end if;
  if p_name is not null and length(trim(p_name)) not between 2 and 80 then
    raise exception 'Use a pack name of 2 to 80 characters' using errcode = '22023';
  end if;
  if p_credits is not null and p_credits not between 1 and 10000 then
    raise exception 'A pack holds 1 to 10,000 Sparks' using errcode = '22023';
  end if;
  if p_amount_minor is not null and p_amount_minor not between 50 and 1000000 then
    raise exception 'Set a price between $0.50 and $10,000' using errcode = '22023';
  end if;
  select to_jsonb(pack) into before_value from public.gospark_packs pack where pack.id = p_pack_id for update;
  if before_value is null then raise exception 'Sparks pack was not found' using errcode = 'P0002'; end if;
  update public.gospark_packs set
    name = coalesce(nullif(trim(p_name), ''), name),
    credits = coalesce(p_credits, credits),
    amount_minor = coalesce(p_amount_minor, amount_minor),
    is_active = coalesce(p_is_active, is_active),
    updated_at = now()
  where id = p_pack_id
  returning to_jsonb(public.gospark_packs.*) into after_value;
  if after_value - 'updated_at' = before_value - 'updated_at' then
    raise exception 'Nothing changed on this pack' using errcode = '23514';
  end if;
  perform public.append_admin_action('sparks_pack.updated', 'gospark_packs', p_pack_id, null, p_reason,
    before_value, after_value);
  return after_value;
end;
$$;

revoke all on function public.admin_update_sparks_pack(uuid, text, integer, integer, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_update_sparks_pack(uuid, text, integer, integer, boolean, text) to authenticated;
