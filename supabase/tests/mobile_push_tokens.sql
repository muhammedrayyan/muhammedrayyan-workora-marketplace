begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(35);

create or replace function pg_temp.as_user(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal1')::text, true);
end;
$$;

-- Local-only identities ------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
  crypt('local-test-only', gen_salt('bf')), now(), now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('role', role, 'full_name', name), now(), now(), '', '', '', ''
from (values
  ('d1100000-0000-4000-8000-000000000001'::uuid, 'push-freelancer@test.invalid', 'freelancer', 'Pia Phone'),
  ('d1200000-0000-4000-8000-000000000001'::uuid, 'push-client@test.invalid', 'client', 'Cal Client'),
  ('d1300000-0000-4000-8000-000000000001'::uuid, 'push-suspended@test.invalid', 'client', 'Sam Suspended')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set account_status = 'active', email_verified_at = now(), onboarding_completed = true
where id in ('d1100000-0000-4000-8000-000000000001', 'd1200000-0000-4000-8000-000000000001');
update public.profiles set account_status = 'suspended', email_verified_at = now()
where id = 'd1300000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);

-- Schema and privileges ------------------------------------------------------------
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.mobile_push_tokens'::regclass),
  'phone tokens have forced row level security');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.notification_mobile_push_queue'::regclass),
  'the phone push queue has forced row level security');
select ok(not has_table_privilege('anon', 'public.mobile_push_tokens', 'select'),
  'visitors cannot read phone tokens');
select ok(not has_table_privilege('authenticated', 'public.mobile_push_tokens', 'insert')
  and not has_table_privilege('authenticated', 'public.mobile_push_tokens', 'update'),
  'members cannot write phone tokens directly');
select ok(not has_table_privilege('authenticated', 'public.notification_mobile_push_queue', 'select'),
  'members cannot read the push queue');
select ok(not has_function_privilege('anon', 'public.register_mobile_push_token(text, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.unregister_mobile_push_token(text)', 'execute'),
  'visitors cannot call the phone token functions');
select ok(has_function_privilege('authenticated', 'public.register_mobile_push_token(text, text, text, text)', 'execute')
  and has_function_privilege('authenticated', 'public.unregister_mobile_push_token(text)', 'execute'),
  'members can call the phone token functions');
select ok(not has_function_privilege('authenticated', 'public.claim_notification_mobile_push_queue(integer)', 'execute')
  and has_function_privilege('service_role', 'public.claim_notification_mobile_push_queue(integer)', 'execute'),
  'only the service role claims the push queue');
select is((select count(*)::int from pg_trigger where tgname = 'zz_guard_admin_view_session'
  and tgrelid in ('public.mobile_push_tokens'::regclass, 'public.notification_mobile_push_queue'::regclass)), 2,
  'both tables carry the view-as write guard');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.register_mobile_push_token(text, text, text, text)'::regprocedure),
  'register runs as a definer with an empty search path');

-- Registering ------------------------------------------------------------------------
set local role authenticated;
select pg_temp.as_user('d1100000-0000-4000-8000-000000000001');
select throws_ok($$select public.register_mobile_push_token('not-a-token', 'android')$$,
  '22023', 'This device returned an invalid notification token.', 'a malformed token is refused');
select throws_ok($$select public.register_mobile_push_token('ExponentPushToken[abcdefghij]', 'windows')$$,
  '22023', 'Choose iOS or Android.', 'an unknown platform is refused');
select ok(public.register_mobile_push_token('ExponentPushToken[pia-phone-0001]', 'android', 'Pixel 7', '0.1.0') is not null,
  'an active member registers a phone');
select lives_ok($$select public.register_mobile_push_token(' ExponentPushToken[pia-phone-0001] ', 'android', 'Pixel 7', '0.1.1')$$,
  'registering the same phone again refreshes it');
select is((select count(*)::int from public.mobile_push_tokens), 1, 'the member sees their one phone');
select is((select app_version from public.mobile_push_tokens), '0.1.1', 'the refresh keeps the latest app version');
select throws_ok($$insert into public.mobile_push_tokens (user_id, expo_push_token, platform)
  values ('d1100000-0000-4000-8000-000000000001', 'ExponentPushToken[direct-insert]', 'ios')$$,
  '42501', null, 'a direct insert is refused');

select pg_temp.as_user('d1200000-0000-4000-8000-000000000001');
select is((select count(*)::int from public.mobile_push_tokens), 0, 'another member cannot see the phone');
select is(public.unregister_mobile_push_token('ExponentPushToken[pia-phone-0001]'), false,
  'another member cannot remove someone else''s phone');
select lives_ok($$select public.register_mobile_push_token('ExpoPushToken[cal-phone-0001]', 'ios', 'iPhone', '0.1.0')$$,
  'the ExpoPushToken form is accepted');

