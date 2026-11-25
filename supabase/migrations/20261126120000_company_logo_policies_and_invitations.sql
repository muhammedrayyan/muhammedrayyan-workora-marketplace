-- QA H-1 and H-4 (2026-11-25).
--
-- H-1: the company-logos storage policies used an unqualified `name` inside
--      `exists (select ... from public.companies company ...)`, which resolves to
--      companies.name instead of storage.objects.name, so every logo upload was
--      refused. Recreate them with `objects.name`.
--
-- H-4: add_company_member_by_email added any client account to a company
--      straight away, and its error messages told the caller which emails
--      belong to client accounts. Replace it with consent-based invitations:
--      owners and administrators invite an email address (any address, same
--      neutral answer every time), the invitee accepts or declines from their
--      own account, invitations expire after 14 days and can be revoked.
--      Direct inserts into company_members from the browser are no longer
--      allowed, and a removed member can only come back through a new invite.
--
-- Additive: no data is removed. Existing memberships are untouched.

-- H-1 ------------------------------------------------------------------------

drop policy if exists goworkora_company_logos_manager_insert on storage.objects;
create policy goworkora_company_logos_manager_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'company-logos'
  and exists (
    select 1 from public.companies company
    where company.id::text = (storage.foldername(objects.name))[1]
      and public.can_manage_company(company.id)
  )
  and owner_id = auth.uid()::text
  and lower(coalesce(storage.extension(objects.name), '')) in ('jpg', 'jpeg', 'png', 'webp')
);

drop policy if exists goworkora_company_logos_manager_update on storage.objects;
create policy goworkora_company_logos_manager_update on storage.objects
for update to authenticated
using (
  bucket_id = 'company-logos'
  and exists (
    select 1 from public.companies company
    where company.id::text = (storage.foldername(objects.name))[1]
      and public.can_manage_company(company.id)
  )
)
with check (
  bucket_id = 'company-logos'
  and exists (
    select 1 from public.companies company
    where company.id::text = (storage.foldername(objects.name))[1]
      and public.can_manage_company(company.id)
  )
);

drop policy if exists goworkora_company_logos_manager_delete on storage.objects;
create policy goworkora_company_logos_manager_delete on storage.objects
for delete to authenticated
using (
  bucket_id = 'company-logos'
  and exists (
    select 1 from public.companies company
    where company.id::text = (storage.foldername(objects.name))[1]
      and public.can_manage_company(company.id)
  )
);

-- H-4: invitations table -------------------------------------------------------

create table if not exists public.company_invitations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  email text not null,
  role text not null,
  status text not null default 'pending',
  invited_by uuid references auth.users(id) on delete set null,
  invitee_user_id uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null default (now() + interval '14 days'),
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint company_invitations_email_check
    check (email = lower(trim(email)) and length(email) between 3 and 320 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint company_invitations_role_check
    check (role in ('admin', 'hiring_manager', 'recruiter', 'viewer', 'billing', 'member')),
  constraint company_invitations_status_check
    check (status in ('pending', 'accepted', 'declined', 'revoked', 'expired'))
);

create unique index if not exists company_invitations_one_pending
  on public.company_invitations (company_id, email) where status = 'pending';
create index if not exists company_invitations_email_idx
  on public.company_invitations (email, status, expires_at);
create index if not exists company_invitations_company_idx
  on public.company_invitations (company_id, created_at desc);

alter table public.company_invitations enable row level security;
alter table public.company_invitations force row level security;

drop trigger if exists set_company_invitations_updated_at on public.company_invitations;
create trigger set_company_invitations_updated_at
before update on public.company_invitations
for each row execute function public.set_updated_at();

-- The signed-in account's confirmed email, lower-cased; null when unconfirmed.
create or replace function public.current_confirmed_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select lower(account.email)
  from auth.users account
  where account.id = auth.uid()
    and account.email_confirmed_at is not null
$$;

drop policy if exists company_invitations_select_manager_or_invitee on public.company_invitations;
create policy company_invitations_select_manager_or_invitee on public.company_invitations
for select to authenticated
using (
  public.current_active_user() is not null
  and (
    public.can_manage_company(company_id)
    or (email = public.current_confirmed_email() and status = 'pending' and expires_at > now())
  )
);

revoke all on table public.company_invitations from public, anon, authenticated;
grant select on table public.company_invitations to authenticated;
grant all on table public.company_invitations to service_role;

-- Company members can no longer be inserted from the browser: owners join via
-- the companies trigger, everyone else via respond_company_invitation().
drop policy if exists company_members_insert_manager on public.company_members;

