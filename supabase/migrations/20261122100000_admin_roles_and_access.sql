-- Roles & access: custom administrator roles, a per-feature permission
-- matrix, administrator assignment by email and lock-out guards.
--
-- Every write goes through a SECURITY DEFINER function that checks the
-- caller's permission with a recent authenticator (MFA) code, validates its
-- input and records an audit entry. Authenticated users still cannot write the
-- admin_* tables directly: they only hold SELECT, and the guard triggers below
-- refuse API writes unless the trusted function has switched on
-- workora.allow_admin_role_change for its own transaction.
--
-- Re-runnable: every statement is idempotent.

-- 1. Permission catalogue metadata -------------------------------------------

alter table public.admin_permissions
  add column if not exists area text,
  add column if not exists label text,
  add column if not exists sort_order integer not null default 100,
  add column if not exists custom_role_grantable boolean not null default true;

alter table public.admin_roles
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists created_by_user_id uuid references auth.users(id) on delete set null;

alter table public.admin_roles drop constraint if exists admin_roles_description_length_check;
alter table public.admin_roles add constraint admin_roles_description_length_check
  check (length(description) <= 500);

create unique index if not exists admin_roles_display_name_unique
  on public.admin_roles (lower(trim(display_name)));

-- New permissions.
insert into public.admin_permissions (permission_key, description, risk_level)
values
  ('admin_roles.manage', 'Create, edit and delete administrator roles and choose what each role can do.', 'critical'),
  ('users.view_as', 'Open a time-limited, read-only view of a client or freelancer account.', 'critical')
on conflict (permission_key) do nothing;

