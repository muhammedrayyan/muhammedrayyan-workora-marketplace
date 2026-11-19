-- Restore action-specific administrator step-up errors and security events.
--
-- 20260729180000_admin_mfa_security made every audited administrator mutation
-- (a) fail with "Recent administrator MFA verification is required for
-- <action>" when the TOTP step-up is stale and (b) record a typed
-- admin_security_events row (admin.user_suspended, admin.user_reinstated,
-- admin.platform_setting_changed, admin.payment_action, ...).
--
-- 20260823180000_admin_control_center replaced append_admin_action with an
-- RBAC-aware version that said it preserved that security-event behaviour,
-- but it logged every action as admin.high_risk_action and dropped the action
-- name from the step-up error. This restores both while keeping the
-- control-center behaviour: the audit.write permission check, the AAL2/TOTP
-- session requirement, reason/JSON sanitisation and the sanitised reason_code.

create or replace function public.append_admin_action(
  p_action_type text,
  p_target_table text,
  p_target_record_id uuid,
  p_target_user_id uuid,
  p_reason text,
  p_before jsonb default null,
  p_after jsonb default null,
  p_metadata jsonb default '{}'::jsonb,
  p_correlation_id uuid default gen_random_uuid()
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  action_id uuid;
  safe_reason text;
  safe_before jsonb;
  safe_after jsonb;
  safe_metadata jsonb;
  security_event text;
begin
  -- Permission first (unchanged error for roles without audit.write), then
  -- the ten-minute step-up with the action named in the error.
  perform public.require_admin_permission('audit.write', false);
  perform public.require_recent_admin_verification(p_action_type);

  safe_reason := public.sanitize_admin_audit_reason(trim(p_reason));
  if length(safe_reason) < 10 then
    raise exception 'An administrative reason of at least 10 characters is required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_metadata, '{}'::jsonb)) <> 'object' then
    raise exception 'Administrative metadata must be a JSON object' using errcode = '22023';
  end if;
  safe_before := public.sanitize_admin_audit_json(p_before, p_target_table);
  safe_after := public.sanitize_admin_audit_json(p_after, p_target_table);
  safe_metadata := public.sanitize_admin_audit_json(coalesce(p_metadata, '{}'::jsonb), p_target_table);

  insert into public.admin_actions (
    admin_user_id, action_type, target_table, target_record_id, target_user_id,
    reason, metadata, correlation_id, before_values, after_values
  ) values (
    auth.uid(), left(trim(p_action_type), 100), p_target_table, p_target_record_id,
    p_target_user_id, safe_reason, safe_metadata, p_correlation_id, safe_before, safe_after
  ) returning id into action_id;

  insert into public.audit_logs (
    actor_user_id, action, entity_table, entity_id, old_values, new_values,
    context, correlation_id
  ) values (
    auth.uid(), left(trim(p_action_type), 140), coalesce(p_target_table, 'platform'),
    p_target_record_id, safe_before, safe_after,
    jsonb_build_object('reason', safe_reason, 'admin_action_id', action_id) || safe_metadata,
    p_correlation_id
  );

  security_event := case
    when p_action_type = 'user.suspended' then 'admin.user_suspended'
    when p_action_type = 'user.active' then 'admin.user_reinstated'
    when p_action_type = 'platform_setting.updated' then 'admin.platform_setting_changed'
    when p_action_type like 'payment.%' then 'admin.payment_action'
    when p_action_type like 'refund.%' then 'admin.refund_decision'
    when p_action_type like 'security.%' then 'admin.security_setting_changed'
    else 'admin.high_risk_action'
  end;

  insert into public.admin_security_events (
    actor_user_id, target_user_id, event_type, outcome, reason_code, auth_aal,
    mfa_verified_at, resource_type, resource_id, context, metadata
  ) values (
    auth.uid(), p_target_user_id, security_event, 'success',
    regexp_replace(lower(left(trim(p_action_type), 100)), '[^a-z0-9._-]+', '_', 'g'),
    'aal2', public.admin_mfa_verified_at(), left(coalesce(p_target_table, 'platform'), 100),
    p_target_record_id, 'database_workflow', jsonb_build_object('admin_action_id', action_id)
  );
  return action_id;
end;
$$;

revoke all on function public.append_admin_action(text, text, uuid, uuid, text, jsonb, jsonb, jsonb, uuid)
  from public, anon, authenticated;
