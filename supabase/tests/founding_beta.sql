begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(55);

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

create or replace function pg_temp.as_member(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal1', 'session_id', gen_random_uuid()::text)::text, true);
end;
$$;

create or replace function pg_temp.as_anon()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
end;
$$;

-- Local-only identities: a super administrator, a support administrator, an
-- administrator whose role cannot see founding data, and new members.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
  crypt('local-test-only', gen_salt('bf')), now(), now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('role', role, 'full_name', 'Founding Test'), now(), now(), '', '', '', ''
from (values
  ('fb100000-0000-4000-8000-000000000001'::uuid, 'founding-super@test.invalid', 'client'),
  ('fb200000-0000-4000-8000-000000000001'::uuid, 'founding-support@test.invalid', 'client'),
  ('fb300000-0000-4000-8000-000000000001'::uuid, 'founding-finance@test.invalid', 'client'),
  ('fb400000-0000-4000-8000-000000000001'::uuid, 'founding-new-freelancer@test.invalid', 'freelancer'),
  ('fb500000-0000-4000-8000-000000000001'::uuid, 'founding-new-client@test.invalid', 'client'),
  ('fb600000-0000-4000-8000-000000000001'::uuid, 'founding-old-client@test.invalid', 'client'),
  ('fb700000-0000-4000-8000-000000000001'::uuid, 'founding-late-client@test.invalid', 'client')
) as people(id, email, role);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set role = 'admin', account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_visibility = 'private'
where id in ('fb100000-0000-4000-8000-000000000001', 'fb200000-0000-4000-8000-000000000001', 'fb300000-0000-4000-8000-000000000001');
update public.profiles set account_status = 'active', email_verified_at = now()
where id in ('fb400000-0000-4000-8000-000000000001', 'fb500000-0000-4000-8000-000000000001',
             'fb600000-0000-4000-8000-000000000001', 'fb700000-0000-4000-8000-000000000001');
update public.profiles set created_at = now() - interval '90 days' where id = 'fb600000-0000-4000-8000-000000000001';
select set_config('workora.allow_admin_moderation', 'off', true);
insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('fb100000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool'),
       ('fb200000-0000-4000-8000-000000000001', 'support_admin', 'active', 'trusted_tool'),
       ('fb300000-0000-4000-8000-000000000001', 'finance_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;

-- Schema and privileges ------------------------------------------------------------

select ok((select bool_and(relrowsecurity and relforcerowsecurity) from pg_class
  where oid in ('public.talent_requests'::regclass, 'public.founding_invites'::regclass, 'public.founding_invite_redemptions'::regclass)),
  'row level security is on and forced for every founding table');
select ok(not has_table_privilege('anon', 'public.talent_requests', 'select')
  and not has_table_privilege('anon', 'public.talent_requests', 'insert')
  and not has_table_privilege('authenticated', 'public.talent_requests', 'select'),
  'anon and authenticated have no direct access to talent requests');
select ok(not has_table_privilege('anon', 'public.founding_invites', 'select')
  and not has_table_privilege('authenticated', 'public.founding_invites', 'select')
  and not has_table_privilege('authenticated', 'public.founding_invite_redemptions', 'select'),
  'invite codes and redemptions are not directly readable');
select ok(has_function_privilege('anon', 'public.submit_talent_request(text, text, text, text, text, text, text, text)', 'execute')
  and has_function_privilege('anon', 'public.founding_invite_preview(text)', 'execute'),
  'visitors can submit a request and preview an invite');
select ok(not has_function_privilege('anon', 'public.redeem_founding_invite(text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_talent_requests(text, text, integer, integer)', 'execute')
  and not has_function_privilege('anon', 'public.admin_create_founding_invite(text, integer, integer, text)', 'execute'),
  'visitors cannot redeem invites or call administrator functions');
select is((select count(*)::int from pg_trigger where tgname = 'zz_guard_admin_view_session'
  and tgrelid in ('public.talent_requests'::regclass, 'public.founding_invites'::regclass, 'public.founding_invite_redemptions'::regclass)),
  3, 'every founding table carries the view-as write guard');
select is((select array_agg(role_key order by role_key) from public.admin_role_permissions where permission_key = 'founding.manage'),
  array['operations_admin', 'super_admin', 'support_admin'], 'founding.manage defaults to super, support and operations');
select is((select count(*)::int from public.admin_permissions where permission_key like 'founding.%' and area = 'Founding beta' and label is not null),
  2, 'founding permissions have an area and a plain-English label');

-- Talent requests: anonymous submission --------------------------------------------

select pg_temp.as_anon();
set local role anon;
select ok((public.submit_talent_request('Ada Visitor', 'Ada@Example.com', 'We need a part-time bookkeeper for monthly reconciliations.', 'within_month', 'finance', '500_2000', 'find-talent') ->> 'reference') ~ '^TR-[A-F0-9]{8}$',
  'an anonymous visitor submits a request and gets a reference');
select throws_ok($$select * from public.talent_requests$$, '42501', null, 'anon cannot read talent requests');
select throws_ok($$insert into public.talent_requests (reference_code, full_name, email, need, timeframe) values ('TR-X', 'Bad Actor', 'x@y.zz', 'direct insert attempt here ok', 'asap')$$,
  '42501', null, 'anon cannot insert talent requests directly');
select throws_ok($$select public.submit_talent_request('Ada', 'ada@example.com', 'Too short', 'asap')$$,
  '22023', 'Describe what you need in at least 20 characters.', 'a short description is refused');
select throws_ok($$select public.submit_talent_request('Ada', 'not-an-email', 'We need help with a website redesign soon.', 'asap')$$,
  '22023', 'Enter a valid email address.', 'an invalid email is refused');
select throws_ok($$select public.submit_talent_request('A', 'ada@example.com', 'We need help with a website redesign soon.', 'asap')$$,
  '22023', 'Enter your name (2 to 120 characters).', 'a one-letter name is refused');
select throws_ok($$select public.submit_talent_request('Ada', 'ada@example.com', 'We need help with a website redesign soon.', 'yesterday')$$,
  '22023', 'Choose when you need the work to start.', 'an unknown timeframe is refused');
select throws_ok($$select public.submit_talent_request('Ada', 'ada@example.com', 'We need help with a website redesign soon.', 'asap', 'Underwater Basket Weaving')$$,
  '22023', 'Choose a category from the list.', 'an unknown category is refused');
select throws_ok($$select public.submit_talent_request('Ada', 'ada@example.com', 'We need help with a website redesign soon.', 'asap', null, '1 million')$$,
  '22023', 'Choose a budget range from the list.', 'an unknown budget range is refused');
select throws_ok($$select public.submit_talent_request('Ada', 'ada@example.com', repeat('x', 2001), 'asap')$$,
  '22023', 'Keep the description under 2,000 characters.', 'an overlong description is refused');
select is(public.submit_talent_request('Spam Bot', 'bot@example.com', 'Buy cheap things at my website right now please.', 'asap', null, null, null, 'https://spam.example') -> 'reference',
  'null'::jsonb, 'a filled honeypot looks successful but stores nothing');
select public.submit_talent_request('Ada Visitor', 'ada@example.com', 'Second request: a designer for a brand refresh.', 'flexible');
select public.submit_talent_request('Ada Visitor', ' ADA@example.com ', 'Third request: a writer for our product launch.', 'asap');
select throws_ok($$select public.submit_talent_request('Ada Visitor', 'ada@example.com', 'Fourth request in one day should be refused.', 'asap')$$,
  'P0001', null, 'a fourth request from the same email within a day is refused');
reset role;

select is((select count(*)::int from public.talent_requests where email = 'ada@example.com'), 3,
  'emails are stored lower-cased and counted together');
select is((select count(*)::int from public.talent_requests where email = 'bot@example.com'), 0, 'the honeypot request was not stored');
select is((select category from public.talent_requests where email = 'ada@example.com' and budget_range = '500_2000'), 'Finance & Accounting',
  'legacy category names are stored as the canonical category');
select ok(exists (select 1 from public.notifications where user_id = 'fb200000-0000-4000-8000-000000000001'
  and notification_type = 'talent_request_received' and action_url = '#admin/talent-requests'),
  'administrators who can see requests are notified');
select ok(not exists (select 1 from public.notifications where user_id = 'fb300000-0000-4000-8000-000000000001'
  and notification_type = 'talent_request_received'), 'administrators without the permission are not notified');
select ok(not exists (select 1 from public.notifications where notification_type = 'talent_request_received' and body like '%bookkeeper%'),
  'visitor text never goes into the notification');
select ok(exists (select 1 from public.notification_email_queue where user_id = 'fb200000-0000-4000-8000-000000000001'
  and notification_type = 'talent_request_received'), 'the notification queues an email');

-- Talent requests: administrator access --------------------------------------------

create temporary table first_request on commit drop as
select id from public.talent_requests where email = 'ada@example.com' order by created_at limit 1;
grant select on first_request to authenticated;

select pg_temp.as_member('fb500000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.admin_talent_requests()$$, '42501', null, 'a client cannot list talent requests');
reset role;

select pg_temp.as_admin('fb300000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.admin_talent_requests()$$, '42501', null, 'a finance administrator cannot list talent requests');
reset role;

select pg_temp.as_admin('fb200000-0000-4000-8000-000000000001', false);
set local role authenticated;
select ok((public.admin_talent_requests(null, 'ada', 30, 0) ->> 'total')::int >= 3, 'a support administrator lists and searches requests');
select is((public.admin_talent_requests('new', null, 30, 0) -> 'rows' -> 0 ->> 'status'), 'new', 'requests filter by status');
select throws_ok(format($$select public.admin_set_talent_request_status(%L, 'contacted')$$,
    (select id from first_request)),
  '42501', 'Recent administrator MFA verification is required', 'changing a status needs a recent authenticator code');
reset role;

select pg_temp.as_admin('fb200000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.admin_set_talent_request_status(
    (select id from first_request), 'contacted', 'Emailed on Tuesday') ->> 'status',
  'contacted', 'a support administrator marks a request contacted');
select throws_ok(format($$select public.admin_set_talent_request_status(%L, 'won')$$,
    (select id from first_request)),
  '22023', 'Choose new, contacted or closed.', 'only new, contacted and closed are valid');
reset role;
select ok(exists (select 1 from public.admin_actions where action_type = 'founding.talent_request_status'
  and admin_user_id = 'fb200000-0000-4000-8000-000000000001'), 'status changes are audited');

-- Beta invites -------------------------------------------------------------------

select pg_temp.as_admin('fb300000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.admin_create_founding_invite('freelancer', 5, 30)$$, '42501', null, 'a finance administrator cannot create invites');
reset role;

select pg_temp.as_admin('fb100000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.admin_create_founding_invite('admin', 5, 30)$$, '22023', 'Choose client or freelancer for this invite.', 'invites are only for clients or freelancers');
select throws_ok($$select public.admin_create_founding_invite('client', 0, 30)$$, '22023', 'Maximum uses must be between 1 and 500.', 'max uses must be positive');
select throws_ok($$select public.admin_create_founding_invite('client', 5, 0)$$, '22023', 'Choose an expiry between 1 and 180 days.', 'expiry must be in the future');
create temporary table invite_codes on commit drop as
select kind, created ->> 'code' as code, (created ->> 'id')::uuid as id from (
  select 'freelancer'::text as kind, public.admin_create_founding_invite('freelancer', 5, 30, 'Design meetup') as created
  union all select 'single', public.admin_create_founding_invite('client', 1, 30)
) made;
reset role;
grant select on invite_codes to anon, authenticated;
select ok((select bool_and(code ~ '^[A-HJ-NP-Z2-9]{10}$') from invite_codes), 'invite codes are 10 unambiguous characters');

select pg_temp.as_anon();
set local role anon;
select is(public.founding_invite_preview((select lower(code) from invite_codes where kind = 'freelancer')),
  '{"role": "freelancer", "status": "valid"}'::jsonb, 'a visitor previews a valid invite, ignoring case');
select is(public.founding_invite_preview('NOPE0000XX') ->> 'status', 'unknown', 'an unknown code reveals nothing');
select throws_ok($$select * from public.founding_invites$$, '42501', null, 'anon cannot read invite codes');
reset role;

select pg_temp.as_member('fb400000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.redeem_founding_invite((select code from invite_codes where kind = 'freelancer')) ->> 'status', 'redeemed',
  'a new freelancer redeems the invite after sign-up');
select is(public.redeem_founding_invite((select code from invite_codes where kind = 'freelancer')) ->> 'status', 'already_redeemed',
  'a profile redeems only once');
reset role;
select is((select use_count from public.founding_invites where code = (select code from invite_codes where kind = 'freelancer')), 1,
  'the redemption is counted once');
select is((select profile_review_status from public.profiles where id = 'fb400000-0000-4000-8000-000000000001'), 'draft',
  'an invite never bypasses profile approval');

select pg_temp.as_member('fb500000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.redeem_founding_invite((select code from invite_codes where kind = 'single')) ->> 'status', 'redeemed', 'a single-use invite works once');
reset role;
select pg_temp.as_member('fb700000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.redeem_founding_invite((select code from invite_codes where kind = 'single')) ->> 'status', 'used_up', 'a used-up invite is refused');
reset role;
select pg_temp.as_member('fb600000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.redeem_founding_invite((select code from invite_codes where kind = 'freelancer')) ->> 'status', 'not_new_account',
  'an established account cannot claim an invite');
reset role;

update public.founding_invites set expires_at = now() - interval '1 minute'
where code = (select code from invite_codes where kind = 'freelancer');
select pg_temp.as_anon();
set local role anon;
select is(public.founding_invite_preview((select code from invite_codes where kind = 'freelancer')) ->> 'status', 'expired', 'an expired invite previews as expired');
reset role;
select pg_temp.as_member('fb700000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.redeem_founding_invite((select code from invite_codes where kind = 'freelancer')) ->> 'status', 'expired', 'an expired invite cannot be redeemed');
reset role;

select pg_temp.as_admin('fb200000-0000-4000-8000-000000000001');
set local role authenticated;
select is(jsonb_array_length((select row -> 'redemptions' from jsonb_array_elements(public.admin_founding_invites() -> 'rows') row
    where row ->> 'code' = (select code from invite_codes where kind = 'freelancer'))), 1,
  'administrators see which profiles each invite brought in');
select is(public.admin_revoke_founding_invite((select id from invite_codes where kind = 'single')) ->> 'revoked',
  'true', 'an administrator switches an invite off');
reset role;
select is(public.founding_invite_preview((select code from invite_codes where kind = 'single')) ->> 'status', 'unknown', 'a switched-off invite reveals nothing');

select * from finish();
rollback;
