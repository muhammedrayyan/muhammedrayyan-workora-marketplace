-- Server-side locks for profiles that are not approved yet (draft, pending,
-- changes requested) or were not approved (rejected). Browsing, saving jobs,
-- editing the profile, messages, notifications, settings and drafts stay
-- available; marketplace actions below are blocked until approval.

create or replace function public.profile_is_approved(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles profile
    where profile.id = p_user_id
      and (profile.role = 'admin' or profile.profile_review_status = 'approved')
  )
$$;

revoke all on function public.profile_is_approved(uuid) from public, anon;
grant execute on function public.profile_is_approved(uuid) to authenticated, service_role;

create or replace function public.profile_approval_message(p_user_id uuid, p_action text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case coalesce((select profile_review_status from public.profiles where id = p_user_id), 'draft')
    when 'rejected' then 'Your profile was not approved, so you can''t ' || p_action || '. Contact GoWorkora support if you have questions.'
    when 'draft' then 'Your profile needs to be approved before you can ' || p_action || '. Finish your profile and submit it for approval.'
    when 'changes_requested' then 'Your profile needs to be approved before you can ' || p_action || '. Make the requested changes and resubmit your profile.'
    else 'Your profile needs to be approved before you can ' || p_action || '. Profiles are usually reviewed within 2 working days.'
  end
$$;

revoke all on function public.profile_approval_message(uuid, text) from public, anon, authenticated;
grant execute on function public.profile_approval_message(uuid, text) to service_role;

create or replace function public.enforce_profile_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  action_label text;
  other_party uuid;
begin
  if tg_table_name = 'payment_transactions' then
    -- Funding is prepared by the payment service on the client's behalf.
    if tg_op = 'INSERT' and new.transaction_type = 'funding'
      and (actor_id is not null or coalesce(auth.role(), '') = 'service_role')
      and not public.profile_is_approved(new.payer_user_id) then
      raise exception '%', public.profile_approval_message(new.payer_user_id, 'fund payments')
        using errcode = '42501', hint = 'profile_approval_required';
    end if;
    return new;
  end if;

  if actor_id is null or public.is_admin() then
    return new;
  end if;

  action_label := case tg_table_name
    when 'jobs' then case
      when new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then 'publish jobs'
      else null end
    when 'proposals' then case
      when new.status <> 'draft' and (tg_op = 'INSERT' or old.status = 'draft') then 'submit proposals'
      else null end
    when 'job_invitations' then case when tg_op = 'INSERT' then 'send invitations' else null end
    when 'proposal_offers' then case when tg_op = 'INSERT' then 'send offers' else null end
    when 'contracts' then case when tg_op = 'INSERT' then 'create contracts' else null end
    else null
  end;

  if action_label is null then
    return new;
  end if;
  if not public.profile_is_approved(actor_id) then
    raise exception '%', public.profile_approval_message(actor_id, action_label)
      using errcode = '42501', hint = 'profile_approval_required';
  end if;

  if tg_table_name = 'contracts' then
    other_party := case when new.client_user_id = actor_id then new.freelancer_user_id else new.client_user_id end;
    if not public.profile_is_approved(other_party) then
      raise exception 'The other person''s profile is not approved yet, so this contract can''t be created.'
        using errcode = '42501', hint = 'profile_approval_required';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_profile_approval() from public, anon, authenticated;

do $$
declare
  target text;
begin
  foreach target in array array['jobs', 'proposals', 'job_invitations', 'proposal_offers', 'contracts', 'payment_transactions']
  loop
    execute format('drop trigger if exists enforce_profile_approval on public.%I', target);
    execute format(
      'create trigger enforce_profile_approval before insert or update on public.%I for each row execute function public.enforce_profile_approval()',
      target
    );
  end loop;
end;
$$;

-- Contacting talent directly is an invitation to work: approved clients only.
create or replace function public.start_talent_conversation(p_freelancer_user_id uuid, p_message text, p_client_generated_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  normalized_message text := trim(coalesce(p_message, ''));
  conversation_id uuid;
begin
  if caller_id is null or public.current_user_role() <> 'client' then
    raise exception 'Only an active client may contact freelancer talent'
      using errcode = '42501';
  end if;
  if not public.profile_is_approved(caller_id) then
    raise exception '%', public.profile_approval_message(caller_id, 'contact freelancers')
      using errcode = '42501', hint = 'profile_approval_required';
  end if;
  if p_client_generated_id is null then
    raise exception 'A client message identifier is required'
      using errcode = '22023';
  end if;
  if length(normalized_message) not between 20 and 5000 then
    raise exception 'Your introduction must be between 20 and 5000 characters'
      using errcode = '22023';
  end if;

  conversation_id := public.ensure_direct_talent_conversation(caller_id, p_freelancer_user_id, null);
  perform public.send_conversation_message(conversation_id, normalized_message, p_client_generated_id, null, '[]'::jsonb);
  return conversation_id;
end;
$$;

revoke all on function public.start_talent_conversation(uuid, text, uuid) from public, anon;
grant execute on function public.start_talent_conversation(uuid, text, uuid) to authenticated, service_role;

-- Discoverability: only approved freelancers appear in talent search, the
-- public profile page, invitations and public assets.
create or replace function public.is_discoverable_freelancer(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles profile
    join public.freelancer_profiles freelancer on freelancer.user_id = profile.id
    where profile.id = p_user_id
      and profile.role = 'freelancer'
      and profile.account_status = 'active'
      and profile.onboarding_completed
      and profile.profile_review_status = 'approved'
      and profile.profile_visibility in ('marketplace', 'public')
      and length(trim(coalesce(freelancer.professional_title, ''))) >= 3
      and length(trim(coalesce(freelancer.bio, ''))) >= 20
      and coalesce(freelancer.hourly_rate_minor, 0) > 0
      and length(trim(coalesce(freelancer.profile_slug, ''))) > 0
      and freelancer.availability_status in ('available', 'limited', 'unavailable')
      and (
        select count(distinct freelancer_skill.skill_id)
        from public.freelancer_skills freelancer_skill
        join public.skills skill on skill.id = freelancer_skill.skill_id and skill.is_active
        where freelancer_skill.freelancer_user_id = profile.id
      ) >= 3
  )
$$;

create or replace function public.is_public_profile(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_active_workora_user(p_user_id)
    and exists (
      select 1
      from public.profiles as profile
      where profile.id = p_user_id
        and profile.profile_visibility in ('marketplace', 'public')
        and (profile.role <> 'freelancer' or profile.profile_review_status = 'approved')
    )
$$;

create or replace view public.freelancer_public_profiles with (security_barrier = true) as
 select profile.id as user_id,
    coalesce(nullif(profile.display_name, ''), profile.full_name) as display_name,
    profile.avatar_path,
        case profile.location_visibility
            when 'country' then profile.country_code
            when 'region' then nullif(profile.region, '')
            else null::text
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
    (freelancer.verification_status = 'verified') as is_verified,
    profile.is_demo,
    freelancer.primary_category,
    freelancer.years_experience
   from public.profiles profile
     join public.freelancer_profiles freelancer on freelancer.user_id = profile.id
  where profile.account_status = 'active'
    and profile.onboarding_completed
    and profile.profile_review_status = 'approved'
    and profile.profile_visibility in ('marketplace', 'public')
    and ((not profile.is_demo) or public.viewer_sees_demo());

create or replace view public.freelancer_directory with (security_barrier = true) as
 select p.id as user_id,
    coalesce(nullif(p.display_name, ''), p.full_name) as display_name,
    p.avatar_path,
    p.country_code,
    p.timezone,
    fp.professional_title,
    fp.bio,
    fp.hourly_rate_minor,
    fp.currency,
    fp.experience_level,
    fp.availability_status,
    fp.weekly_capacity_hours,
    fp.profile_slug,
    fp.verification_status,
    fp.average_rating,
    fp.completed_contracts_count
   from public.profiles p
     join public.freelancer_profiles fp on fp.user_id = p.id
  where p.account_status = 'active'
    and p.profile_review_status = 'approved'
    and p.profile_visibility in ('marketplace', 'public');

-- Talent search: add the approval condition to the existing search function
-- without restating its long body. Fails loudly if the expected filter moved.
do $$
declare
  definition text;
  target constant text := E'and profile.onboarding_completed\n      and profile.profile_visibility in (''marketplace'', ''public'')';
begin
  select pg_get_functiondef(procedure.oid) into definition
  from pg_proc procedure
  join pg_namespace namespace on namespace.oid = procedure.pronamespace
  where namespace.nspname = 'public' and procedure.proname = 'search_freelancers';

  if definition is null then
    raise exception 'search_freelancers was not found';
  end if;
  if position('profile.profile_review_status = ''approved''' in definition) > 0 then
    return;
  end if;
  if position(target in definition) = 0 then
    raise exception 'search_freelancers filter was not in the expected form';
  end if;
  definition := replace(
    definition,
    target,
    E'and profile.onboarding_completed\n      and profile.profile_review_status = ''approved''\n      and profile.profile_visibility in (''marketplace'', ''public'')'
  );
  execute definition;
end;
$$;

-- Reviewers need to see the profile photo of people awaiting approval.
drop policy if exists workora_profile_avatars_reviewer_select on storage.objects;
create policy workora_profile_avatars_reviewer_select on storage.objects
  for select to authenticated
  using (bucket_id = 'profile-avatars' and public.admin_has_permission('users.read'));
