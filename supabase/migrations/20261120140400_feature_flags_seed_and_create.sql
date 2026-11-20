-- Feature flags: sensible seeded defaults, an audited "create flag" action for
-- administrators, and a narrow read path so the app can respect flags that
-- are safe to expose (for example whether live Stripe payments are on).

alter table public.feature_flags
  add column if not exists client_visible boolean not null default false;

comment on column public.feature_flags.client_visible is
  'When true the flag value (enabled only) is readable by the app through get_client_feature_flags().';

insert into public.feature_flags (flag_key, description, enabled, client_visible)
values
  ('stripe_live_payments', 'Live Stripe charges and payouts. Off means payments run in Stripe test mode.', false, true),
  ('video_interviews', 'In-platform video screening calls between clients and freelancers.', true, true),
  ('web_push', 'Browser push notifications for messages and contract updates.', true, true),
  ('email_notifications', 'Transactional email notifications.', true, true)
on conflict (flag_key) do update
set client_visible = true,
    description = case when public.feature_flags.description = '' then excluded.description
      else public.feature_flags.description end;

-- Enabled state of client-visible flags only; no configuration or audit data.
create or replace function public.get_client_feature_flags()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(flag.flag_key, flag.enabled), '{}'::jsonb)
  from public.feature_flags flag
  where flag.client_visible
$$;

revoke all on function public.get_client_feature_flags() from public, anon, authenticated;
grant execute on function public.get_client_feature_flags() to anon, authenticated;

create or replace function public.admin_create_feature_flag(
  p_flag_key text,
  p_description text,
  p_enabled boolean,
  p_reason text
)
returns public.feature_flags
language plpgsql
security definer
set search_path = ''
as $$
declare
  flag_key_value text := lower(trim(coalesce(p_flag_key, '')));
  description_value text := trim(coalesce(p_description, ''));
  created_row public.feature_flags%rowtype;
begin
  perform public.require_admin_permission('feature_flags.manage', true);
  if length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'An administrative reason is required' using errcode = '22023';
  end if;
  if flag_key_value !~ '^[a-z0-9]+(?:[._-][a-z0-9]+)*$' or length(flag_key_value) > 80 then
    raise exception 'Use a lowercase flag key such as new_checkout_flow' using errcode = '22023';
  end if;
  if length(description_value) not between 5 and 500 then
    raise exception 'Describe the flag in 5 to 500 characters' using errcode = '22023';
  end if;
  if exists (select 1 from public.feature_flags flag where flag.flag_key = flag_key_value) then
    raise exception 'A feature flag with this key already exists' using errcode = '23505';
  end if;

  insert into public.feature_flags (flag_key, description, enabled, configuration, updated_by_user_id)
  values (flag_key_value, description_value, coalesce(p_enabled, false), '{}'::jsonb, auth.uid())
  returning * into created_row;

  perform public.append_admin_action('feature_flag.created', 'feature_flags', null, null,
    p_reason, null, to_jsonb(created_row), jsonb_build_object('flag_key', flag_key_value));
  return created_row;
end;
$$;

revoke all on function public.admin_create_feature_flag(text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_create_feature_flag(text, text, boolean, text) to authenticated;
