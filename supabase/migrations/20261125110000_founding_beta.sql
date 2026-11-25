-- Founding beta: "Tell us what you need" talent requests and beta invite links.
--
-- 1. Talent requests. Signed-out visitors describe the help they need from the
--    Find Talent, Find Work and category empty states. submit_talent_request is
--    the only way in: it validates and trims every field, silently drops bot
--    submissions (honeypot), limits each email address to 3 requests a day and
--    the whole platform to 200 a day, and never lets anon or authenticated read
--    the table. Administrators with founding.read list them; founding.manage
--    moves a request through new -> contacted -> closed. Each accepted request
--    also notifies those administrators through the existing notifications
--    table, which queues the email (capped at 20 notified requests an hour).
-- 2. Beta invites. founding.manage administrators create codes with a role,
--    a maximum number of uses and an expiry. /signup/<role>?invite=CODE shows
--    the invitation in the sign-up modal (founding_invite_preview) and, once
--    the new account has a profile, redeem_founding_invite links the profile
--    to the invite. Invites never gate sign-up and never touch profile
--    approval: an invited profile is reviewed like every other profile.
--
-- Re-runnable: every statement is idempotent.

-- 1. Permissions ----------------------------------------------------------------

insert into public.admin_permissions (permission_key, description, risk_level, area, label, sort_order, custom_role_grantable)
values
  ('founding.read', 'See talent requests sent by visitors (with their contact details) and founding-beta invite codes.', 'sensitive', 'Founding beta', 'See talent requests and invites', 160, true),
  ('founding.manage', 'Mark talent requests as contacted or closed, and create or switch off founding-beta invite codes.', 'standard', 'Founding beta', 'Manage talent requests and invites', 161, true)
on conflict (permission_key) do update
set description = excluded.description, risk_level = excluded.risk_level, area = excluded.area,
  label = excluded.label, sort_order = excluded.sort_order;

-- Super Administrators receive new permissions automatically. Support and
-- operations administrators follow up with founding members by default.
insert into public.admin_role_permissions (role_key, permission_key)
select role.role_key, permission.permission_key
from public.admin_roles role
cross join (values ('founding.read'), ('founding.manage')) as permission(permission_key)
where role.role_key in ('super_admin', 'support_admin', 'operations_admin')
on conflict do nothing;

insert into public.admin_role_permissions (role_key, permission_key)
select role_key, 'audit.write' from public.admin_roles
where role_key in ('support_admin', 'operations_admin')
on conflict do nothing;

-- 2. Talent requests --------------------------------------------------------------