-- Plain-English labels, descriptions and feature areas for the matrix.
with metadata (permission_key, area, label, description, sort_order, grantable) as (
  values
    ('overview.read', 'Overview', 'See the overview', 'See live counts for people, jobs, cases, support and payments on the Control Centre home page.', 10, true),
    ('search.use', 'Overview', 'Use global search', 'Search across people, jobs, contracts, cases and payment references.', 11, true),
    ('users.read', 'Users', 'See users', 'Open the user, client and freelancer directories and each account''s summary.', 20, true),
    ('users.restrict', 'Users', 'Restrict accounts', 'Apply and release restrictions such as blocking messaging, payments or the whole account.', 21, true),
    ('users.bulk_restrict', 'Users', 'Restrict many accounts at once', 'Apply restrictions to several accounts in one action.', 22, true),
    ('users.export', 'Users', 'Export user data', 'Download user lists for reporting.', 23, true),
    ('users.view_as', 'Users', 'View as a user (read-only)', 'Open a 30-minute, read-only view of a client or freelancer account to see exactly what they see. Nothing can be changed.', 24, true),
    ('users.review', 'Approvals', 'Approve new profiles', 'Approve, ask for changes on, or decline new client and freelancer profiles.', 30, true),
    ('companies.read', 'Companies', 'See companies', 'See client companies and who belongs to them.', 40, true),
    ('companies.manage', 'Companies', 'Verify companies', 'Verify, reject or reset the verification of client companies.', 41, true),
    ('marketplace.read', 'Marketplace', 'See jobs and contracts', 'See jobs, proposals, invitations, contracts, milestones, deliverables and work diaries.', 50, true),
    ('marketplace.moderate', 'Marketplace', 'Moderate jobs and contracts', 'Hide or restore jobs, pause or resume contracts and void work-diary entries.', 51, true),
    ('trust.read', 'Trust & Safety', 'See reports and disputes', 'See safety reports, disputes and risk signals.', 60, true),
    ('trust.manage', 'Trust & Safety', 'Handle reports and disputes', 'Assign, investigate and resolve safety reports and disputes.', 61, true),
    ('communications.report_manage', 'Trust & Safety', 'Handle reported messages', 'Review and resolve messages that members reported.', 62, true),
    ('communications.case_read', 'Support', 'Read case messages', 'Read the messages linked to a support, report or dispute case. Nothing else in the inbox is visible.', 71, true),
    ('support.read', 'Support', 'See support requests', 'See the support queue and the account context for each request.', 70, true),
    ('support.manage', 'Support', 'Work support requests', 'Assign support requests and change their status.', 72, true),
    ('finance.read', 'Finance', 'See payments', 'See payments, refunds and invoices with sensitive details masked.', 80, true),
    ('finance.export', 'Finance', 'Export financial data', 'Download payment data for reporting.', 81, true),
    ('finance.adjust', 'Finance', 'Make financial adjustments', 'Create controlled financial adjustments or holds.', 82, true),
    ('credits.read', 'Credits', 'See credits', 'See GoSparks and account credit history.', 90, true),
    ('credits.issue', 'Credits', 'Issue credits', 'Request or issue GoSparks and account credits, and create reversals.', 91, true),
    ('credits.approve', 'Credits', 'Approve large credits', 'Approve high-value credits requested by another administrator.', 92, true),
    ('content.read', 'Content', 'See content', 'See categories, skills and other marketplace content.', 100, true),
    ('content.manage', 'Content', 'Edit content', 'Turn categories and skills on or off.', 101, true),
    ('feature_flags.read', 'Feature flags', 'See feature flags', 'See which platform features are switched on.', 110, true),
    ('feature_flags.manage', 'Feature flags', 'Change feature flags', 'Create feature flags and switch features on or off for everyone.', 111, true),
    ('settings.read', 'Settings', 'See platform settings', 'See platform-wide settings (never secrets).', 120, true),
    ('settings.manage', 'Settings', 'Change platform settings', 'Change platform-wide settings. Changes apply immediately.', 121, true),
    ('audit.read', 'Audit', 'See audit history', 'See the permanent record of every administrator action.', 130, true),
    ('audit.write', 'Audit', 'Record audit entries', 'Needed by every permission that changes something, so each change is written to the audit history. Added automatically.', 131, true),
    ('security.read', 'Security & system', 'See security events', 'See administrator sign-in and security events.', 140, true),
    ('system.read', 'Security & system', 'See system health', 'See service health signals.', 141, true),
    ('admin_team.read', 'Admin team', 'See the admin team', 'See who the administrators are, their roles and what each role can do.', 150, true),
    ('admin_team.manage', 'Admin team', 'Manage administrators', 'Add administrators, change their role, and activate or deactivate them.', 151, true),
    ('admin_roles.manage', 'Admin team', 'Manage roles', 'Create, rename and delete roles and switch individual permissions on or off.', 152, true),
    ('legacy.full_access', 'Platform internals', 'Full legacy access', 'Unrestricted access to older administrator tools. Reserved for the Super Administrator.', 200, false)
)
update public.admin_permissions permission
set area = metadata.area,
    label = metadata.label,
    description = metadata.description,
    sort_order = metadata.sort_order,
    custom_role_grantable = metadata.grantable
from metadata
where permission.permission_key = metadata.permission_key;

