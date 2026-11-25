begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(30);

create or replace function pg_temp.act_as(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user_id::text, ''), true);
  perform set_config('request.jwt.claim.role', case when p_user_id is null then '' else 'authenticated' end, true);
  perform set_config('request.jwt.claims', case when p_user_id is null then '' else
    jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal1')::text end, true);
end;
$$;

-- Local-only fixtures; the transaction is rolled back.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values
  ('00000000-0000-0000-0000-000000000000', 'e7100000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'mnf-client@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Nora Client"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'e7200000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'mnf-freelancer@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"freelancer","full_name":"Femi Freelancer"}',
   now(), now(), '', '', '', '');

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set account_status = 'active', email_verified_at = now(), onboarding_completed = true,
    profile_review_status = 'approved', onboarding_confirmed_at = now(),
    terms_accepted_at = now(), privacy_accepted_at = now(),
    display_name = case when id = 'e7100000-0000-4000-8000-000000000001' then 'Nora Client' else 'Femi Freelancer' end
where id in ('e7100000-0000-4000-8000-000000000001', 'e7200000-0000-4000-8000-000000000001');
select set_config('workora.allow_admin_moderation', 'off', true);

insert into public.jobs (
  id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status
)
values (
  'e7400000-0000-4000-8000-000000000001', 'e7100000-0000-4000-8000-000000000001',
  'Harbour map redesign', 'mnf-harbour-map-redesign',
  'Local-only job used to test messaging and notification fixes.',
  'Operations', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'draft'
);

insert into public.contracts (
  id, job_id, client_user_id, freelancer_user_id, title, contract_type, currency,
  total_value_minor, status, funding_status
)
values (
  'e7500000-0000-4000-8000-000000000001', 'e7400000-0000-4000-8000-000000000001',
  'e7100000-0000-4000-8000-000000000001', 'e7200000-0000-4000-8000-000000000001',
  'Harbour map redesign', 'fixed', 'USD', 100000, 'active', 'not_funded'
);

create temporary table fixture on commit drop as
select public.ensure_contract_conversation('e7500000-0000-4000-8000-000000000001') as conversation_id;
grant select on fixture to authenticated;

-- M-5: one thread per job and freelancer ------------------------------------

select is(
  (select thread_freelancer_user_id from public.conversations where id = (select conversation_id from fixture)),
  'e7200000-0000-4000-8000-000000000001'::uuid,
  'job threads record their freelancer'
);
select throws_ok(
  $$insert into public.conversations (created_by_user_id, job_id, contract_id, subject, conversation_type)
    values ('e7100000-0000-4000-8000-000000000001', 'e7400000-0000-4000-8000-000000000001',
            'e7500000-0000-4000-8000-000000000001', 'Second thread', 'job')$$,
  '23505', null,
  'a second open thread for the same job and freelancer is refused'
);
select is(
  public.ensure_contract_conversation('e7500000-0000-4000-8000-000000000001'),
  (select conversation_id from fixture),
  'ensuring the contract conversation again returns the same thread'
);

-- A merged duplicate is hidden from the inbox and resolves to its target.
insert into public.conversations (id, created_by_user_id, job_id, subject, conversation_type, status, merged_into_conversation_id)
values ('e7600000-0000-4000-8000-000000000001', 'e7100000-0000-4000-8000-000000000001',
        'e7400000-0000-4000-8000-000000000001', 'Old duplicate', 'job', 'archived', (select conversation_id from fixture));
insert into public.conversation_members (conversation_id, user_id, member_role)
values ('e7600000-0000-4000-8000-000000000001', 'e7100000-0000-4000-8000-000000000001', 'owner'),
       ('e7600000-0000-4000-8000-000000000001', 'e7200000-0000-4000-8000-000000000001', 'member');

-- M-9: message notifications name the sender and context ------------------

select pg_temp.act_as('e7100000-0000-4000-8000-000000000001');
set local role authenticated;
select is(
  (select count(*) from public.list_user_conversations(50, 0) where conversation_id = 'e7600000-0000-4000-8000-000000000001'),
  0::bigint,
  'merged duplicates are hidden from the inbox'
);
select is(
  public.resolve_conversation_id('e7600000-0000-4000-8000-000000000001'),
  (select conversation_id from fixture),
  'an old link to a merged thread resolves to the thread that holds its messages'
);
select lives_ok(
  $$select public.send_conversation_message((select conversation_id from fixture), 'First message', 'e7700000-0000-4000-8000-000000000001')$$,
  'the client sends a message'
);
reset role;

select is(
  (select title || ' | ' || body from public.notifications
   where user_id = 'e7200000-0000-4000-8000-000000000001' and notification_type = 'new_message'),
  'New message from Nora Client | Nora Client sent you a message about “Harbour map redesign”.',
  'the message notification names the sender and the contract'
);
select ok(
  not exists (select 1 from public.notifications
    where user_id = 'e7200000-0000-4000-8000-000000000001' and body like '%marketplace contact%'),
  'the vague "marketplace contact" copy is gone'
);
select is(
  (select template_data->>'action_label' || ' | ' || (template_data->>'body') from public.notification_email_queue
   where user_id = 'e7200000-0000-4000-8000-000000000001' and notification_type = 'new_message'),
  'Open conversation | Nora Client sent you a message about “Harbour map redesign”.',
  'the queued email says who wrote, about what, and links to the conversation'
);
select is(
  (select template_data->>'action_url' from public.notification_email_queue
   where user_id = 'e7200000-0000-4000-8000-000000000001' and notification_type = 'new_message'),
  '#messages/' || (select conversation_id from fixture)::text,
  'the email links to the exact conversation'
);

select pg_temp.act_as('e7100000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok(
  $$select public.send_conversation_message((select conversation_id from fixture), 'Second message', 'e7700000-0000-4000-8000-000000000002')$$,
  'the client sends a second message straight away'
);
reset role;
select is(
  (select count(*) from public.notification_email_queue
   where user_id = 'e7200000-0000-4000-8000-000000000001' and notification_type = 'new_message'),
  1::bigint,
  'a burst of messages queues one email'
);
select is(
  (select (template_data->>'batch_count') || ' | ' || (template_data->>'body') from public.notification_email_queue
   where user_id = 'e7200000-0000-4000-8000-000000000001' and notification_type = 'new_message'),
  '2 | Nora Client sent you 2 messages about “Harbour map redesign”.',
  'the waiting email is updated to cover the whole burst'
);
select ok(
  not exists (select 1 from public.notification_email_queue where user_id = 'e7100000-0000-4000-8000-000000000001'),
  'the sender is not emailed'
);

-- The freelancer reads the conversation; the waiting email is no longer sent.
select pg_temp.act_as('e7200000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok($$select public.mark_conversation_read((select conversation_id from fixture))$$, 'the freelancer reads the conversation');
select lives_ok(
  $$select public.send_conversation_message((select conversation_id from fixture), 'Live reply', 'e7700000-0000-4000-8000-000000000003')$$,
  'the freelancer replies'
);
select pg_temp.act_as('e7100000-0000-4000-8000-000000000001');
select public.mark_conversation_read((select conversation_id from fixture));
select lives_ok(
  $$select public.send_conversation_message((select conversation_id from fixture), 'Live answer', 'e7700000-0000-4000-8000-000000000004')$$,
  'the client answers while the freelancer is in the conversation'
);
reset role;
select is(
  (select count(*) from public.notification_email_queue
   where user_id = 'e7200000-0000-4000-8000-000000000001' and notification_type = 'new_message'),
  1::bigint,
  'no email while the recipient is active in the conversation'
);
select pg_temp.act_as('e7200000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok($$select public.mark_conversation_read((select conversation_id from fixture))$$,
  'the freelancer catches up on every message in the app');
reset role;
update public.notification_email_queue set available_at = now() - interval '1 minute'
where user_id = 'e7200000-0000-4000-8000-000000000001';
select count(*) from public.claim_notification_email_queue(100);
select is(
  (select status from public.notification_email_queue
   where user_id = 'e7200000-0000-4000-8000-000000000001' and notification_type = 'new_message'),
  'suppressed',
  'an email for messages already read in the app is not sent'
);

-- M-1: milestones stay within the contract value and changes are announced.

select pg_temp.act_as('e7100000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok(
  $$select public.create_contract_milestone('e7500000-0000-4000-8000-000000000001', 'Discovery', '', 60000, null)$$,
  'a milestone within the contract value is created'
);
select throws_ok(
  $$select public.create_contract_milestone('e7500000-0000-4000-8000-000000000001', 'Build', '', 50000, null)$$,
  '23514',
  'Milestones would total USD 1,100.00, more than the contract value of USD 1,000.00. Lower the amount or cancel another draft milestone.',
  'milestones cannot total more than the contract value'
);
select lives_ok(
  $$select public.update_draft_milestone((select id from public.milestones where contract_id = 'e7500000-0000-4000-8000-000000000001'), 'Discovery', '', 70000, null)$$,
  'raising an amount within the value is allowed'
);
select lives_ok(
  $$select public.update_draft_milestone((select id from public.milestones where contract_id = 'e7500000-0000-4000-8000-000000000001'), 'Discovery and plan', '', 65000, null)$$,
  'a second quick edit is allowed'
);
reset role;

select is(
  (select title || ' | ' || body from public.notifications
   where user_id = 'e7200000-0000-4000-8000-000000000001' and notification_type = 'milestone_created'),
  'New milestone on “Harbour map redesign” | Nora Client added “Discovery” (USD 600.00).',
  'the milestone notice names the client, milestone, contract and amount'
);
select is(
  (select count(*)::text || ' | ' || max(body) from public.notifications
   where user_id = 'e7200000-0000-4000-8000-000000000001' and notification_type = 'milestone_updated'),
  '1 | Nora Client changed “Discovery and plan”: title “Discovery” → “Discovery and plan”; amount USD 600.00 → USD 650.00.',
  'rapid edits fold into one notice describing the change since the freelancer last looked'
);
select is(
  (select count(*) from public.notification_email_queue
   where user_id = 'e7200000-0000-4000-8000-000000000001' and coalesce_key like '%:milestones:%'),
  1::bigint,
  'milestone additions and edits on one contract queue one email'
);

-- Round 2: one definition of unread. A person's message counts; a platform
-- system note and anything left in a merged thread do not.
select pg_temp.act_as('e7100000-0000-4000-8000-000000000001');
set local role authenticated;
select public.send_conversation_message((select conversation_id from fixture), 'Counted message', 'e7700000-0000-4000-8000-000000000005');
reset role;
insert into public.messages (conversation_id, sender_user_id, body, message_type, client_generated_id)
values
  ((select conversation_id from fixture), 'e7100000-0000-4000-8000-000000000001', 'Offer accepted. Platform note.', 'system', gen_random_uuid()),
  ('e7600000-0000-4000-8000-000000000001', 'e7100000-0000-4000-8000-000000000001', 'Left behind in a merged thread', 'text', gen_random_uuid());
-- Every row in this transaction shares one now(); move the freelancer's read
-- markers back so all of the client's messages are unread.
update public.conversation_members set last_read_at = now() - interval '1 minute'
where user_id = 'e7200000-0000-4000-8000-000000000001';

select pg_temp.act_as('e7200000-0000-4000-8000-000000000001');
set local role authenticated;
select is(
  (select unread_messages from public.get_unread_counts()),
  (select count(*) from public.messages
   where conversation_id = (select conversation_id from fixture)
     and sender_user_id = 'e7100000-0000-4000-8000-000000000001' and message_type <> 'system'),
  'unread messages count people''s messages only, not system notes or merged threads'
);
select is(
  (select sum(unread_count) from public.list_user_conversations(100, 0)),
  (select unread_messages::numeric from public.get_unread_counts()),
  'inbox rows add up to the Messages badge'
);
select is(
  (select unread_notifications from public.get_unread_counts()),
  (select count(*) from public.notifications where user_id = 'e7200000-0000-4000-8000-000000000001' and read_at is null),
  'the notifications badge counts every unread notification, not just the first page'
);
reset role;

select * from finish();
rollback;
