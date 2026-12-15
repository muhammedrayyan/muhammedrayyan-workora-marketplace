-- Verified certifications on freelancer profiles.
--
-- A freelancer pastes a credential link from Credly (AWS and Google Cloud
-- badges are issued through Credly), Microsoft Learn, Coursera or Accredible.
-- The verify-certification Edge Function checks the link against the issuer's
-- public data and stores the result here with the service role. Freelancers
-- have no insert or update rights on the table, so nobody can mark their own
-- row verified. Owners can read their own rows (list_my_certifications),
-- reorder them and remove them.
--
-- Anyone who can see the freelancer's public profile (the same
-- is_public_profile rule as work history and portfolio, plus the
-- onboarding and demo-content rules of freelancer_public_profiles) can read
-- the freelancer's verified rows. Only public columns are granted to anon and
-- authenticated; the verification detail (earner name, failure reason) is
-- returned to the owner only, through list_my_certifications.
--
-- Re-runnable: every statement is idempotent.

-- Credential links must be https and on the issuer's own host. Used by the
-- table check, so it is defined before the table.
create or replace function public.certification_url_allowed(p_provider text, p_url text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_url is null or p_provider is null or length(p_url) > 2048 or p_url ~ '\s' then false
    -- The host is everything after https:// up to the first / ? or #; no
    -- credentials (@) or port (:) are accepted.
    when p_url !~ '^https://[A-Za-z0-9.-]+([/?#]|$)' then false
    else lower(substring(p_url from '^https://([A-Za-z0-9.-]+)')) = any (
      case p_provider
        when 'credly' then array['www.credly.com', 'credly.com']
        when 'microsoft_learn' then array['learn.microsoft.com']
        when 'coursera' then array['www.coursera.org', 'coursera.org']
        when 'accredible' then array['www.credential.net', 'credential.net']
        -- 'other' is never verified (see the table check); any https host.
        when 'other' then array[lower(substring(p_url from '^https://([A-Za-z0-9.-]+)'))]
        else array[]::text[]
      end
    )
  end
$$;

revoke all on function public.certification_url_allowed(text, text) from public, anon, authenticated;
grant execute on function public.certification_url_allowed(text, text) to anon, authenticated, service_role;

create table if not exists public.freelancer_certifications (
  id uuid primary key default gen_random_uuid(),
  freelancer_user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('credly', 'microsoft_learn', 'coursera', 'accredible', 'other')),
  credential_url text not null,
  title text check (title is null or length(title) <= 300),
  issuer text check (issuer is null or length(issuer) <= 200),
  issued_on date,
  expires_on date,
  verification_status text not null default 'unverified' check (verification_status in ('verified', 'unverified', 'failed')),
  verified_at timestamptz,
  verification_detail jsonb not null default '{}'::jsonb check (jsonb_typeof(verification_detail) = 'object' and pg_column_size(verification_detail) <= 4096),
  display_order integer not null default 0 check (display_order between 0 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint freelancer_certifications_url_on_provider check (public.certification_url_allowed(provider, credential_url)),
  constraint freelancer_certifications_verified_fields check (
    verification_status <> 'verified'
    or (provider <> 'other' and verified_at is not null and nullif(btrim(title), '') is not null and nullif(btrim(issuer), '') is not null)
  ),
  constraint freelancer_certifications_dates check (expires_on is null or issued_on is null or expires_on >= issued_on)
);

create unique index if not exists freelancer_certifications_owner_url_key
  on public.freelancer_certifications (freelancer_user_id, credential_url);
-- One credential can be verified on one GoWorkora account only.
create unique index if not exists freelancer_certifications_verified_url_key
  on public.freelancer_certifications (credential_url) where verification_status = 'verified';
create index if not exists freelancer_certifications_owner_order_idx
  on public.freelancer_certifications (freelancer_user_id, display_order, created_at);

alter table public.freelancer_certifications enable row level security;
alter table public.freelancer_certifications force row level security;
revoke all on public.freelancer_certifications from public, anon, authenticated;
grant select (id, freelancer_user_id, provider, credential_url, title, issuer, issued_on, expires_on,
  verification_status, verified_at, display_order, created_at)
  on public.freelancer_certifications to anon, authenticated;
grant select, insert, update, delete on public.freelancer_certifications to service_role;

drop trigger if exists set_freelancer_certifications_updated_at on public.freelancer_certifications;
create trigger set_freelancer_certifications_updated_at before update on public.freelancer_certifications
  for each row execute function public.set_updated_at();

drop trigger if exists zz_guard_admin_view_session on public.freelancer_certifications;
create trigger zz_guard_admin_view_session before insert or update or delete on public.freelancer_certifications
  for each row execute function public.guard_admin_view_session_writes();

-- At most 25 certifications per freelancer, whoever inserts them.
create or replace function public.limit_freelancer_certifications()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('freelancer_certifications:' || new.freelancer_user_id::text, 0));
  if (select count(*) from public.freelancer_certifications where freelancer_user_id = new.freelancer_user_id) >= 25 then
    raise exception 'You can show up to 25 certifications. Remove one before adding another.' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.limit_freelancer_certifications() from public, anon, authenticated;

