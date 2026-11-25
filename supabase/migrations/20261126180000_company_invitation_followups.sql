-- QA round 2 follow-ups for company invitations (2026-11-26).
--
-- N-3: a person invited before they had an account can see the invitation on
--      the account-type screen (before any profile exists), join as a client
--      in one step, or decline it and carry on normally. Someone who joined a
--      company by invitation is not asked to describe that company during
--      onboarding: its owner manages those details.
--
-- N-4: invitations to an email that belongs to a freelancer or administrator
--      account can never be accepted. They are stored as 'unavailable': never
--      notified, never shown to that account, never acceptable. To the person
--      who sent them they look exactly like an invitation nobody has answered
--      yet ("Waiting for a reply", then "Expired" after 14 days). Showing a
--      different status would tell the inviter which emails belong to
--      non-client accounts, which is the probing H-4 closed.
--
-- Additive: no data is removed.

alter table public.company_invitations drop constraint if exists company_invitations_status_check;
alter table public.company_invitations add constraint company_invitations_status_check
  check (status in ('pending', 'accepted', 'declined', 'revoked', 'expired', 'unavailable'));

-- Invitations already sent to non-client accounts.
update public.company_invitations invitation
set status = 'unavailable'
where invitation.status = 'pending'
  and exists (
    select 1 from public.profiles profile
    join auth.users account on account.id = profile.id
    where lower(account.email) = invitation.email and profile.role <> 'client'
  );

create or replace function public.invite_company_member(
  p_company_id uuid,
  p_email text,
  p_role text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := public.current_active_user();
  normalized_email text := lower(trim(coalesce(p_email, '')));
  normalized_role text := lower(trim(coalesce(p_role, '')));
  company_name text;
  invitation_id uuid;
  recent_count integer;
  recipient uuid;
  recipient_role text;
begin
  if actor is null
     or not (public.is_admin() or public.is_company_member(p_company_id, array['owner', 'admin']::text[])) then
    raise exception 'Only company owners and administrators can invite teammates' using errcode = '42501';
  end if;
  if normalized_role not in ('admin', 'hiring_manager', 'recruiter', 'viewer', 'billing', 'member') then
    raise exception 'Select a supported company role' using errcode = '22023';
  end if;
  if length(normalized_email) not between 3 and 320 or normalized_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;

  select company.name into company_name from public.companies company where company.id = p_company_id;
  if company_name is null then
    raise exception 'Company is unavailable' using errcode = 'P0002';
  end if;

  select count(*) into recent_count
  from public.company_invitations invitation
  where invitation.company_id = p_company_id
    and invitation.created_at > now() - interval '1 day';
  if recent_count >= 50 then
    raise exception 'Too many invitations today. Try again tomorrow.' using errcode = '54000';
  end if;

  update public.company_invitations
  set status = 'expired'
  where company_id = p_company_id and email = normalized_email
    and status in ('pending', 'unavailable') and expires_at <= now();

  select profile.id, profile.role into recipient, recipient_role
  from public.profiles profile
  join auth.users account on account.id = profile.id
  where lower(account.email) = normalized_email
    and profile.id <> actor
  limit 1;

  if recipient is not null and recipient_role <> 'client' then
    -- Not deliverable. Stored and answered exactly like any other invitation.
    update public.company_invitations
    set role = normalized_role, invited_by = actor, expires_at = now() + interval '14 days', updated_at = now()
    where company_id = p_company_id and email = normalized_email and status = 'unavailable'
    returning id into invitation_id;
    if invitation_id is null then
      insert into public.company_invitations (company_id, email, role, invited_by, status)
      values (p_company_id, normalized_email, normalized_role, actor, 'unavailable')
      returning id into invitation_id;
    end if;
  else
    insert into public.company_invitations (company_id, email, role, invited_by)
    values (p_company_id, normalized_email, normalized_role, actor)
    on conflict (company_id, email) where status = 'pending'
    do update set role = excluded.role, invited_by = excluded.invited_by,
      expires_at = now() + interval '14 days', updated_at = now()
    returning id into invitation_id;

    if recipient is not null and exists (
      select 1 from auth.users account where account.id = recipient and account.email_confirmed_at is not null
    ) then
      insert into public.notifications (user_id, notification_type, title, body, action_url, data, dedupe_key)
      values (
        recipient, 'company_invitation', 'You’re invited to join ' || left(company_name, 120),
        'Accept or decline the invitation from your company team page.',
        '#company/members', jsonb_build_object('company_id', p_company_id, 'invitation_id', invitation_id),
        'company-invitation:' || invitation_id::text
      )
      on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
    end if;
  end if;

  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, context)
  values (actor, 'company_invitation.sent', 'company_invitations', invitation_id,
    jsonb_build_object('company_id', p_company_id, 'role', normalized_role));

  return jsonb_build_object('status', 'sent');
