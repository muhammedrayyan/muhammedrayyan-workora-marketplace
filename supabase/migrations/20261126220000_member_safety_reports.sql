-- F-2: members can file a safety report from a freelancer profile, a job page,
-- or the client panel on a job page. Reports go into the existing
-- public.user_reports table (no schema change); the admin queue and the
-- reporter outcome notification already work from that table.
--
-- subject types:
--   freelancer  p_subject_id = freelancer user id  -> reported_user_id
--   job         p_subject_id = job id              -> job_id
--   job_client  p_subject_id = job id              -> job_id + reported_user_id (the job's client)
-- category keys: scam_fraud, harassment, off_platform_payment,
--   fake_profile_or_job, inappropriate_content, other
-- An optional evidence link is appended to the description as
-- "Evidence link: <url>".

create or replace function public.submit_user_report(
  p_subject_type text,
  p_subject_id uuid,
  p_category text,
  p_details text,
  p_evidence_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  caller_role text := public.current_user_role();
  normalized_details text := btrim(coalesce(p_details, ''));
  normalized_url text := nullif(btrim(coalesce(p_evidence_url, '')), '');
  target_user_id uuid;
  target_job_id uuid;
  job_record public.jobs%rowtype;
  report_id uuid;
begin
  if caller_id is null or caller_role not in ('client', 'freelancer') then
    raise exception 'Sign in with an active client or freelancer account to report a safety concern'
      using errcode = '42501';
  end if;
  if p_category not in ('scam_fraud', 'harassment', 'off_platform_payment', 'fake_profile_or_job', 'inappropriate_content', 'other') then
    raise exception 'Choose what kind of problem you are reporting' using errcode = '22023';
  end if;
  if char_length(normalized_details) < 20 or char_length(normalized_details) > 2000 then
    raise exception 'Describe what happened in 20 to 2000 characters' using errcode = '22023';
  end if;
  if normalized_url is not null
     and (char_length(normalized_url) > 500 or normalized_url !~* '^https?://[^[:space:]]+$') then
    raise exception 'The evidence link must be a web address starting with https://' using errcode = '22023';
  end if;

  if p_subject_type = 'freelancer' then
    select profile.id into target_user_id
    from public.profiles as profile
    join public.freelancer_profiles as freelancer on freelancer.user_id = profile.id
    where profile.id = p_subject_id and profile.role = 'freelancer';
    if target_user_id is null then
      raise exception 'This profile could not be found' using errcode = 'P0002';
    end if;
  elsif p_subject_type in ('job', 'job_client') then
    select * into job_record from public.jobs where id = p_subject_id;
    if not found or not public.can_view_job(p_subject_id) then
      raise exception 'This job could not be found' using errcode = 'P0002';
    end if;
    target_job_id := job_record.id;
    if p_subject_type = 'job_client' then
      target_user_id := job_record.client_user_id;
    elsif job_record.client_user_id = caller_id then
      raise exception 'You cannot report yourself' using errcode = '22023', hint = 'report_self';
    end if;
  else
    raise exception 'Unsupported report subject' using errcode = '22023';
  end if;

  if target_user_id = caller_id then
    raise exception 'You cannot report yourself' using errcode = '22023', hint = 'report_self';
  end if;

  if exists (
    select 1 from public.user_reports as report
    where report.reporter_user_id = caller_id
      and report.status in ('submitted', 'triaged', 'investigating')
      and report.reported_user_id is not distinct from target_user_id
      and report.job_id is not distinct from target_job_id
  ) then
    raise exception 'You already reported this. Our safety team is reviewing it'
      using errcode = '23505', hint = 'report_duplicate';
  end if;

  if (
    select count(*) from public.user_reports as report
    where report.reporter_user_id = caller_id
      and report.created_at > now() - interval '24 hours'
  ) >= 10 then
    raise exception 'You have sent the maximum number of reports for today. Contact support if this is urgent'
      using errcode = '54000', hint = 'report_rate_limited';
  end if;

  insert into public.user_reports (reporter_user_id, reported_user_id, job_id, category, description)
  values (
    caller_id,
    target_user_id,
    target_job_id,
    p_category,
    normalized_details || case when normalized_url is null then '' else E'\n\nEvidence link: ' || normalized_url end
  )
  returning id into report_id;
  return report_id;
end;
$$;

revoke all on function public.submit_user_report(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_user_report(text, uuid, text, text, text) to authenticated;
