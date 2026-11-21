-- Profile review (approval) foundation.
--
-- account_status keeps meaning "email verified / suspended". Approval is a
-- separate lifecycle stored in profiles.profile_review_status:
--   draft -> pending -> approved | changes_requested | rejected
-- Only the protected review workflows (transaction-local flag
-- workora.allow_profile_review) may change the review columns.

alter table public.profiles
  add column if not exists profile_review_status text not null default 'draft',
  add column if not exists profile_review_submitted_at timestamptz,
  add column if not exists profile_reviewed_at timestamptz,
  add column if not exists profile_reviewed_by_user_id uuid references auth.users(id) on delete set null,
  add column if not exists profile_review_reasons text[] not null default '{}',
  add column if not exists profile_review_note text not null default '',
  add column if not exists city text,
  add column if not exists phone text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_profile_review_status_check') then
    alter table public.profiles add constraint profiles_profile_review_status_check
      check (profile_review_status in ('draft', 'pending', 'changes_requested', 'approved', 'rejected'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_profile_review_note_check') then
    alter table public.profiles add constraint profiles_profile_review_note_check
      check (length(profile_review_note) <= 2000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_profile_review_reasons_check') then
    alter table public.profiles add constraint profiles_profile_review_reasons_check
      check (cardinality(profile_review_reasons) <= 12);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_city_check') then
    alter table public.profiles add constraint profiles_city_check
      check (city is null or length(trim(city)) <= 120);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_phone_check') then
    alter table public.profiles add constraint profiles_phone_check
      check (phone is null or phone ~ '^\+?[0-9 ()-]{6,24}$');
  end if;
  if exists (select 1 from pg_constraint where conname = 'profiles_onboarding_version_check') then
    alter table public.profiles drop constraint profiles_onboarding_version_check;
  end if;
  alter table public.profiles add constraint profiles_onboarding_version_check
    check (onboarding_version in (1, 2, 3));
end;
$$;

create index if not exists profiles_review_queue_idx
  on public.profiles (profile_review_status, profile_review_submitted_at)
  where role in ('client', 'freelancer');

comment on column public.profiles.profile_review_status is
  'Marketplace approval lifecycle, independent from account_status (email verification and suspension). Changed only by protected review workflows.';

-- Freelancer and client profile fields used by the sign-up wizard.
alter table public.freelancer_profiles
  add column if not exists specialties text[] not null default '{}',
  add column if not exists linkedin_url text,
  add column if not exists website_url text,
  add column if not exists github_url text,
  add column if not exists behance_url text,
  add column if not exists certifications text not null default '';

alter table public.client_profiles
  add column if not exists hiring_urgency text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'freelancer_profiles_specialties_check') then
    alter table public.freelancer_profiles add constraint freelancer_profiles_specialties_check
      check (cardinality(specialties) <= 3);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'freelancer_profiles_links_check') then
    alter table public.freelancer_profiles add constraint freelancer_profiles_links_check
      check (
        (linkedin_url is null or (linkedin_url ~* '^https://' and length(linkedin_url) <= 300))
        and (website_url is null or (website_url ~* '^https?://' and length(website_url) <= 300))
        and (github_url is null or (github_url ~* '^https://' and length(github_url) <= 300))
        and (behance_url is null or (behance_url ~* '^https://' and length(behance_url) <= 300))
      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'freelancer_profiles_certifications_check') then
    alter table public.freelancer_profiles add constraint freelancer_profiles_certifications_check
      check (length(certifications) <= 2000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'client_profiles_hiring_urgency_check') then
    alter table public.client_profiles add constraint client_profiles_hiring_urgency_check
      check (hiring_urgency is null or hiring_urgency in ('now', 'within_month', 'within_quarter', 'exploring'));
  end if;
end;
$$;

-- Contact details (email, phone number, web address) are not allowed in a
-- public bio: clients and freelancers must communicate on GoWorkora.
create or replace function public.text_contains_contact_details(p_value text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  value text := coalesce(p_value, '');
  candidate text;
begin
  if value ~* '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}' then return true; end if;
  if value ~* '(https?://|www\.)' then return true; end if;
  if value ~* '[a-z0-9-]+\.(com|org|info|biz|xyz|me|co\.uk|com\.au|co\.nz)([^a-z0-9]|$)' then return true; end if;
  for candidate in
    select match[1] from regexp_matches(value, '(\+?\(?[0-9][0-9 ().-]{7,}[0-9])', 'g') as match
  loop
    if length(regexp_replace(candidate, '[^0-9]', '', 'g')) >= 9 then return true; end if;
  end loop;
  return false;
end;
$$;

revoke all on function public.text_contains_contact_details(text) from public, anon;
grant execute on function public.text_contains_contact_details(text) to authenticated, service_role;

-- Review history. Written only by SECURITY DEFINER workflows.
create table if not exists public.profile_review_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type in ('submitted', 'resubmitted', 'approved', 'changes_requested', 'rejected', 'backfilled')),
  from_status text,
  to_status text not null check (to_status in ('draft', 'pending', 'changes_requested', 'approved', 'rejected')),
  reasons text[] not null default '{}',
  note text not null default '' check (length(note) <= 2000),
  created_at timestamptz not null default now()
);

