-- Signed-out visitors may only call the privileged functions the public site
-- actually needs.
--
-- Supabase's default privileges grant EXECUTE on every new public function to
-- anon directly. Earlier migrations ran `revoke all ... from public`, which
-- does not remove that direct grant, so most SECURITY DEFINER functions stayed
-- callable at /rest/v1/rpc/<name> without signing in. Each one checks
-- auth.uid() itself, so this is defence in depth rather than an open hole, but
-- the API surface for signed-out callers should be the allowlist below.
--
-- Allowlist: functions referenced by row-level security policies that apply to
-- anon (policies run as the caller), the pgrst pre-request hook, and the
-- RPCs that public pages call before sign-in.
--
-- Re-runnable: every statement is idempotent.

do $$
declare
  fn regprocedure;
  allowed constant text[] := array[
    -- used by policies that anon queries pass through
    'can_view_job', 'has_recent_admin_verification', 'is_admin', 'is_company_member',
    'is_public_profile', 'is_public_profile_asset', 'viewer_sees_demo',
    'can_manage_job', 'has_active_job_invitation',
    -- PostgREST pre-request hook runs for every request, signed in or not
    'workora_pre_request',
    -- public pages before sign-in
    'founding_invite_preview', 'get_client_feature_flags', 'get_job_availability',
    'get_job_client_summary', 'record_analytics_event', 'submit_talent_request'
  ];
begin
  for fn in
    select p.oid::regprocedure
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and p.proname <> all (allowed)
      and has_function_privilege('anon', p.oid, 'execute')
  loop
    execute format('revoke execute on function %s from anon, public', fn);
  end loop;
end;
$$;

-- New functions no longer reach anon unless a migration grants it explicitly.
alter default privileges for role postgres in schema public
  revoke execute on functions from anon;
