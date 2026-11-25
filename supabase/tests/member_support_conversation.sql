begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(20);

create or replace function pg_temp.act_as(p_user_id uuid, p_aal text default 'aal1')
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user_id::text, 'role', 'authenticated', 'aal', p_aal,
    'session_id', gen_random_uuid()::text,
    'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint))
  )::text, true);
end;
$$;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
  crypt('local-test-only', gen_salt('bf')), now(), now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('role', role, 'full_name', name), now(), now(), '', '', '', ''
from (values
  ('5a100000-0000-4000-8000-000000000001'::uuid, 'msc-support@test.invalid', 'client', 'Sam Support'),
  ('5a200000-0000-4000-8000-000000000001'::uuid, 'msc-member@test.invalid', 'client', 'Mia Member'),
  ('5a300000-0000-4000-8000-000000000001'::uuid, 'msc-other@test.invalid', 'freelancer', 'Otto Other')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set role = 'admin', account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_visibility = 'private'
where id = '5a100000-0000-4000-8000-000000000001';
update public.profiles set account_status = 'active', email_verified_at = now(), profile_review_status = 'approved'
where id in ('5a200000-0000-4000-8000-000000000001', '5a300000-0000-4000-8000-000000000001');
select set_config('workora.allow_admin_moderation', 'off', true);
insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('5a100000-0000-4000-8000-000000000001', 'support_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;

insert into public.support_requests (id, user_id, category, subject, description)
values ('5a600000-0000-4000-8000-000000000001', '5a200000-0000-4000-8000-000000000001', 'payment',
  'Card was declined', 'My card was declined twice when I tried to fund the first milestone.');

insert into public.support_requests (id, user_id, category, subject, description, attachment_path, attachment_name)
values
  ('5a600000-0000-4000-8000-000000000002', '5a200000-0000-4000-8000-000000000001', 'technical',
   'Screenshot of the error', 'The upload button shows an error message when I attach a file.',
   '5a200000-0000-4000-8000-000000000001/0b6f2c1a-1d2e-4f00-9a1b-0c3d4e5f6a7b.png', 'Error screenshot (Nov).png'),
  ('5a600000-0000-4000-8000-000000000003', '5a200000-0000-4000-8000-000000000001', 'technical',
   'Older request with a file', 'This request was created before file names were stored.',
   '5a200000-0000-4000-8000-000000000001/65c8ab59-1d2e-4f00-9a1b-0c3d4e5f6a7b.txt', null);
select throws_ok($$insert into public.support_requests (user_id, category, subject, description, attachment_path, attachment_name)
  values ('5a200000-0000-4000-8000-000000000001', 'other', 'Bad file name', 'A file name with a folder separator is refused.',
  '5a200000-0000-4000-8000-000000000001/x.txt', '../secret.txt')$$, '23514', null, 'file names cannot contain folder separators');

select has_function('public', 'my_support_requests', array['integer'], 'members can read their support history');
select has_function('public', 'reply_to_support_request', array['uuid', 'text'], 'members can reply on a request');
select ok(not has_function_privilege('anon', 'public.reply_to_support_request(uuid, text)', 'execute'), 'visitors cannot reply');

-- The team replies and asks for more information.
select pg_temp.act_as('5a100000-0000-4000-8000-000000000001', 'aal2');
set local role authenticated;
select is(public.admin_reply_support_request('5a600000-0000-4000-8000-000000000001', 'Which card brand did you use?', 'waiting_for_user') ->> 'status',
  'waiting_for_user', 'support asks the member for details');
reset role;

-- The member sees the whole conversation.
select pg_temp.act_as('5a200000-0000-4000-8000-000000000001');
set local role authenticated;
select is(jsonb_array_length(public.my_support_requests(20)), 3, 'the member sees their requests');
select is((select item ->> 'attachment_name' from jsonb_array_elements(public.my_support_requests(20)) item
  where item ->> 'id' = '5a600000-0000-4000-8000-000000000002'), 'Error screenshot (Nov).png', 'the original file name is shown');
select is((select item ->> 'attachment_name' from jsonb_array_elements(public.my_support_requests(20)) item
  where item ->> 'id' = '5a600000-0000-4000-8000-000000000003'), 'attachment.txt', 'older files get a readable name, not the random one');
select is((select item ->> 'status' from jsonb_array_elements(public.my_support_requests(20)) item
  where item ->> 'id' = '5a600000-0000-4000-8000-000000000001'), 'waiting_for_user', 'with its current status');
select is(
  (select string_agg((message->>'author') || ': ' || (message->>'body'), ' / ' order by ordinality)
   from jsonb_array_elements((select item -> 'messages' from jsonb_array_elements(public.my_support_requests(20)) item
     where item ->> 'id' = '5a600000-0000-4000-8000-000000000001')) with ordinality as entry(message, ordinality)),
  'You: My card was declined twice when I tried to fund the first milestone. / GoWorkora support: Which card brand did you use?',
  'the history starts with the request and includes the team reply'
);
select throws_ok($$select public.reply_to_support_request('5a600000-0000-4000-8000-000000000001', ' ')$$,
  '22023', null, 'an empty reply is refused');
select is(public.reply_to_support_request('5a600000-0000-4000-8000-000000000001', 'It was a Visa debit card.') ->> 'status',
  'in_progress', 'the member replies and the request returns to the assigned support queue');
select is(
  (select message->>'kind' from jsonb_array_elements((select item -> 'messages' from jsonb_array_elements(public.my_support_requests(20)) item
     where item ->> 'id' = '5a600000-0000-4000-8000-000000000001')) as message
   where message->>'body' = 'It was a Visa debit card.'),
  'member', 'the reply appears in the member''s history as theirs'
);
reset role;

select ok(exists (select 1 from public.notifications where user_id = '5a100000-0000-4000-8000-000000000001'
  and notification_type = 'admin_support_member_reply' and action_url = '#admin/support?q=5a600000-0000-4000-8000-000000000001'),
  'support administrators are told the member replied');
select ok(not exists (select 1 from public.notifications where user_id = '5a200000-0000-4000-8000-000000000001'
  and notification_type = 'support_request_updated'), 'the member is not notified about their own reply');

select pg_temp.act_as('5a100000-0000-4000-8000-000000000001', 'aal2');
set local role authenticated;
select is(
  (select string_agg((reply->>'from_member') || ':' || case when (reply->>'from_member')::boolean then reply->>'author_name' else 'team' end, ',' order by ordinality)
   from jsonb_array_elements(public.admin_support_replies('5a600000-0000-4000-8000-000000000001')) with ordinality as entry(reply, ordinality)),
  'false:team,true:Member',
  'the admin view tells team replies and member replies apart'
);
select is(public.admin_support_attachment('5a600000-0000-4000-8000-000000000002') ->> 'file_name', 'Error screenshot (Nov).png',
  'support downloads use the original file name');
reset role;

-- Nobody else can read or reply.
select pg_temp.act_as('5a300000-0000-4000-8000-000000000001');
set local role authenticated;
select is(jsonb_array_length(public.my_support_requests(20)), 0, 'another member sees none of it');
select throws_ok($$select public.reply_to_support_request('5a600000-0000-4000-8000-000000000001', 'Let me in')$$,
  'P0002', 'Support request not found', 'another member cannot reply');
reset role;

update public.support_requests set status = 'closed' where id = '5a600000-0000-4000-8000-000000000001';
select pg_temp.act_as('5a200000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$select public.reply_to_support_request('5a600000-0000-4000-8000-000000000001', 'One more thing')$$,
  '23514', null, 'a closed request takes no more replies');
reset role;

select * from finish();
rollback;