-- A removed member comes back only by accepting a new invitation, and the
-- legacy 'invited' status is not set by hand.
create or replace function public.guard_company_member_reactivation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('goworkora.company_invite_accept', true), '') = 'on'
     or auth.uid() is null then
    return new;
  end if;
  if old.status = 'removed' and new.status <> 'removed' then
    raise exception 'Removed members can rejoin only by accepting a new invitation'
      using errcode = '42501';
  end if;
  if new.status = 'invited' and old.status <> 'invited' then
    raise exception 'Invite people from the team page instead' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_company_member_reactivation on public.company_members;
create trigger guard_company_member_reactivation
before update on public.company_members
for each row execute function public.guard_company_member_reactivation();

-- H-4: functions ----------------------------------------------------------------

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
    and status = 'pending' and expires_at <= now();

  insert into public.company_invitations (company_id, email, role, invited_by)
  values (p_company_id, normalized_email, normalized_role, actor)
  on conflict (company_id, email) where status = 'pending'
  do update set role = excluded.role, invited_by = excluded.invited_by,
    expires_at = now() + interval '14 days', updated_at = now()
  returning id into invitation_id;

  -- Tell the invitee in the app when an eligible client account already uses
  -- this email. The caller is never told whether that happened.
  select profile.id into recipient
  from public.profiles profile
  join auth.users account on account.id = profile.id
  where lower(account.email) = normalized_email
    and account.email_confirmed_at is not null
    and profile.role = 'client'
    and profile.id <> actor
  limit 1;
  if recipient is not null then
    insert into public.notifications (user_id, notification_type, title, body, action_url, data, dedupe_key)
    values (
      recipient, 'company_invitation', 'You’re invited to join ' || left(company_name, 120),
      'Accept or decline the invitation from your company team page.',
      '#company/members', jsonb_build_object('company_id', p_company_id, 'invitation_id', invitation_id),
      'company-invitation:' || invitation_id::text
    )
    on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
  end if;

  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, context)
  values (actor, 'company_invitation.sent', 'company_invitations', invitation_id,
    jsonb_build_object('company_id', p_company_id, 'role', normalized_role));

  return jsonb_build_object('status', 'sent');
end;
$$;

