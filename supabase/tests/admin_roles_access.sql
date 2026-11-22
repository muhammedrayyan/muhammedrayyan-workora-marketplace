begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(42);

create or replace function pg_temp.as_admin(p_user_id uuid, p_recent boolean default true)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal2',
    'session_id', gen_random_uuid()::text,
    'amr', jsonb_build_array(jsonb_build_object('method', 'totp',
      'timestamp', extract(epoch from now() - case when p_recent then interval '0' else interval '1 hour' end)::bigint))
  )::text, true);
end;
$$;

-- Local-only identities: two super administrators, one support administrator,
-- and a client account.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
  crypt('local-test-only', gen_salt('bf')), now(), now(),
  '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Role Test"}', now(), now(), '', '', '', ''
from (values
  ('a1000000-0000-4000-8000-000000000001'::uuid, 'roles-super-1@test.invalid'),
  ('a2000000-0000-4000-8000-000000000001'::uuid, 'roles-super-2@test.invalid'),
  ('a3000000-0000-4000-8000-000000000001'::uuid, 'roles-support@test.invalid'),
  ('a4000000-0000-4000-8000-000000000001'::uuid, 'roles-newadmin@test.invalid'),
  ('a5000000-0000-4000-8000-000000000001'::uuid, 'roles-client@test.invalid')
) as people(id, email);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set role = 'admin', account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_visibility = 'private'
where id in ('a1000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001',
             'a3000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001');
