begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(7);

create or replace function pg_temp.new_user(p_email text, p_metadata jsonb, p_confirmed boolean)
returns void
language sql
as $$
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', p_email, '',
    case when p_confirmed then now() end,
    '{"provider":"email","providers":["email"]}', p_metadata, now(), now(), '', '', '', '');
$$;

insert into public.founding_invites (code, role, max_uses, expires_at, label)
values ('INVITEOK01', 'client', 1, now() + interval '7 days', 'pgTAP valid invite'),
       ('INVITEOLD1', 'client', 1, now() - interval '1 day', 'pgTAP expired invite');

-- Open sign-up: nothing changes while the flag is off.
update public.feature_flags set enabled = false where flag_key = 'invite_only_signups';
select lives_ok($$select pg_temp.new_user('open-signup@test.invalid', '{}', false)$$, 'sign-ups are open while the flag is off');

update public.feature_flags set enabled = true where flag_key = 'invite_only_signups';
select throws_ok($$select pg_temp.new_user('no-invite@test.invalid', '{}', false)$$,
  'P0001', 'GoWorkora is accepting new members by invitation only', 'a sign-up without an invite is refused');
select throws_ok($$select pg_temp.new_user('bad-invite@test.invalid', '{"invite_code":"NOPE12345"}', false)$$,
  'P0001', null, 'an unknown invite code is refused');
select throws_ok($$select pg_temp.new_user('old-invite@test.invalid', '{"invite_code":"INVITEOLD1"}', false)$$,
  'P0001', null, 'an expired invite code is refused');
select lives_ok($$select pg_temp.new_user('invited@test.invalid', '{"invite_code":"inviteok01"}', false)$$,
  'a valid invite code lets the sign-up through');
select lives_ok($$select pg_temp.new_user('provisioned@test.invalid', '{}', true)$$,
  'accounts created already confirmed by operators are not sign-ups');

select is((select client_visible from public.feature_flags where flag_key = 'invite_only_signups'), true,
  'the browser can read the flag to show the invitation message');

select * from finish();
rollback;