create index if not exists profile_review_events_user_idx
  on public.profile_review_events (user_id, created_at desc);

alter table public.profile_review_events enable row level security;
alter table public.profile_review_events force row level security;

drop policy if exists profile_review_events_select on public.profile_review_events;
create policy profile_review_events_select on public.profile_review_events
  for select to authenticated
  using (user_id = auth.uid() or public.admin_has_permission('users.read'));

revoke all on table public.profile_review_events from public, anon, authenticated;
grant select on table public.profile_review_events to authenticated;
grant all on table public.profile_review_events to service_role;

comment on table public.profile_review_events is
  'Append-only history of profile submissions and administrator review decisions.';

-- Owners and admins cannot change review fields directly; only the review
-- workflows (flag on) or database-owner maintenance without a user session.
create or replace function public.guard_profile_review_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  allowed boolean := coalesce(current_setting('workora.allow_profile_review', true), '') = 'on'
    or (auth.uid() is null and current_user in ('postgres', 'supabase_admin'));
begin
  if tg_op = 'INSERT' then
    if not allowed then
      new.profile_review_status := 'draft';
      new.profile_review_submitted_at := null;
      new.profile_reviewed_at := null;
      new.profile_reviewed_by_user_id := null;
      new.profile_review_reasons := '{}';
      new.profile_review_note := '';
    end if;
    -- Administrators never need approval; demo accounts are pre-approved
    -- fixtures created by trusted tooling only (guard_demo_marker).
    if new.role = 'admin' or (new.is_demo and new.onboarding_completed) then
      new.profile_review_status := 'approved';
    end if;
    return new;
  end if;

  if (
    new.profile_review_status is distinct from old.profile_review_status
    or new.profile_review_submitted_at is distinct from old.profile_review_submitted_at
    or new.profile_reviewed_at is distinct from old.profile_reviewed_at
    or new.profile_reviewed_by_user_id is distinct from old.profile_reviewed_by_user_id
    or new.profile_review_reasons is distinct from old.profile_review_reasons
    or new.profile_review_note is distinct from old.profile_review_note
  ) and not allowed then
    raise exception 'Profile review status can only be changed by the profile review workflow'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_profile_review_fields() from public, anon, authenticated;

drop trigger if exists profiles_guard_review_fields on public.profiles;
create trigger profiles_guard_review_fields
  before insert or update on public.profiles
  for each row execute function public.guard_profile_review_fields();

-- Administrator permission for the approvals queue.
insert into public.admin_permissions (permission_key, description, risk_level)
values ('users.review', 'Review new client and freelancer profiles and approve, request changes, or reject them.', 'sensitive')
on conflict (permission_key) do update set description = excluded.description, risk_level = excluded.risk_level;

insert into public.admin_role_permissions (role_key, permission_key)
select role_key, 'users.review'
from public.admin_roles
where role_key in ('super_admin', 'trust_safety_admin', 'operations_admin')
on conflict do nothing;

-- Backfill: every existing completed client/freelancer profile, every demo
-- account and every administrator is approved. Everyone else stays draft.
do $$
begin
  perform set_config('workora.allow_profile_review', 'on', true);

  insert into public.profile_review_events (user_id, actor_user_id, event_type, from_status, to_status, note)
  select profile.id, null, 'backfilled', profile.profile_review_status, 'approved',
    'Approved automatically when profile review was introduced.'
  from public.profiles profile
  where profile.profile_review_status <> 'approved'
    and (profile.role = 'admin' or profile.is_demo or (profile.role in ('client', 'freelancer') and profile.onboarding_completed));

  update public.profiles
  set profile_review_status = 'approved',
      profile_reviewed_at = coalesce(profile_reviewed_at, now()),
      profile_review_submitted_at = coalesce(profile_review_submitted_at, onboarding_confirmed_at, created_at)
  where profile_review_status <> 'approved'
    and (role = 'admin' or is_demo or (role in ('client', 'freelancer') and onboarding_completed));

  perform set_config('workora.allow_profile_review', 'off', true);
end;
$$;
