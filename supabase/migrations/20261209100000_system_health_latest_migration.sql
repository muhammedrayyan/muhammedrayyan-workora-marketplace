-- System health showed a hard-coded "latest migration" (the Control Center's
-- own, from August). Read the real one from the migration history instead.
-- Everything else is unchanged from 20260823180000_admin_control_center.sql.
create or replace function public.admin_system_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('system.read', false);
  return jsonb_build_object(
    'database', 'reachable',
    'latest_migration', coalesce(
      (select version || '_' || coalesce(name, '') from supabase_migrations.schema_migrations order by version desc limit 1),
      'unknown'),
    'failed_webhooks', (select count(*) from public.webhook_events where processing_status = 'failed'),
    'failed_payments', (select count(*) from public.payment_transactions where status = 'failed'),
    'notification_queue_pending', (select count(*) from public.notification_email_queue where status = 'pending'),
    'recent_events', coalesce((select jsonb_agg(to_jsonb(event) order by event.observed_at desc)
      from (select * from public.system_health_events order by observed_at desc limit 20) event), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_system_health() from public;
grant execute on function public.admin_system_health() to authenticated;