select pg_temp.as_user('d1300000-0000-4000-8000-000000000001');
select throws_ok($$select public.register_mobile_push_token('ExponentPushToken[sam-phone-0001]', 'android')$$,
  '42501', null, 'a suspended account cannot register a phone');
reset role;
-- Notifications are written by trusted database code, not by a member token.
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', '', true);

-- Queueing ---------------------------------------------------------------------------
insert into public.notifications (user_id, notification_type, title, body, action_url, data)
values ('d1100000-0000-4000-8000-000000000001', 'new_message', 'New message', 'Line one
line two', '#messages/9e0cc899-1835-4534-9bd5-63255fa9b9e9',
  jsonb_build_object('conversation_id', '9e0cc899-1835-4534-9bd5-63255fa9b9e9', 'actor_name', 'Cal', 'email_group', 'x'));
select is((select count(*)::int from public.notification_mobile_push_queue where user_id = 'd1100000-0000-4000-8000-000000000001'), 1,
  'a new notification is queued for the member''s phone');
select is((select payload -> 'data' ->> 'conversation_id' from public.notification_mobile_push_queue
  where user_id = 'd1100000-0000-4000-8000-000000000001'), '9e0cc899-1835-4534-9bd5-63255fa9b9e9',
  'the push carries the conversation id for the app to open');
select ok((select not (payload -> 'data' ? 'actor_name') and payload ->> 'body' = 'Line one line two'
  from public.notification_mobile_push_queue where user_id = 'd1100000-0000-4000-8000-000000000001'),
  'only routing ids are copied and the body is one line');

insert into public.notifications (user_id, notification_type, title, action_url)
values ('d1100000-0000-4000-8000-000000000001', 'admin_notice', 'Odd link', 'javascript:alert(1)');
select is((select payload -> 'data' ->> 'action_url' from public.notification_mobile_push_queue queue
  join public.notifications item on item.id = queue.notification_id where item.title = 'Odd link'), '#notifications',
  'an unsafe link falls back to the notifications list');

insert into public.notification_preferences (user_id, push_enabled)
values ('d1100000-0000-4000-8000-000000000001', false)
on conflict (user_id) do update set push_enabled = false;
insert into public.notifications (user_id, notification_type, title)
values ('d1100000-0000-4000-8000-000000000001', 'proposal_viewed', 'Muted push');
select ok(not exists (select 1 from public.notification_mobile_push_queue queue
  join public.notifications item on item.id = queue.notification_id where item.title = 'Muted push'),
  'turning phone push off stops queueing');
update public.notification_preferences set push_enabled = true where user_id = 'd1100000-0000-4000-8000-000000000001';

update public.mobile_push_tokens set disabled_at = now() where expo_push_token = 'ExpoPushToken[cal-phone-0001]';
insert into public.notifications (user_id, notification_type, title)
values ('d1200000-0000-4000-8000-000000000001', 'proposal_submitted', 'Disabled phone');
select ok(not exists (select 1 from public.notification_mobile_push_queue where user_id = 'd1200000-0000-4000-8000-000000000001'),
  'a phone Expo no longer recognises receives nothing');

-- Claiming (service) -----------------------------------------------------------------
set local role service_role;
create temp table claimed_push as select * from public.claim_notification_mobile_push_queue(100);
select ok((select count(*) >= 2 from claimed_push where expo_push_token = 'ExponentPushToken[pia-phone-0001]'),
  'the worker claims queued pushes with their token');
select ok((select bool_and(queue.status = 'processing' and queue.attempts = 1) from public.notification_mobile_push_queue queue
  where queue.id in (select id from claimed_push)), 'claimed pushes are marked processing');
select is((select count(*)::int from public.claim_notification_mobile_push_queue(100)
  where expo_push_token = 'ExponentPushToken[pia-phone-0001]'), 0, 'a claimed push is not claimed twice');
reset role;

-- Moving a phone to a different account, cap, unregister ------------------------------
set local role authenticated;
select pg_temp.as_user('d1200000-0000-4000-8000-000000000001');
select lives_ok($$select public.register_mobile_push_token('ExponentPushToken[pia-phone-0001]', 'android', 'Pixel 7', '0.1.1')$$,
  'signing in to a different account on the same phone moves the token');
select is((select count(*)::int from public.mobile_push_tokens where expo_push_token = 'ExponentPushToken[pia-phone-0001]'), 1,
  'the new account now owns the phone');
select lives_ok($$select public.register_mobile_push_token(format('ExponentPushToken[cal-extra-%s]', lpad(n::text, 4, '0')), 'android')
  from generate_series(1, 12) n$$, 'registering many phones works');
select is((select count(*)::int from public.mobile_push_tokens), 10, 'an account keeps at most 10 phones');
select is(public.unregister_mobile_push_token((select expo_push_token from public.mobile_push_tokens order by expo_push_token limit 1)), true, 'a member removes their phone');
reset role;

select * from finish();
rollback;