drop trigger if exists limit_freelancer_certifications on public.freelancer_certifications;
create trigger limit_freelancer_certifications before insert on public.freelancer_certifications
  for each row execute function public.limit_freelancer_certifications();

-- Same audience as freelancer_public_profiles: an approved, active, finished,
-- visible profile, and demo profiles only for demo viewers and admins.
create or replace function public.can_view_freelancer_certifications(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_public_profile(p_user_id)
    and exists (
      select 1
      from public.profiles as profile
      where profile.id = p_user_id
        and profile.role = 'freelancer'
        and profile.onboarding_completed
        and (not profile.is_demo or public.viewer_sees_demo())
    )
$$;

revoke all on function public.can_view_freelancer_certifications(uuid) from public, anon, authenticated;
grant execute on function public.can_view_freelancer_certifications(uuid) to anon, authenticated, service_role;

drop policy if exists freelancer_certifications_select_visible on public.freelancer_certifications;
create policy freelancer_certifications_select_visible on public.freelancer_certifications
  for select to anon, authenticated
  using (
    freelancer_user_id = auth.uid()
    or public.is_admin()
    or (verification_status = 'verified' and public.can_view_freelancer_certifications(freelancer_user_id))
  );

-- Signed-in readers must hold an active account, as on the other profile tables.
drop policy if exists active_account_select on public.freelancer_certifications;
create policy active_account_select on public.freelancer_certifications
  as restrictive for select to authenticated
  using (public.current_active_user() is not null);

-- Verification attempts, for the Edge Function's rate limit. Service role only.
create table if not exists public.freelancer_certification_checks (
  id bigint generated always as identity primary key,
  freelancer_user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  outcome text not null check (outcome in ('verified', 'unverified', 'failed', 'rejected')),
  created_at timestamptz not null default now()
);
create index if not exists freelancer_certification_checks_user_time_idx
  on public.freelancer_certification_checks (freelancer_user_id, created_at desc);

alter table public.freelancer_certification_checks enable row level security;
alter table public.freelancer_certification_checks force row level security;
revoke all on public.freelancer_certification_checks from public, anon, authenticated;
grant select, insert, delete on public.freelancer_certification_checks to service_role;

-- The owner's own list, with the verification detail (reason, earner name).
create or replace function public.list_my_certifications()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := public.current_active_user();
begin
  if me is null then
    raise exception 'Sign in with an active account to manage certifications.' using errcode = '42501';
  end if;
  return coalesce((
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
      'checked_at', cert.verification_detail ->> 'checked_at',
      'display_order', cert.display_order
    ) order by cert.display_order, cert.created_at)
    from public.freelancer_certifications cert
    where cert.freelancer_user_id = me
  ), '[]'::jsonb);
end;
$$;

create or replace function public.delete_my_certification(p_certification_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.current_active_user();
begin
  if me is null then
    raise exception 'Sign in with an active account to manage certifications.' using errcode = '42501';
  end if;
  delete from public.freelancer_certifications
  where id = p_certification_id and freelancer_user_id = me;
  if not found then
    raise exception 'Certification not found.' using errcode = 'P0002';
  end if;
end;
$$;

-- Saves the order shown on the profile; ids that are not the caller's are ignored.
create or replace function public.reorder_my_certifications(p_certification_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.current_active_user();
begin
  if me is null then
    raise exception 'Sign in with an active account to manage certifications.' using errcode = '42501';
  end if;
  if p_certification_ids is null or cardinality(p_certification_ids) > 25 then
    raise exception 'Send up to 25 certifications to reorder.' using errcode = '22023';
  end if;
  update public.freelancer_certifications cert
  set display_order = ordered.position - 1
  from unnest(p_certification_ids) with ordinality as ordered(id, position)
  where cert.id = ordered.id
    and cert.freelancer_user_id = me
    and cert.display_order is distinct from ordered.position - 1;
end;
$$;

revoke all on function public.list_my_certifications() from public, anon, authenticated;
revoke all on function public.delete_my_certification(uuid) from public, anon, authenticated;
revoke all on function public.reorder_my_certifications(uuid[]) from public, anon, authenticated;
grant execute on function public.list_my_certifications() to authenticated;
grant execute on function public.delete_my_certification(uuid) to authenticated;
grant execute on function public.reorder_my_certifications(uuid[]) to authenticated;

comment on table public.freelancer_certifications is
  'Certifications a freelancer linked from an issuer. Written only by the verify-certification Edge Function (service role); verified rows are public with the freelancer''s profile.';