-- Area for permissions added later without metadata, e.g. 'payouts.read' -> 'Payouts'.
create or replace function public.admin_permission_area(p_permission_key text, p_area text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(nullif(trim(p_area), ''),
    initcap(replace(split_part(p_permission_key, '.', 1), '_', ' ')))
$$;

-- A permission "changes something" unless it only reads or searches. Roles
-- holding any such permission need audit.write, because every change is
-- recorded through append_admin_action.
create or replace function public.admin_permission_needs_audit(p_permission_key text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_permission_key !~ '\.(read|use)$' and p_permission_key <> 'audit.write'
$$;

-- 2. Fail-closed guards on role tables ----------------------------------------

create or replace function public.guard_admin_role_tables()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  role_value text;
  -- Trusted functions switch the flag on for their own transaction. Direct
  -- database sessions without an API identity (migrations) are also trusted.
  allowed boolean := coalesce(current_setting('workora.allow_admin_role_change', true), '') = 'on'
    or (auth.uid() is null and coalesce(auth.role(), '') = '' and current_user in ('postgres', 'supabase_admin'));
begin
  if not allowed then
    raise exception 'Administrator roles can only be changed through the Roles & access tools'
      using errcode = '42501';
  end if;

  if tg_table_name = 'admin_roles' then
    role_value := case when tg_op = 'DELETE' then old.role_key else new.role_key end;
    if tg_op = 'DELETE' and old.is_system then
      raise exception 'Built-in roles cannot be deleted' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE' and (new.role_key <> old.role_key or new.is_system <> old.is_system) then
      raise exception 'A role key and its built-in status cannot change' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE' and old.role_key = 'super_admin'
      and (new.display_name <> old.display_name or new.description <> old.description)
      and coalesce(current_setting('workora.allow_admin_role_change', true), '') = 'on' then
      raise exception 'The Super Administrator role is locked' using errcode = '23514';
    end if;
  else
    role_value := case when tg_op = 'DELETE' then old.role_key else new.role_key end;
    -- The Super Administrator always holds every permission.
    if tg_op in ('DELETE', 'UPDATE') and old.role_key = 'super_admin'
      and coalesce(current_setting('workora.allow_admin_role_change', true), '') = 'on' then
      raise exception 'The Super Administrator role is locked' using errcode = '23514';
    end if;
    if tg_op in ('INSERT', 'UPDATE') and new.role_key <> 'super_admin' and exists (
      select 1 from public.admin_permissions permission
      where permission.permission_key = new.permission_key and not permission.custom_role_grantable
    ) and coalesce(current_setting('workora.allow_admin_role_change', true), '') = 'on' then
      raise exception 'This permission is reserved for the Super Administrator' using errcode = '23514';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function public.guard_admin_role_tables() from public, anon, authenticated;

drop trigger if exists guard_admin_roles_writes on public.admin_roles;
create trigger guard_admin_roles_writes
  before insert or update or delete on public.admin_roles
  for each row execute function public.guard_admin_role_tables();

drop trigger if exists guard_admin_role_permission_writes on public.admin_role_permissions;
create trigger guard_admin_role_permission_writes
  before insert or update or delete on public.admin_role_permissions
  for each row execute function public.guard_admin_role_tables();

-- New permissions (from any future migration) are granted to the Super
-- Administrator immediately, so that role always holds everything.
create or replace function public.grant_new_permission_to_super_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare previous text := coalesce(current_setting('workora.allow_admin_role_change', true), '');
begin
  perform set_config('workora.allow_admin_role_change', 'on', true);
  insert into public.admin_role_permissions (role_key, permission_key)
  select 'super_admin', new.permission_key
  where exists (select 1 from public.admin_roles where role_key = 'super_admin')
  on conflict do nothing;
  perform set_config('workora.allow_admin_role_change', previous, true);
  return new;
end;
$$;

revoke all on function public.grant_new_permission_to_super_admin() from public, anon, authenticated;

drop trigger if exists grant_new_permission_to_super_admin on public.admin_permissions;
create trigger grant_new_permission_to_super_admin
  after insert on public.admin_permissions
  for each row execute function public.grant_new_permission_to_super_admin();

-- Default grants and super-admin backfill.
insert into public.admin_role_permissions (role_key, permission_key)
select 'super_admin', permission_key from public.admin_permissions
on conflict do nothing;

insert into public.admin_role_permissions (role_key, permission_key)
select role_key, 'users.view_as' from public.admin_roles
where role_key in ('support_admin', 'operations_admin')
on conflict do nothing;

-- 3. Read model -----------------------------------------------------------------

create or replace function public.admin_access_catalog()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('admin_team.read', true);
  return jsonb_build_object(
    'me', jsonb_build_object('user_id', auth.uid(), 'role', public.current_admin_role()),
    'can_manage_roles', public.admin_has_permission('admin_roles.manage'),
    'can_manage_team', public.admin_has_permission('admin_team.manage'),
    'permissions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'permission_key', permission.permission_key,
        'area', public.admin_permission_area(permission.permission_key, permission.area),
        'label', coalesce(nullif(permission.label, ''), permission.permission_key),
        'description', permission.description,
        'risk_level', permission.risk_level,
        'grantable', permission.custom_role_grantable,
        'needs_audit', public.admin_permission_needs_audit(permission.permission_key)
      ) order by permission.sort_order, permission.permission_key)
      from public.admin_permissions permission
    ), '[]'::jsonb),
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'role_key', role_row.role_key,
        'display_name', role_row.display_name,
        'description', role_row.description,
        'is_system', role_row.is_system,
        'is_locked', role_row.role_key = 'super_admin',
        'updated_at', role_row.updated_at,
        'member_count', (select count(*) from public.admin_memberships m where m.role_key = role_row.role_key),
        'active_member_count', (select count(*) from public.admin_memberships m where m.role_key = role_row.role_key and m.status = 'active'),
        'permissions', coalesce((
          select jsonb_agg(granted.permission_key order by granted.permission_key)
          from public.admin_role_permissions granted where granted.role_key = role_row.role_key
        ), '[]'::jsonb)
      ) order by (role_row.role_key = 'super_admin') desc, role_row.is_system desc, role_row.display_name)
      from public.admin_roles role_row
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_team_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('admin_team.read', true);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', membership.user_id,
      'display_name', coalesce(nullif(profile.display_name, ''), nullif(profile.full_name, ''), split_part(profile.email, '@', 1)),
      'email', profile.email,
      'role_key', membership.role_key,
      'role_name', role_row.display_name,
      'status', membership.status,
      'is_me', membership.user_id = auth.uid(),
      'created_at', membership.created_at,
      'updated_at', membership.updated_at,
      'last_sign_in_at', auth_user.last_sign_in_at,
      'mfa_enrolled', exists (select 1 from auth.mfa_factors factor where factor.user_id = membership.user_id and factor.status = 'verified'),
      'effective_permissions', case when membership.status = 'active' and profile.role = 'admin' then coalesce((
        select jsonb_agg(granted.permission_key order by granted.permission_key)
        from public.admin_role_permissions granted where granted.role_key = membership.role_key
      ), '[]'::jsonb) else '[]'::jsonb end
    ) order by membership.status, coalesce(nullif(profile.display_name, ''), profile.email))
    from public.admin_memberships membership
    join public.profiles profile on profile.id = membership.user_id
    join public.admin_roles role_row on role_row.role_key = membership.role_key
    left join auth.users auth_user on auth_user.id = membership.user_id
  ), '[]'::jsonb);