-- Kept for older clients; it now sends an invitation instead of adding anyone.
create or replace function public.add_company_member_by_email(
  p_company_id uuid,
  p_email text,
  p_role text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.invite_company_member(p_company_id, p_email, p_role);
  return null;
end;
$$;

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
    case when invitation.status = 'pending' and invitation.expires_at <= now() then 'expired' else invitation.status end,
    coalesce(nullif(inviter.display_name, ''), nullif(inviter.full_name, ''), 'A company administrator'),
    invitation.created_at, invitation.expires_at, invitation.responded_at
  from public.company_invitations invitation
  left join public.profiles inviter on inviter.id = invitation.invited_by
  where invitation.company_id = p_company_id
    and (invitation.status = 'pending' or coalesce(invitation.responded_at, invitation.updated_at) > now() - interval '30 days')
  order by (invitation.status = 'pending' and invitation.expires_at > now()) desc, invitation.created_at desc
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
  if invitation.status <> 'pending' then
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

create or replace function public.list_my_company_invitations()
returns table (
  id uuid,
  company_id uuid,
  company_name text,
  company_logo_path text,
  role text,
  invited_by_name text,
  created_at timestamptz,
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  my_email text := public.current_confirmed_email();
begin
  if public.current_active_user() is null or public.current_user_role() <> 'client' or my_email is null then
    return;
  end if;
  return query
  select invitation.id, invitation.company_id, company.name, company.logo_path, invitation.role,
    coalesce(nullif(inviter.display_name, ''), nullif(inviter.full_name, ''), 'A company administrator'),
    invitation.created_at, invitation.expires_at
  from public.company_invitations invitation
  join public.companies company on company.id = invitation.company_id
  left join public.profiles inviter on inviter.id = invitation.invited_by
  where invitation.email = my_email
    and invitation.status = 'pending'
    and invitation.expires_at > now()
  order by invitation.created_at desc;
end;
$$;

create or replace function public.respond_company_invitation(p_invitation_id uuid, p_accept boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := public.current_active_user();
  my_email text := public.current_confirmed_email();
  invitation public.company_invitations%rowtype;
  company_name text;
  owner_id uuid;
  actor_name text;
  outcome text := case when coalesce(p_accept, false) then 'accepted' else 'declined' end;
begin
  if actor is null or public.current_user_role() <> 'client' or my_email is null then
    raise exception 'Sign in with a verified client account to answer this invitation' using errcode = '42501';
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

  if invitation.invited_by is not null and invitation.invited_by <> actor then
    insert into public.notifications (user_id, notification_type, title, body, action_url, data, dedupe_key)
    values (
      invitation.invited_by, 'company_invitation_' || outcome,
      left(actor_name, 80) || ' ' || outcome || ' your invitation',
      'Company: ' || left(coalesce(company_name, 'your company'), 120),
      '#company/members', jsonb_build_object('company_id', invitation.company_id, 'invitation_id', invitation.id),
      'company-invitation-' || outcome || ':' || invitation.id::text
    )
    on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
  end if;

  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, context)
  values (actor, 'company_invitation.' || outcome, 'company_invitations', invitation.id,
    jsonb_build_object('company_id', invitation.company_id, 'role', invitation.role));

  return outcome;
end;
$$;

-- update_company_member_access: same rules as before, but a removed member is
-- not brought back without their consent.
create or replace function public.update_company_member_access(
  p_company_id uuid,
  p_user_id uuid,
  p_role text,
  p_status text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_role text := lower(trim(coalesce(p_role, '')));
  normalized_status text := lower(trim(coalesce(p_status, '')));
  current_status text;
begin
  if public.current_active_user() is null
     or not (public.is_admin() or public.is_company_member(p_company_id, array['owner', 'admin']::text[])) then
    raise exception 'Company membership cannot be changed' using errcode = '42501';
  end if;
  if p_user_id = public.current_active_user()
     or exists (select 1 from public.companies company where company.id = p_company_id and company.owner_user_id = p_user_id) then
    raise exception 'The company owner cannot be changed here' using errcode = '42501';
  end if;
  if normalized_role not in ('admin', 'hiring_manager', 'recruiter', 'viewer', 'billing', 'member')
     or normalized_status not in ('active', 'suspended', 'removed') then
    raise exception 'Select a supported company role and status' using errcode = '22023';
  end if;
  select member.status into current_status from public.company_members member
  where member.company_id = p_company_id and member.user_id = p_user_id;
  if current_status = 'removed' and normalized_status <> 'removed' then
    raise exception 'Removed members can rejoin only by accepting a new invitation' using errcode = '42501';
  end if;

  update public.company_members
  set role = normalized_role, status = normalized_status, updated_at = now()
  where company_id = p_company_id and user_id = p_user_id and role <> 'owner';
  return found;
end;
$$;

-- A person invited before they had an account sees the invitation in the app
-- once their client account is verified and active. Never blocks sign-up.
create or replace function public.notify_waiting_company_invitations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_email text;
begin
  if new.role <> 'client' or new.account_status <> 'active' or new.email_verified_at is null then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and old.role = new.role
     and old.account_status = new.account_status
     and old.email_verified_at is not distinct from new.email_verified_at then
    return new;
  end if;
  begin
    select lower(account.email) into account_email
    from auth.users account
    where account.id = new.id and account.email_confirmed_at is not null;
    if account_email is null then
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
    -- Notifications are a convenience; the invitation is still listed on the team page.
    return new;
  end;
  return new;
end;
$$;

drop trigger if exists profiles_notify_waiting_company_invitations on public.profiles;
create trigger profiles_notify_waiting_company_invitations
after insert or update of role, account_status, email_verified_at on public.profiles
for each row execute function public.notify_waiting_company_invitations();

-- Privileges -------------------------------------------------------------------

revoke all on function public.current_confirmed_email() from public, anon;
revoke all on function public.guard_company_member_reactivation() from public, anon, authenticated;
revoke all on function public.notify_waiting_company_invitations() from public, anon, authenticated;
revoke all on function public.invite_company_member(uuid, text, text) from public, anon;
revoke all on function public.add_company_member_by_email(uuid, text, text) from public, anon;
revoke all on function public.list_company_invitations(uuid) from public, anon;
revoke all on function public.revoke_company_invitation(uuid) from public, anon;
revoke all on function public.list_my_company_invitations() from public, anon;
revoke all on function public.respond_company_invitation(uuid, boolean) from public, anon;
revoke all on function public.update_company_member_access(uuid, uuid, text, text) from public, anon;

grant execute on function public.current_confirmed_email() to authenticated, service_role;
grant execute on function public.invite_company_member(uuid, text, text) to authenticated, service_role;
grant execute on function public.add_company_member_by_email(uuid, text, text) to authenticated, service_role;
grant execute on function public.list_company_invitations(uuid) to authenticated, service_role;
grant execute on function public.revoke_company_invitation(uuid) to authenticated, service_role;
grant execute on function public.list_my_company_invitations() to authenticated, service_role;
grant execute on function public.respond_company_invitation(uuid, boolean) to authenticated, service_role;
grant execute on function public.update_company_member_access(uuid, uuid, text, text) to authenticated, service_role;

select public.attach_admin_view_session_guards();