create table if not exists public.talent_requests (
  id uuid primary key default gen_random_uuid(),
  reference_code text not null unique,
  full_name text not null check (length(full_name) between 2 and 120),
  email text not null check (length(email) between 6 and 254 and email = lower(email)),
  need text not null check (length(need) between 20 and 2000),
  category text check (category is null or category in (
    'Admin & Support', 'Data Science', 'Design & Creative', 'Development & IT',
    'Finance & Accounting', 'Healthcare', 'Sales & Marketing', 'Writing & Translation')),
  budget_range text check (budget_range is null or budget_range in (
    'under_500', '500_2000', '2000_5000', '5000_15000', '15000_plus', 'not_sure')),
  timeframe text not null check (timeframe in ('asap', 'within_2_weeks', 'within_month', 'flexible')),
  source text not null default 'other' check (source in ('find-talent', 'find-work', 'category', 'homepage', 'other')),
  status text not null default 'new' check (status in ('new', 'contacted', 'closed')),
  admin_note text check (admin_note is null or length(admin_note) <= 2000),
  submitted_by_user_id uuid references auth.users(id) on delete set null,
  status_changed_at timestamptz,
  status_changed_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists talent_requests_email_recent_idx on public.talent_requests (email, created_at desc);
create index if not exists talent_requests_status_idx on public.talent_requests (status, created_at desc);
create index if not exists talent_requests_created_idx on public.talent_requests (created_at desc);

alter table public.talent_requests enable row level security;
alter table public.talent_requests force row level security;
revoke all on public.talent_requests from public, anon, authenticated;
grant all on public.talent_requests to service_role;

-- Collapses whitespace and strips control characters from visitor text.
create or replace function public.founding_clean_text(p_value text, p_multiline boolean default false)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(trim(case when p_multiline
    then regexp_replace(regexp_replace(coalesce(p_value, ''), '[\x01-\x09\x0B\x0C\x0E-\x1F\x7F]', '', 'g'), '\n{3,}', E'\n\n', 'g')
    else regexp_replace(regexp_replace(coalesce(p_value, ''), '[\x01-\x1F\x7F]', ' ', 'g'), '\s+', ' ', 'g')
  end), '')
$$;

revoke all on function public.founding_clean_text(text, boolean) from public, anon, authenticated;

create or replace function public.submit_talent_request(
  p_full_name text,
  p_email text,
  p_need text,
  p_timeframe text,
  p_category text default null,
  p_budget_range text default null,
  p_source text default null,
  p_website text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_name text := public.founding_clean_text(p_full_name);
  clean_email text := lower(public.founding_clean_text(p_email));
  clean_need text := public.founding_clean_text(replace(coalesce(p_need, ''), E'\r', ''), true);
  clean_timeframe text := lower(public.founding_clean_text(p_timeframe));
  clean_budget text := lower(public.founding_clean_text(p_budget_range));
  clean_source text := lower(public.founding_clean_text(p_source));
  clean_category text := public.canonical_marketplace_category(public.founding_clean_text(p_category));
  new_reference text;
  new_id uuid;
begin
  -- Bots fill the hidden "website" field. Pretend it worked and store nothing.
  if public.founding_clean_text(p_website) is not null then
    return jsonb_build_object('received', true, 'reference', null);
  end if;

  if clean_name is null or length(clean_name) < 2 or length(clean_name) > 120 then
    raise exception 'Enter your name (2 to 120 characters).' using errcode = '22023';
  end if;
  if clean_email is null or length(clean_email) > 254
    or clean_email !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$' then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;
  if clean_need is null or length(clean_need) < 20 then
    raise exception 'Describe what you need in at least 20 characters.' using errcode = '22023';
  end if;
  if length(clean_need) > 2000 then
    raise exception 'Keep the description under 2,000 characters.' using errcode = '22023';
  end if;
  if clean_timeframe is null or clean_timeframe not in ('asap', 'within_2_weeks', 'within_month', 'flexible') then
    raise exception 'Choose when you need the work to start.' using errcode = '22023';
  end if;
  if clean_budget is not null and clean_budget not in ('under_500', '500_2000', '2000_5000', '5000_15000', '15000_plus', 'not_sure') then
    raise exception 'Choose a budget range from the list.' using errcode = '22023';
  end if;
  if clean_category is not null and clean_category not in (
    'Admin & Support', 'Data Science', 'Design & Creative', 'Development & IT',
    'Finance & Accounting', 'Healthcare', 'Sales & Marketing', 'Writing & Translation') then
    raise exception 'Choose a category from the list.' using errcode = '22023';
  end if;
  if clean_source is null or clean_source not in ('find-talent', 'find-work', 'category', 'homepage') then
    clean_source := 'other';
  end if;

  -- One email address cannot flood the queue, and neither can the internet.
  perform pg_advisory_xact_lock(hashtextextended('talent_request:' || clean_email, 0));
  if (select count(*) from public.talent_requests
      where email = clean_email and created_at > now() - interval '24 hours') >= 3 then
    raise exception 'We already have your recent requests. We''ll reply by email, so there''s no need to send another today.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.talent_requests where created_at > now() - interval '24 hours') >= 200 then
    raise exception 'We''re receiving a lot of requests right now. Please try again tomorrow or use the contact page.' using errcode = 'P0001';
  end if;

  loop
    new_reference := 'TR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (select 1 from public.talent_requests where reference_code = new_reference);
  end loop;

  insert into public.talent_requests (
    reference_code, full_name, email, need, category, budget_range, timeframe, source, submitted_by_user_id
  ) values (
    new_reference, clean_name, clean_email, clean_need, clean_category, clean_budget, clean_timeframe, clean_source, auth.uid()
  ) returning id into new_id;

  -- Tell the administrators who follow up. Visitor text never goes into the
  -- notification, only the category and reference. Best effort: a signed-in
  -- caller whose own account is not active must not lose the request.
  begin
  if (select count(*) from public.talent_requests where created_at > now() - interval '1 hour') <= 20 then
    insert into public.notifications (user_id, notification_type, title, body, action_url, data, dedupe_key)
    select distinct membership.user_id, 'talent_request_received', 'New talent request',
      'A visitor asked for help' || coalesce(' with ' || clean_category, '') || '. Reference ' || new_reference || '.',
      '#admin/talent-requests', jsonb_build_object('talent_request_id', new_id, 'reference', new_reference),
      'talent-request:' || new_id::text
    from public.admin_memberships membership
    join public.admin_role_permissions allowed on allowed.role_key = membership.role_key and allowed.permission_key = 'founding.read'
    join public.profiles profile on profile.id = membership.user_id and profile.account_status = 'active'
    where membership.status = 'active'
    on conflict do nothing;
  end if;
  exception when insufficient_privilege then null;
  end;

  return jsonb_build_object('received', true, 'reference', new_reference);
end;
$$;

revoke all on function public.submit_talent_request(text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_talent_request(text, text, text, text, text, text, text, text) to anon, authenticated;

create or replace function public.admin_talent_requests(
  p_status text default null,
  p_query text default null,
  p_limit integer default 30,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  safe_status text := nullif(lower(trim(coalesce(p_status, ''))), '');
  safe_query text := nullif(left(trim(coalesce(p_query, '')), 120), '');
  safe_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  safe_offset integer := greatest(coalesce(p_offset, 0), 0);
  result jsonb;
begin
  perform public.require_admin_permission('founding.read');
  if safe_status is not null and safe_status not in ('new', 'contacted', 'closed') then safe_status := null; end if;
  with filtered as (
    select request.* from public.talent_requests request
    where (safe_status is null or request.status = safe_status)
      and (safe_query is null or request.reference_code ilike '%' || safe_query || '%'
        or request.full_name ilike '%' || safe_query || '%' or request.email ilike '%' || safe_query || '%'
        or request.need ilike '%' || safe_query || '%' or coalesce(request.category, '') ilike '%' || safe_query || '%')
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'counts', (select jsonb_build_object(
      'new', count(*) filter (where status = 'new'),
      'contacted', count(*) filter (where status = 'contacted'),
      'closed', count(*) filter (where status = 'closed')) from public.talent_requests),
    'can_manage', public.admin_has_permission('founding.manage'),
    'rows', coalesce((select jsonb_agg(to_jsonb(page) order by page.created_at desc) from (
      select id, reference_code, full_name, email, need, category, budget_range, timeframe, source, status,
        admin_note, status_changed_at, created_at
      from filtered order by created_at desc limit safe_limit offset safe_offset
    ) page), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function public.admin_talent_requests(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_talent_requests(text, text, integer, integer) to authenticated;

create or replace function public.admin_set_talent_request_status(
  p_request_id uuid,
  p_status text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_status text := lower(trim(coalesce(p_status, '')));
  clean_note text := public.founding_clean_text(p_note, true);
  existing public.talent_requests%rowtype;
begin
  perform public.require_admin_permission('founding.manage', true);
  if next_status not in ('new', 'contacted', 'closed') then
    raise exception 'Choose new, contacted or closed.' using errcode = '22023';
  end if;
  if clean_note is not null and length(clean_note) > 2000 then
    raise exception 'Keep the note under 2,000 characters.' using errcode = '22023';
  end if;
  select * into existing from public.talent_requests where id = p_request_id for update;
  if not found then
    raise exception 'Talent request not found' using errcode = 'P0002';
  end if;
  update public.talent_requests
  set status = next_status,
    admin_note = coalesce(clean_note, admin_note),
    status_changed_at = case when status <> next_status then now() else status_changed_at end,
    status_changed_by_user_id = case when status <> next_status then auth.uid() else status_changed_by_user_id end,
    updated_at = now()
  where id = p_request_id;
  perform public.append_admin_action(
    'founding.talent_request_status', 'talent_requests', p_request_id, null,
    'Talent request ' || existing.reference_code || ' marked ' || next_status,
    jsonb_build_object('status', existing.status), jsonb_build_object('status', next_status),
    jsonb_build_object('reference', existing.reference_code)
  );
  return jsonb_build_object('id', p_request_id, 'status', next_status);
end;
$$;

revoke all on function public.admin_set_talent_request_status(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_set_talent_request_status(uuid, text, text) to authenticated;

-- 3. Beta invites -------------------------------------------------------------------

create table if not exists public.founding_invites (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{6,32}$'),
  role text not null check (role in ('client', 'freelancer')),
  label text check (label is null or length(label) <= 120),
  max_uses integer not null check (max_uses between 1 and 500),
  use_count integer not null default 0 check (use_count >= 0 and use_count <= max_uses),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.founding_invite_redemptions (
  id uuid primary key default gen_random_uuid(),
  invite_id uuid not null references public.founding_invites(id) on delete cascade,
  profile_id uuid not null unique references public.profiles(id) on delete cascade,
  account_role text not null check (account_role in ('client', 'freelancer')),
  redeemed_at timestamptz not null default now()
);

create index if not exists founding_invite_redemptions_invite_idx on public.founding_invite_redemptions (invite_id, redeemed_at desc);

alter table public.founding_invites enable row level security;
alter table public.founding_invites force row level security;
alter table public.founding_invite_redemptions enable row level security;
alter table public.founding_invite_redemptions force row level security;
revoke all on public.founding_invites from public, anon, authenticated;
revoke all on public.founding_invite_redemptions from public, anon, authenticated;
grant all on public.founding_invites to service_role;
grant all on public.founding_invite_redemptions to service_role;

create or replace function public.founding_normalize_invite_code(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g')) ~ '^[A-Z0-9]{6,32}$'
    then upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g')) end
$$;

revoke all on function public.founding_normalize_invite_code(text) from public, anon, authenticated;

-- What the sign-up modal may show about a code: whether it works and the role.
create or replace function public.founding_invite_preview(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  invite public.founding_invites%rowtype;
  normalized text := public.founding_normalize_invite_code(p_code);
begin
  if normalized is null then return jsonb_build_object('status', 'unknown'); end if;
  select * into invite from public.founding_invites where code = normalized;
  if not found or invite.revoked_at is not null then return jsonb_build_object('status', 'unknown'); end if;
  if invite.expires_at <= now() then return jsonb_build_object('status', 'expired', 'role', invite.role); end if;
  if invite.use_count >= invite.max_uses then return jsonb_build_object('status', 'used_up', 'role', invite.role); end if;
  return jsonb_build_object('status', 'valid', 'role', invite.role);
end;
$$;

revoke all on function public.founding_invite_preview(text) from public, anon, authenticated;
grant execute on function public.founding_invite_preview(text) to anon, authenticated;

-- Links the caller's new profile to an invite. Only profiles created in the
-- last 14 days qualify, each profile redeems once, and nothing about review,
-- approval or account status changes.
create or replace function public.redeem_founding_invite(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  normalized text := public.founding_normalize_invite_code(p_code);
  caller_profile public.profiles%rowtype;
  invite public.founding_invites%rowtype;
  existing public.founding_invite_redemptions%rowtype;
begin
  if caller_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;
  select * into caller_profile from public.profiles where id = caller_id;
  if not found or caller_profile.role not in ('client', 'freelancer') then
    raise exception 'Choose your account type before using an invite.' using errcode = '22023';
  end if;
  select * into existing from public.founding_invite_redemptions where profile_id = caller_id;
  if found then
    return jsonb_build_object('status', 'already_redeemed', 'same_invite',
      exists (select 1 from public.founding_invites where id = existing.invite_id and code = normalized));
  end if;
  if caller_profile.created_at < now() - interval '14 days' then
    return jsonb_build_object('status', 'not_new_account');
  end if;
  if normalized is null then return jsonb_build_object('status', 'unknown'); end if;
  select * into invite from public.founding_invites where code = normalized for update;
  if not found or invite.revoked_at is not null then return jsonb_build_object('status', 'unknown'); end if;
  if invite.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  if invite.use_count >= invite.max_uses then return jsonb_build_object('status', 'used_up'); end if;

  insert into public.founding_invite_redemptions (invite_id, profile_id, account_role)
  values (invite.id, caller_id, caller_profile.role);
  update public.founding_invites set use_count = use_count + 1, updated_at = now() where id = invite.id;
  return jsonb_build_object('status', 'redeemed', 'role', invite.role);
end;
$$;

revoke all on function public.redeem_founding_invite(text) from public, anon, authenticated;
grant execute on function public.redeem_founding_invite(text) to authenticated;

create or replace function public.admin_create_founding_invite(
  p_role text,
  p_max_uses integer,
  p_expires_in_days integer,
  p_label text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_role text := lower(trim(coalesce(p_role, '')));
  clean_label text := public.founding_clean_text(p_label);
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  random_bytes bytea;
  new_code text;
  new_id uuid;
  expiry timestamptz;
begin
  perform public.require_admin_permission('founding.manage', true);
  if requested_role not in ('client', 'freelancer') then
    raise exception 'Choose client or freelancer for this invite.' using errcode = '22023';
  end if;
  if p_max_uses is null or p_max_uses < 1 or p_max_uses > 500 then
    raise exception 'Maximum uses must be between 1 and 500.' using errcode = '22023';
  end if;
  if p_expires_in_days is null or p_expires_in_days < 1 or p_expires_in_days > 180 then
    raise exception 'Choose an expiry between 1 and 180 days.' using errcode = '22023';
  end if;
  if clean_label is not null and (length(clean_label) > 120 or clean_label ~ '[<>]') then
    raise exception 'Keep the label under 120 characters, without < or >.' using errcode = '22023';
  end if;
  expiry := now() + make_interval(days => p_expires_in_days);
  loop
    random_bytes := extensions.gen_random_bytes(10);
    new_code := '';
    for byte_index in 0..9 loop
      new_code := new_code || substr(alphabet, (get_byte(random_bytes, byte_index) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.founding_invites where code = new_code);
  end loop;
  insert into public.founding_invites (code, role, label, max_uses, expires_at, created_by_user_id)
  values (new_code, requested_role, clean_label, p_max_uses, expiry, auth.uid())
  returning id into new_id;
  perform public.append_admin_action(
    'founding.invite_created', 'founding_invites', new_id, null,
    'Founding beta invite created for ' || requested_role || 's',
    null, jsonb_build_object('role', requested_role, 'max_uses', p_max_uses, 'expires_at', expiry, 'label', clean_label),
    '{}'::jsonb
  );
  return jsonb_build_object('id', new_id, 'code', new_code, 'role', requested_role, 'max_uses', p_max_uses, 'expires_at', expiry);
end;
$$;

revoke all on function public.admin_create_founding_invite(text, integer, integer, text) from public, anon, authenticated;
grant execute on function public.admin_create_founding_invite(text, integer, integer, text) to authenticated;

create or replace function public.admin_revoke_founding_invite(p_invite_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite public.founding_invites%rowtype;
begin
  perform public.require_admin_permission('founding.manage', true);
  select * into invite from public.founding_invites where id = p_invite_id for update;
  if not found then
    raise exception 'Invite not found' using errcode = 'P0002';
  end if;
  if invite.revoked_at is null then
    update public.founding_invites set revoked_at = now(), updated_at = now() where id = p_invite_id;
    perform public.append_admin_action(
      'founding.invite_revoked', 'founding_invites', p_invite_id, null,
      'Founding beta invite switched off', jsonb_build_object('revoked_at', null),
      jsonb_build_object('revoked_at', now()), jsonb_build_object('use_count', invite.use_count)
    );
  end if;
  return jsonb_build_object('id', p_invite_id, 'revoked', true);
end;
$$;

revoke all on function public.admin_revoke_founding_invite(uuid) from public, anon, authenticated;
grant execute on function public.admin_revoke_founding_invite(uuid) to authenticated;

create or replace function public.admin_founding_invites(p_limit integer default 30, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  safe_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  safe_offset integer := greatest(coalesce(p_offset, 0), 0);
  result jsonb;
begin
  perform public.require_admin_permission('founding.read');
  select jsonb_build_object(
    'total', (select count(*) from public.founding_invites),
    'can_manage', public.admin_has_permission('founding.manage'),
    'rows', coalesce((select jsonb_agg(to_jsonb(page) order by page.created_at desc) from (
      select invite.id, invite.code, invite.role, invite.label, invite.max_uses, invite.use_count, invite.expires_at,
        invite.revoked_at, invite.created_at,
        case when invite.revoked_at is not null then 'revoked' when invite.expires_at <= now() then 'expired'
          when invite.use_count >= invite.max_uses then 'used_up' else 'active' end as state,
        coalesce((select jsonb_agg(jsonb_build_object(
            'profile_id', redemption.profile_id, 'account_role', redemption.account_role,
            'name', coalesce(nullif(profile.full_name, ''), profile.email),
            'review_status', profile.profile_review_status, 'redeemed_at', redemption.redeemed_at)
          order by redemption.redeemed_at desc)
          from public.founding_invite_redemptions redemption
          join public.profiles profile on profile.id = redemption.profile_id
          where redemption.invite_id = invite.id), '[]'::jsonb) as redemptions
      from public.founding_invites invite
      order by invite.created_at desc limit safe_limit offset safe_offset
    ) page), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function public.admin_founding_invites(integer, integer) from public, anon, authenticated;
grant execute on function public.admin_founding_invites(integer, integer) to authenticated;

comment on table public.talent_requests is
  'Founding-beta "Tell us what you need" requests from visitors. Written only by submit_talent_request; read only through admin RPCs.';
comment on table public.founding_invites is
  'Founding-beta invite codes. Invites never gate sign-up and never bypass profile approval.';
comment on table public.founding_invite_redemptions is
  'Links a new profile to the founding-beta invite it signed up with (one per profile).';

select public.attach_admin_view_session_guards();