end;
$$;

-- 4. Role writes ------------------------------------------------------------------

-- Validates a requested permission set and adds audit.write when needed.
create or replace function public.admin_normalize_role_permissions(p_permissions text[])
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  requested text[] := coalesce((
    select array_agg(distinct trim(item)) from unnest(coalesce(p_permissions, '{}'::text[])) item
    where trim(coalesce(item, '')) <> ''
  ), '{}'::text[]);
  unknown_key text;
  reserved_key text;
begin
  if cardinality(requested) = 0 then
    raise exception 'Choose at least one permission for this role' using errcode = '22023';
  end if;
  if cardinality(requested) > 200 then
    raise exception 'Too many permissions were sent' using errcode = '22023';
  end if;
  select item into unknown_key from unnest(requested) item
  where not exists (select 1 from public.admin_permissions p where p.permission_key = item) limit 1;
  if unknown_key is not null then
    raise exception 'Unknown permission: %', left(unknown_key, 80) using errcode = '22023';
  end if;
  select item into reserved_key from unnest(requested) item
  join public.admin_permissions p on p.permission_key = item
  where not p.custom_role_grantable limit 1;
  if reserved_key is not null then
    raise exception 'The % permission is reserved for the Super Administrator', reserved_key using errcode = '22023';
  end if;
  if exists (select 1 from unnest(requested) item where public.admin_permission_needs_audit(item))
    and not ('audit.write' = any(requested)) then
    requested := array_append(requested, 'audit.write');
  end if;
  return (select array_agg(item order by item) from unnest(requested) item);
