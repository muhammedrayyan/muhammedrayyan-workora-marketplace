begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(4);

select is(
  array(
    select p.proname::text
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and has_function_privilege('anon', p.oid, 'execute')
      and p.proname <> all (array[
        'can_view_job', 'has_recent_admin_verification', 'is_admin', 'is_company_member',
        'is_public_profile', 'is_public_profile_asset', 'viewer_sees_demo',
        'can_manage_job', 'has_active_job_invitation', 'workora_pre_request',
        'founding_invite_preview', 'get_client_feature_flags', 'get_job_availability',
        'get_job_client_summary', 'record_analytics_event', 'submit_talent_request',
        'join_waitlist'
      ])
    order by 1
  ),
  array[]::text[],
  'signed-out callers can only execute allowlisted SECURITY DEFINER functions'
);

select ok(
  has_function_privilege('authenticated', 'public.send_conversation_message(uuid,text,uuid,uuid,jsonb)', 'execute'),
  'signed-in members keep their RPCs'
);

select ok(
  not has_function_privilege('anon', 'public.admin_control_overview()', 'execute'),
  'admin RPCs are closed to signed-out callers'
);

-- A function created after the migration does not reach anon by default.
create function public.anon_default_probe() returns int language sql security definer set search_path = '' as 'select 1';
select ok(
  coalesce((select proacl::text from pg_proc where oid = 'public.anon_default_probe()'::regprocedure), '') not like '%anon=%',
  'new functions get no direct anon grant'
);

select * from finish();
rollback;