update public.profiles set account_status = 'active', email_verified_at = now() where id = 'a5000000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);
insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('a1000000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool'),
       ('a2000000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool'),
       ('a3000000-0000-4000-8000-000000000001', 'support_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;

-- Catalogue -------------------------------------------------------------------

select ok(exists (select 1 from public.admin_permissions where permission_key = 'admin_roles.manage' and risk_level = 'critical'),
  'admin_roles.manage exists and is critical');
select ok(exists (select 1 from public.admin_permissions where permission_key = 'users.view_as'),
  'users.view_as exists');
select is((select count(*)::int from public.admin_permissions where area is null or label is null), 0,
  'every permission has a feature area and a plain-English label');
select is(
  (select count(*)::int from public.admin_permissions p where not exists (
    select 1 from public.admin_role_permissions r where r.role_key = 'super_admin' and r.permission_key = p.permission_key)),
  0, 'the Super Administrator holds every permission');
select is(
  (select array_agg(role_key order by role_key) from public.admin_role_permissions where permission_key = 'admin_roles.manage'),
  array['super_admin'], 'only the Super Administrator manages roles by default');
select is(
  (select array_agg(role_key order by role_key) from public.admin_role_permissions where permission_key = 'users.view_as'),
  array['operations_admin', 'super_admin', 'support_admin'], 'view-as defaults to super, support and operations');

-- New permissions added later are granted to the Super Administrator.
insert into public.admin_permissions (permission_key, description, risk_level)
values ('payouts.read', 'Test permission added by a later migration.', 'read');
select ok(exists (select 1 from public.admin_role_permissions where role_key = 'super_admin' and permission_key = 'payouts.read'),
  'a newly added permission is granted to the Super Administrator automatically');

-- Direct writes stay blocked ------------------------------------------------------

select pg_temp.as_admin('a1000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$insert into public.admin_roles (role_key, display_name, is_system) values ('custom_sneaky', 'Sneaky role', false)$$,
  '42501', null, 'authenticated cannot insert roles directly');
select throws_ok($$delete from public.admin_role_permissions where role_key = 'support_admin'$$,
  '42501', null, 'authenticated cannot delete role permissions directly');
reset role;

-- Role CRUD -------------------------------------------------------------------------

select pg_temp.as_admin('a1000000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.admin_create_role('Test Help Desk', 'Help desk reading only.', array['users.read', 'support.read', 'audit.read'], 'Creating the help desk role for testing'),
  'custom_test_help_desk', 'a super admin creates a custom role');
select is(
  (select array_agg(permission_key order by permission_key) from public.admin_role_permissions where role_key = 'custom_test_help_desk'),
  array['audit.read', 'support.read', 'users.read'], 'the role holds exactly the chosen read permissions');
select throws_ok($$select public.admin_create_role('test help desk', '', array['users.read'], 'Duplicate role name attempt here')$$,
  '23514', 'A role with this name already exists', 'role names are unique ignoring case');
select throws_ok($$select public.admin_create_role('No perms', '', array[]::text[], 'Role without permissions attempt')$$,
  '22023', 'Choose at least one permission for this role', 'a role needs at least one permission');
select throws_ok($$select public.admin_create_role('Bad perm', '', array['made.up'], 'Role with unknown permission attempt')$$,
  '22023', 'Unknown permission: made.up', 'unknown permissions are refused');
select throws_ok($$select public.admin_create_role('Legacy', '', array['legacy.full_access'], 'Role with reserved permission attempt')$$,
  '22023', 'The legacy.full_access permission is reserved for the Super Administrator', 'reserved permissions cannot be granted');
select throws_ok($$select public.admin_create_role('<b>x</b>', '', array['users.read'], 'Role with markup in its name here')$$,
  '22023', 'Role name cannot contain < or >', 'markup in names is refused');

-- Permission toggles.
select is((public.admin_set_role_permissions('custom_test_help_desk', array['users.read', 'support.read', 'support.manage'], 'Letting help desk work tickets now') ->> 'changed')::boolean,
  true, 'permissions can be switched on and off');
select is(
  (select array_agg(permission_key order by permission_key) from public.admin_role_permissions where role_key = 'custom_test_help_desk'),
  array['audit.write', 'support.manage', 'support.read', 'users.read'],
  'a permission that changes something switches on audit.write automatically');
select ok(exists (select 1 from public.admin_actions where action_type = 'admin.role_permissions_updated'
  and metadata -> 'removed' ? 'audit.read'), 'permission changes are audited with what was removed');
select throws_ok($$select public.admin_set_role_permissions('super_admin', array['users.read'], 'Trying to trim the super admin role')$$,
  '23514', 'The Super Administrator role is locked and always has every permission', 'the Super Administrator role is locked');
select lives_ok($$select public.admin_update_role('custom_test_help_desk', 'Test Help Desk Two', 'Renamed role', 'Renaming the help desk role now')$$,
  'a custom role can be renamed');
select throws_ok($$select public.admin_update_role('support_admin', 'Renamed builtin', '', 'Trying to rename a built-in role')$$,
  '23514', 'Built-in roles keep their name and description', 'built-in roles keep their names');

-- Permission enforcement for someone without admin_roles.manage.
reset role;
select pg_temp.as_admin('a3000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.admin_create_role('Escalate', '', array['admin_roles.manage'], 'Support admin escalating access')$$,
  '42501', 'Administrator permission is required', 'a support admin cannot create roles');
select throws_ok($$select public.admin_set_role_permissions('support_admin', array['admin_roles.manage'], 'Support admin escalating own role')$$,
  '42501', 'Administrator permission is required', 'a support admin cannot change permissions');
select throws_ok($$select public.admin_access_catalog()$$,
  '42501', 'Administrator permission is required', 'a support admin cannot read the role catalogue');

-- Recent MFA is required for writes.
reset role;
select pg_temp.as_admin('a1000000-0000-4000-8000-000000000001', false);
set local role authenticated;
select throws_ok($$select public.admin_create_role('Stale MFA', '', array['users.read'], 'Creating role with an old code')$$,
  '42501', 'Recent administrator MFA verification is required', 'role changes need a recent authenticator code');

-- Assignment ----------------------------------------------------------------------------
reset role;
select pg_temp.as_admin('a1000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.admin_add_admin('roles-client@test.invalid', 'custom_test_help_desk', 'Making a client an administrator')$$,
  '22023', 'That email belongs to a client or freelancer account. Administrators need a separate administrator account.',
  'client accounts cannot be made administrators');
select throws_ok($$select public.admin_add_admin('nobody@test.invalid', 'custom_test_help_desk', 'Adding an unknown administrator')$$,
  '22023', 'No GoWorkora account uses that email. Create the administrator account first.', 'unknown emails are refused');
select lives_ok($$select public.admin_add_admin('ROLES-NEWADMIN@test.invalid', 'custom_test_help_desk', 'Adding the new help desk admin')$$,
  'an existing administrator account is added by email');
select is((select role_key from public.admin_memberships where user_id = 'a4000000-0000-4000-8000-000000000001'),
  'custom_test_help_desk', 'the new administrator holds the custom role');

-- Effective permissions of the custom-role admin.
reset role;
select pg_temp.as_admin('a4000000-0000-4000-8000-000000000001');
set local role authenticated;
select ok(public.admin_has_permission('support.manage') and not public.admin_has_permission('overview.read'),
  'the custom-role administrator gets exactly the role''s permissions');
select throws_ok($$select public.admin_control_overview()$$, '42501', null, 'sections outside the role are refused server-side');

-- Lock-out guards --------------------------------------------------------------------------
reset role;
select pg_temp.as_admin('a1000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.admin_update_membership('a1000000-0000-4000-8000-000000000001', 'custom_test_help_desk', 'active', 'Demoting myself by accident')$$,
  '23514', 'You cannot change your own role. Ask another administrator to do it.', 'nobody changes their own role');
select throws_ok($$select public.admin_update_membership('a1000000-0000-4000-8000-000000000001', 'super_admin', 'inactive', 'Deactivating myself by accident')$$,
  '22023', 'Administrators cannot deactivate their current membership', 'nobody deactivates themselves');
select lives_ok($$select public.admin_update_membership('a2000000-0000-4000-8000-000000000001', 'super_admin', 'inactive', 'Second super admin leaves the team')$$,
  'another super admin can be deactivated while one remains');
reset role;
select throws_ok($$update public.admin_memberships set status = 'inactive', deactivated_at = now() where role_key = 'super_admin' and status = 'active'$$,
  '23514', null, 'the last active super administrator cannot be removed');

-- A role manager in a custom role cannot remove role management from it.
select set_config('workora.allow_admin_role_change', 'on', true);
insert into public.admin_roles (role_key, display_name, is_system) values ('custom_role_managers', 'Role Managers', false);
insert into public.admin_role_permissions (role_key, permission_key)
values ('custom_role_managers', 'admin_roles.manage'), ('custom_role_managers', 'audit.write'), ('custom_role_managers', 'admin_team.read');
select set_config('workora.allow_admin_role_change', 'off', true);
update public.admin_memberships set role_key = 'custom_role_managers' where user_id = 'a3000000-0000-4000-8000-000000000001';
select pg_temp.as_admin('a3000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.admin_set_role_permissions('custom_role_managers', array['admin_team.read'], 'Removing role management from my role')$$,
  '23514', 'You cannot remove role management from your own role. Ask another administrator to do it.',
  'nobody removes role management from their own role');
select throws_ok($$select public.admin_update_membership('a4000000-0000-4000-8000-000000000001', 'super_admin', 'active', 'Promoting to super administrator')$$,
  '42501', null, 'only a Super Administrator can assign the Super Administrator role');

-- Delete ------------------------------------------------------------------------------------
reset role;
select pg_temp.as_admin('a1000000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.admin_delete_role('custom_test_help_desk', null, 'Deleting a role that has members')$$,
  '23514', 'This role still has administrators. Choose another role for them first.', 'a role with members needs a reassignment');
select throws_ok($$select public.admin_delete_role('support_admin', null, 'Deleting a built-in role attempt')$$,
  '23514', 'Built-in roles cannot be deleted', 'built-in roles cannot be deleted');
select is((public.admin_delete_role('custom_test_help_desk', 'support_admin', 'Retiring the help desk role now') ->> 'members_moved')::int,
  1, 'deleting a role moves its members to the chosen role');
select ok(not exists (select 1 from public.admin_roles where role_key = 'custom_test_help_desk')
  and (select role_key from public.admin_memberships where user_id = 'a4000000-0000-4000-8000-000000000001') = 'support_admin',
  'the role is gone and its member was reassigned');

reset role;
select * from finish();
rollback;