end;
$$;

create or replace function public.admin_clean_role_text(p_value text, p_min integer, p_max integer, p_label text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare cleaned text := regexp_replace(trim(coalesce(p_value, '')), '\s+', ' ', 'g');
begin
  if length(cleaned) < p_min or length(cleaned) > p_max then
    raise exception '% must be between % and % characters', p_label, p_min, p_max using errcode = '22023';
  end if;
  if cleaned ~ '[<>]' then
    raise exception '% cannot contain < or >', p_label using errcode = '22023';
  end if;
  return cleaned;
end;
$$;

create or replace function public.admin_create_role(
  p_display_name text,
  p_description text,
  p_permissions text[],
  p_reason text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_name text;
  clean_description text;
  normalized text[];
  base_key text;
  new_key text;
  suffix integer := 1;
begin
  perform public.require_admin_permission('admin_roles.manage', true);
  clean_name := public.admin_clean_role_text(p_display_name, 3, 60, 'Role name');
  clean_description := case when trim(coalesce(p_description, '')) = '' then ''
    else public.admin_clean_role_text(p_description, 1, 500, 'Description') end;
  if exists (select 1 from public.admin_roles where lower(trim(display_name)) = lower(clean_name)) then
    raise exception 'A role with this name already exists' using errcode = '23514';
  end if;
  if (select count(*) from public.admin_roles where not is_system) >= 50 then
    raise exception 'Delete an unused custom role before creating another' using errcode = '23514';
  end if;
  normalized := public.admin_normalize_role_permissions(p_permissions);

  base_key := 'custom_' || left(trim(both '_' from regexp_replace(lower(clean_name), '[^a-z0-9]+', '_', 'g')), 36);
  if base_key = 'custom_' then base_key := 'custom_role'; end if;
  new_key := base_key;
  while exists (select 1 from public.admin_roles where role_key = new_key) loop
    suffix := suffix + 1;
    new_key := base_key || '_' || suffix;
  end loop;

  perform set_config('workora.allow_admin_role_change', 'on', true);
  insert into public.admin_roles (role_key, display_name, description, is_system, created_by_user_id)
  values (new_key, clean_name, clean_description, false, auth.uid());
  insert into public.admin_role_permissions (role_key, permission_key)
  select new_key, item from unnest(normalized) item;
  perform set_config('workora.allow_admin_role_change', 'off', true);

  perform public.append_admin_action('admin.role_created', 'admin_roles', null, null, p_reason,
    null,
    jsonb_build_object('role_key', new_key, 'display_name', clean_name, 'permissions', to_jsonb(normalized)),
    jsonb_build_object('role_key', new_key));
  return new_key;
end;
$$;

create or replace function public.admin_update_role(
  p_role_key text,
  p_display_name text,
  p_description text,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  role_row public.admin_roles%rowtype;
  clean_name text;
  clean_description text;
begin
  perform public.require_admin_permission('admin_roles.manage', true);
  select * into role_row from public.admin_roles where role_key = p_role_key for update;
  if not found then raise exception 'Role not found' using errcode = 'P0002'; end if;
  if role_row.is_system then
    raise exception 'Built-in roles keep their name and description' using errcode = '23514';
  end if;
  clean_name := public.admin_clean_role_text(p_display_name, 3, 60, 'Role name');
  clean_description := case when trim(coalesce(p_description, '')) = '' then ''
    else public.admin_clean_role_text(p_description, 1, 500, 'Description') end;
  if exists (select 1 from public.admin_roles where lower(trim(display_name)) = lower(clean_name) and role_key <> p_role_key) then
    raise exception 'A role with this name already exists' using errcode = '23514';
  end if;
  perform set_config('workora.allow_admin_role_change', 'on', true);
  update public.admin_roles set display_name = clean_name, description = clean_description, updated_at = now()
  where role_key = p_role_key;
  perform set_config('workora.allow_admin_role_change', 'off', true);
  perform public.append_admin_action('admin.role_updated', 'admin_roles', null, null, p_reason,
    jsonb_build_object('role_key', role_row.role_key, 'display_name', role_row.display_name, 'description', role_row.description),
    jsonb_build_object('role_key', role_row.role_key, 'display_name', clean_name, 'description', clean_description),
    jsonb_build_object('role_key', role_row.role_key));
end;
$$;

create or replace function public.admin_set_role_permissions(
  p_role_key text,
  p_permissions text[],
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  role_row public.admin_roles%rowtype;
  normalized text[];
  before_set text[];
  added text[];
  removed text[];
begin
  perform public.require_admin_permission('admin_roles.manage', true);
  select * into role_row from public.admin_roles where role_key = p_role_key for update;
  if not found then raise exception 'Role not found' using errcode = 'P0002'; end if;
  if role_row.role_key = 'super_admin' then
    raise exception 'The Super Administrator role is locked and always has every permission' using errcode = '23514';
  end if;
  normalized := public.admin_normalize_role_permissions(p_permissions);
  select coalesce(array_agg(permission_key order by permission_key), '{}'::text[]) into before_set
  from public.admin_role_permissions where role_key = p_role_key;

  -- Lock-out guard: nobody can take role management away from themselves.
  if public.current_admin_role() = p_role_key
    and 'admin_roles.manage' = any(before_set) and not ('admin_roles.manage' = any(normalized)) then
    raise exception 'You cannot remove role management from your own role. Ask another administrator to do it.'
      using errcode = '23514';
  end if;

  added := coalesce((select array_agg(item order by item) from unnest(normalized) item where not item = any(before_set)), '{}'::text[]);
  removed := coalesce((select array_agg(item order by item) from unnest(before_set) item where not item = any(normalized)), '{}'::text[]);
  if cardinality(added) = 0 and cardinality(removed) = 0 then
    return jsonb_build_object('role_key', p_role_key, 'added', '[]'::jsonb, 'removed', '[]'::jsonb, 'changed', false);
  end if;

  perform set_config('workora.allow_admin_role_change', 'on', true);
  delete from public.admin_role_permissions where role_key = p_role_key and permission_key = any(removed);
  insert into public.admin_role_permissions (role_key, permission_key)
  select p_role_key, item from unnest(added) item on conflict do nothing;
  update public.admin_roles set updated_at = now() where role_key = p_role_key;
  perform set_config('workora.allow_admin_role_change', 'off', true);

  perform public.append_admin_action('admin.role_permissions_updated', 'admin_role_permissions', null, null, p_reason,
    jsonb_build_object('role_key', p_role_key, 'permissions', to_jsonb(before_set)),
    jsonb_build_object('role_key', p_role_key, 'permissions', to_jsonb(normalized)),
    jsonb_build_object('role_key', p_role_key, 'added', to_jsonb(added), 'removed', to_jsonb(removed)));
  return jsonb_build_object('role_key', p_role_key, 'added', to_jsonb(added), 'removed', to_jsonb(removed), 'changed', true);
end;
$$;

create or replace function public.admin_delete_role(
  p_role_key text,
  p_reassign_to text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  role_row public.admin_roles%rowtype;
  member_ids uuid[];
  before_permissions text[];
begin
  perform public.require_admin_permission('admin_roles.manage', true);
  select * into role_row from public.admin_roles where role_key = p_role_key for update;
  if not found then raise exception 'Role not found' using errcode = 'P0002'; end if;
  if role_row.is_system then
    raise exception 'Built-in roles cannot be deleted' using errcode = '23514';
  end if;
  select coalesce(array_agg(user_id), '{}'::uuid[]) into member_ids
  from public.admin_memberships where role_key = p_role_key;

  if cardinality(member_ids) > 0 then
    if nullif(trim(coalesce(p_reassign_to, '')), '') is null then
      raise exception 'This role still has administrators. Choose another role for them first.' using errcode = '23514';
    end if;
    if p_reassign_to = p_role_key or not exists (select 1 from public.admin_roles where role_key = p_reassign_to) then
      raise exception 'Choose a different, existing role for the current members' using errcode = '22023';
    end if;
    if p_reassign_to = 'super_admin' and public.current_admin_role() <> 'super_admin' then
      raise exception 'Only a Super Administrator can assign the Super Administrator role' using errcode = '42501';
    end if;
    if auth.uid() = any(member_ids)
      and not exists (select 1 from public.admin_role_permissions where role_key = p_reassign_to and permission_key = 'admin_roles.manage') then
      raise exception 'You cannot move yourself to a role without role management. Choose a role that keeps it.'
        using errcode = '23514';
    end if;
    update public.admin_memberships set role_key = p_reassign_to, updated_at = now() where role_key = p_role_key;
    -- Access changed, so members sign in again with their new role.
    delete from auth.sessions where user_id = any(member_ids) and user_id <> auth.uid();
  end if;

  select coalesce(array_agg(permission_key order by permission_key), '{}'::text[]) into before_permissions
  from public.admin_role_permissions where role_key = p_role_key;
  perform set_config('workora.allow_admin_role_change', 'on', true);
  delete from public.admin_role_permissions where role_key = p_role_key;
  delete from public.admin_roles where role_key = p_role_key;
  perform set_config('workora.allow_admin_role_change', 'off', true);

  perform public.append_admin_action('admin.role_deleted', 'admin_roles', null, null, p_reason,
    jsonb_build_object('role_key', p_role_key, 'display_name', role_row.display_name, 'permissions', to_jsonb(before_permissions)),
    null,
    jsonb_build_object('role_key', p_role_key, 'reassigned_to', nullif(p_reassign_to, ''), 'members_moved', cardinality(member_ids)));
  return jsonb_build_object('role_key', p_role_key, 'members_moved', cardinality(member_ids));
end;
$$;

-- 5. Membership writes ------------------------------------------------------------

create or replace function public.admin_update_membership(p_user_id uuid, p_role_key text, p_status text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare before_value jsonb; changed boolean;
begin
  perform public.require_admin_permission('admin_team.manage', true);
  if p_status not in ('active', 'inactive') then
    raise exception 'Status must be active or inactive' using errcode = '22023';
  end if;
  if not exists (select 1 from public.admin_roles where role_key = p_role_key) then
    raise exception 'Choose an existing role' using errcode = '22023';
  end if;
  if p_user_id = auth.uid() and p_status <> 'active' then
    raise exception 'Administrators cannot deactivate their current membership' using errcode = '22023';
  end if;
  -- Lock-out and escalation guards: nobody changes their own role (so nobody
  -- removes their own role management or promotes themselves), and only a
  -- Super Administrator can hand out the Super Administrator role.
  if p_user_id = auth.uid() and p_role_key is distinct from public.current_admin_role() then
    raise exception 'You cannot change your own role. Ask another administrator to do it.'
      using errcode = '23514';
  end if;
  if p_role_key = 'super_admin' and public.current_admin_role() <> 'super_admin' then
    raise exception 'Only a Super Administrator can assign the Super Administrator role' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id and role = 'admin'
    and account_status = 'active' and email_verified_at is not null) then
    raise exception 'Target must have an active verified administrator profile' using errcode = '23514';
  end if;
  select to_jsonb(membership) into before_value from public.admin_memberships membership
  where user_id = p_user_id;
  changed := before_value is null
    or before_value ->> 'role_key' is distinct from p_role_key
    or before_value ->> 'status' is distinct from p_status;
  insert into public.admin_memberships (
    user_id, role_key, status, provisioned_by_user_id, provisioned_by_source,
    deactivated_at, deactivated_by_user_id
  ) values (
    p_user_id, p_role_key, p_status, auth.uid(), 'admin_action',
    case when p_status = 'inactive' then now() else null end,
    case when p_status = 'inactive' then auth.uid() else null end
  ) on conflict (user_id) do update
  set role_key = excluded.role_key, status = excluded.status,
      updated_at = now(), deactivated_at = excluded.deactivated_at,
      deactivated_by_user_id = excluded.deactivated_by_user_id;
  if changed and p_user_id <> auth.uid() then delete from auth.sessions where user_id = p_user_id; end if;
  perform public.append_admin_action('admin.membership_updated', 'admin_memberships',
    null, p_user_id, p_reason, before_value,
    (select to_jsonb(membership) from public.admin_memberships membership where user_id = p_user_id),
    jsonb_build_object('sessions_revoked', changed and p_user_id <> auth.uid()));
end;
$$;

-- Add an administrator by the email of an existing, verified administrator
-- account. Client and freelancer accounts are never turned into
-- administrators: admins use a separate account created with the trusted
-- provisioning tool (npm run auth:provision-admin).
create or replace function public.admin_add_admin(p_email text, p_role_key text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_email text := lower(trim(coalesce(p_email, '')));
  target public.profiles%rowtype;
begin
  perform public.require_admin_permission('admin_team.manage', true);
  if clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(clean_email) > 254 then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;
  select * into target from public.profiles where lower(email) = clean_email;
  if not found then
    raise exception 'No GoWorkora account uses that email. Create the administrator account first.' using errcode = '22023';
  end if;
  if target.role <> 'admin' then
    raise exception 'That email belongs to a client or freelancer account. Administrators need a separate administrator account.'
      using errcode = '22023';
  end if;
  if target.account_status <> 'active' or target.email_verified_at is null then
    raise exception 'That administrator account has not verified its email yet' using errcode = '22023';
  end if;
  if exists (select 1 from public.admin_memberships where user_id = target.id and status = 'active') then
    raise exception 'That person is already an active administrator. Change their role in the list instead.' using errcode = '22023';
  end if;
  perform public.admin_update_membership(target.id, p_role_key, 'active', p_reason);
  return jsonb_build_object('user_id', target.id, 'role_key', p_role_key);
end;
$$;

-- 6. Privileges ---------------------------------------------------------------------

revoke all on function public.admin_permission_area(text, text) from public, anon;
revoke all on function public.admin_permission_needs_audit(text) from public, anon;
revoke all on function public.admin_normalize_role_permissions(text[]) from public, anon, authenticated;
revoke all on function public.admin_clean_role_text(text, integer, integer, text) from public, anon, authenticated;
grant execute on function public.admin_permission_area(text, text) to authenticated;
grant execute on function public.admin_permission_needs_audit(text) to authenticated;

do $$
declare signature text;
begin
  foreach signature in array array[
    'public.admin_access_catalog()',
    'public.admin_team_overview()',
    'public.admin_create_role(text, text, text[], text)',
    'public.admin_update_role(text, text, text, text)',
    'public.admin_set_role_permissions(text, text[], text)',
    'public.admin_delete_role(text, text, text)',
    'public.admin_update_membership(uuid, text, text, text)',
    'public.admin_add_admin(text, text, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', signature);
    execute format('grant execute on function %s to authenticated', signature);
  end loop;
end;
$$;