end;
$$;

-- The inviter's view: an undeliverable invitation reads like an unanswered one.
create or replace function public.list_company_invitations(p_company_id uuid)
returns table (
  id uuid,
  email text,
  role text,
  status text,
  invited_by_name text,
  created_at timestamptz,
  expires_at timestamptz,
  responded_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.current_active_user() is null or not public.can_manage_company(p_company_id) then
    raise exception 'Company invitations are not available' using errcode = '42501';
  end if;
  return query
  select invitation.id, invitation.email, invitation.role,
    case
      when invitation.status in ('pending', 'unavailable') and invitation.expires_at <= now() then 'expired'
      when invitation.status = 'unavailable' then 'pending'
      else invitation.status
    end,
    coalesce(nullif(inviter.display_name, ''), nullif(inviter.full_name, ''), 'A company administrator'),
    invitation.created_at, invitation.expires_at, invitation.responded_at
  from public.company_invitations invitation
  left join public.profiles inviter on inviter.id = invitation.invited_by
  where invitation.company_id = p_company_id
    and (invitation.status in ('pending', 'unavailable')
      or coalesce(invitation.responded_at, invitation.updated_at) > now() - interval '30 days')
  order by (invitation.status in ('pending', 'unavailable') and invitation.expires_at > now()) desc, invitation.created_at desc
  limit 100;
end;
$$;

create or replace function public.revoke_company_invitation(p_invitation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := public.current_active_user();
  invitation public.company_invitations%rowtype;
begin
  select * into invitation from public.company_invitations where id = p_invitation_id;
  if actor is null or invitation.id is null
     or not (public.is_admin() or public.is_company_member(invitation.company_id, array['owner', 'admin']::text[])) then
    raise exception 'Company invitation is unavailable' using errcode = '42501';
  end if;
  if invitation.status not in ('pending', 'unavailable') then
    return false;
  end if;
  update public.company_invitations
  set status = 'revoked', responded_at = now()
  where id = p_invitation_id;
  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, context)
  values (actor, 'company_invitation.revoked', 'company_invitations', p_invitation_id,
    jsonb_build_object('company_id', invitation.company_id));
  return true;
end;
$$;

-- N-3: what a verified person sees before choosing an account type. Only
-- their own invitations, matched on their own confirmed email.
create or replace function public.preview_my_company_invitations()
returns table (
  id uuid,
  company_name text,
  company_logo_path text,
  role text,
  invited_by_name text,
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  my_email text := public.current_confirmed_email();
  my_role text;
begin
  if auth.uid() is null or my_email is null then
    return;
  end if;
  select profile.role into my_role from public.profiles profile where profile.id = auth.uid();
  if my_role is not null and my_role <> 'client' then
    return;
  end if;
  return query
  select invitation.id, company.name, company.logo_path, invitation.role,
    coalesce(nullif(inviter.display_name, ''), nullif(inviter.full_name, ''), 'A company administrator'),
    invitation.expires_at
  from public.company_invitations invitation
  join public.companies company on company.id = invitation.company_id
  left join public.profiles inviter on inviter.id = invitation.invited_by
  where invitation.email = my_email
    and invitation.status = 'pending'
    and invitation.expires_at > now()
  order by invitation.created_at desc
  limit 10;
end;
$$;

-- Accepting still needs an active client account; declining only needs the
-- invited, confirmed email, so it also works before an account type is chosen.
create or replace function public.respond_company_invitation(p_invitation_id uuid, p_accept boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  my_email text := public.current_confirmed_email();
  invitation public.company_invitations%rowtype;
  company_name text;
  owner_id uuid;
  actor_name text;
  outcome text := case when coalesce(p_accept, false) then 'accepted' else 'declined' end;
begin
  if actor is null or my_email is null then
    raise exception 'Sign in with the invited email address to answer this invitation' using errcode = '42501';
  end if;
  if outcome = 'accepted'
     and (public.current_active_user() is distinct from actor or public.current_user_role() is distinct from 'client') then
    raise exception 'Sign in with a verified client account to accept this invitation' using errcode = '42501';
  end if;
  if exists (select 1 from public.profiles profile where profile.id = actor and profile.role <> 'client') then
    raise exception 'This invitation is no longer available' using errcode = 'P0002';
  end if;
  select * into invitation from public.company_invitations
  where id = p_invitation_id and email = my_email
  for update;
  if invitation.id is null or invitation.status <> 'pending' then
    raise exception 'This invitation is no longer available' using errcode = 'P0002';
  end if;
  if invitation.expires_at <= now() then
    update public.company_invitations set status = 'expired' where id = invitation.id;
    raise exception 'This invitation has expired. Ask the company to send a new one.' using errcode = 'P0002';
  end if;

  select company.name, company.owner_user_id into company_name, owner_id
  from public.companies company where company.id = invitation.company_id;

  if outcome = 'accepted' and owner_id is distinct from actor then
    perform set_config('goworkora.company_invite_accept', 'on', true);
    insert into public.company_members (company_id, user_id, role, status)
    values (invitation.company_id, actor, invitation.role, 'active')
    on conflict (company_id, user_id) do update
      set role = excluded.role, status = 'active', updated_at = now()
      where public.company_members.role <> 'owner';
    perform set_config('goworkora.company_invite_accept', 'off', true);

    update public.client_profiles
    set company_id = invitation.company_id, independent_client = false
    where user_id = actor and company_id is null;
  end if;

  update public.company_invitations
  set status = outcome, invitee_user_id = actor, responded_at = now()
  where id = invitation.id;

  select coalesce(nullif(profile.display_name, ''), nullif(profile.full_name, ''), 'A teammate')
  into actor_name from public.profiles profile where profile.id = actor;
  actor_name := coalesce(actor_name, 'The person you invited');

  -- The notification is written as the inviter's own row; a person without an
  -- account yet has no active session, so this runs without the browser JWT check.
  if invitation.invited_by is not null and invitation.invited_by <> actor then
    begin
      insert into public.notifications (user_id, notification_type, title, body, action_url, data, dedupe_key)
      values (
        invitation.invited_by, 'company_invitation_' || outcome,
        left(actor_name, 80) || ' ' || outcome || ' your invitation',
        'Company: ' || left(coalesce(company_name, 'your company'), 120),
        '#company/members', jsonb_build_object('company_id', invitation.company_id, 'invitation_id', invitation.id),
        'company-invitation-' || outcome || ':' || invitation.id::text
      )
      on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
    exception when insufficient_privilege then
      null;
    end;
  end if;

  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, context)
  values (actor, 'company_invitation.' || outcome, 'company_invitations', invitation.id,
    jsonb_build_object('company_id', invitation.company_id, 'role', invitation.role));

  return outcome;
end;
$$;

-- Signing up: client accounts are told about waiting invitations; freelancer
-- and administrator accounts make theirs undeliverable. Never blocks sign-up.
create or replace function public.notify_waiting_company_invitations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_email text;
begin
  if new.role is null then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and old.role is not distinct from new.role
     and old.account_status = new.account_status
     and old.email_verified_at is not distinct from new.email_verified_at then
    return new;
  end if;
  begin
    select lower(account.email) into account_email
    from auth.users account
    where account.id = new.id;
    if account_email is null then
      return new;
    end if;
    if new.role <> 'client' then
      update public.company_invitations
      set status = 'unavailable'
      where email = account_email and status = 'pending';
      return new;
    end if;
    if new.account_status <> 'active' or new.email_verified_at is null then
      return new;
    end if;
    insert into public.notifications (user_id, notification_type, title, body, action_url, data, dedupe_key)
    select new.id, 'company_invitation', 'You’re invited to join ' || left(company.name, 120),
      'Accept or decline the invitation from your company team page.',
      '#company/members', jsonb_build_object('company_id', invitation.company_id, 'invitation_id', invitation.id),
      'company-invitation:' || invitation.id::text
    from public.company_invitations invitation
    join public.companies company on company.id = invitation.company_id
    where invitation.email = account_email
      and invitation.status = 'pending'
      and invitation.expires_at > now()
    on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
  exception when others then
    return new;
  end;
  return new;
end;
$$;

revoke all on function public.preview_my_company_invitations() from public, anon;
grant execute on function public.preview_my_company_invitations() to authenticated, service_role;
revoke all on function public.notify_waiting_company_invitations() from public, anon, authenticated;

-- Joined-by-invitation clients do not have to fill in the company's details.
create or replace function public.profile_submission_gaps(p_user_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
