begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(5);

create or replace function pg_temp.set_claims(p_user_id uuid, p_aal text, p_method text)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', p_user_id::text,
      'role', 'authenticated',
      'aal', p_aal,
      'amr', jsonb_build_array(jsonb_build_object('method', p_method, 'timestamp', extract(epoch from now())::bigint))
    )::text,
    true
  );
end;
$$;

-- Deterministic local-only identities. The transaction is rolled back.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values
  ('00000000-0000-0000-0000-000000000000', 'e1000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'admintext-client@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Admin text Client"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'e2000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'admintext-freelancer@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"freelancer","full_name":"Admin text Freelancer"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'e3000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'admintext-admin@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Admin text Administrator"}',
   now(), now(), '', '', '', '');

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set account_status = 'active', email_verified_at = now(), onboarding_completed = true
where id in ('e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001');
update public.profiles
set role = 'admin', account_status = 'active', email_verified_at = now(),
    onboarding_completed = true, profile_visibility = 'private'
where id = 'e3000000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('e3000000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;


-- GoSparks ledger shows a neutral description ------------------------------

insert into public.gospark_accounts (user_id, balance) values ('e2000000-0000-4000-8000-000000000001', 0)
on conflict (user_id) do nothing;
insert into public.gospark_ledger (user_id, delta, balance_after, entry_type, description, idempotency_key)
values ('e2000000-0000-4000-8000-000000000001', 5, 5, 'admin_adjustment',
  'Internal: compensating after the dispute escalation with a difficult client', 'admin-text-test-0001');

select is(
  (select description from public.gospark_ledger where idempotency_key = 'admin-text-test-0001'),
  'Credit adjustment by GoWorkora support',
  'admin credit adjustments show a neutral description to the freelancer'
);

-- Reporters are told when their report is closed ---------------------------

insert into public.conversations (id, created_by_user_id, subject, conversation_type)
values ('e7000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'Report test', 'direct');
insert into public.conversation_members (conversation_id, user_id, member_role) values
  ('e7000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'owner'),
  ('e7000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001', 'member');
insert into public.messages (id, conversation_id, sender_user_id, body, message_type, client_generated_id)
values ('e8000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000001',
  'e2000000-0000-4000-8000-000000000001', 'Unwanted message', 'text', gen_random_uuid());
insert into public.message_reports (id, conversation_id, message_id, reporter_user_id, reason)
values ('e9000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000001',
  'e8000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'spam');

select pg_temp.set_claims('e3000000-0000-4000-8000-000000000001', 'aal2', 'totp');
set local role authenticated;
select lives_ok(
  $$select public.admin_resource_action('message-report', 'e9000000-0000-4000-8000-000000000001', 'reviewing', 'Looking into the reported message')$$,
  'an admin starts reviewing the report'
);
reset role;
select is(
  (select count(*)::integer from public.notifications where user_id = 'e1000000-0000-4000-8000-000000000001' and notification_type like 'report_%'),
  0, 'moving a report to review does not notify the reporter'
);
select pg_temp.set_claims('e3000000-0000-4000-8000-000000000001', 'aal2', 'totp');
set local role authenticated;
select lives_ok(
  $$select public.admin_resource_action('message-report', 'e9000000-0000-4000-8000-000000000001', 'dismissed', 'No policy violation in the message')$$,
  'an admin dismisses the report'
);
reset role;
select is(
  (select title || '|' || (body not like '%policy violation in the message%')::text from public.notifications
   where user_id = 'e1000000-0000-4000-8000-000000000001' and notification_type = 'report_dismissed'),
  'Your report was closed|true',
  'the reporter is notified without the internal admin reason'
);

select * from finish();
rollback;
