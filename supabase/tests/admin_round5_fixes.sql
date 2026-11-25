begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(42);

create or replace function pg_temp.as_admin(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal2',
    'session_id', gen_random_uuid()::text,
    'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint))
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
    'sub', p_user_id::text, 'role', 'authenticated', 'aal', 'aal1', 'iat', extract(epoch from now())::bigint,
    'session_id', gen_random_uuid()::text)::text, true);
end;
$$;

create or replace function pg_temp.as_postgres()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);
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
  ('1a100000-0000-4000-8000-000000000001'::uuid, 'r5-super@test.invalid', 'client', 'Five Super'),
  ('1a200000-0000-4000-8000-000000000001'::uuid, 'r5-support@test.invalid', 'client', 'Five Support'),
  ('1a300000-0000-4000-8000-000000000001'::uuid, 'r5-client@test.invalid', 'client', 'Five Client'),
  ('1a400000-0000-4000-8000-000000000001'::uuid, 'r5-freelancer@test.invalid', 'freelancer', 'Five Freelancer')
) as people(id, email, role, name);

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles set role = 'admin', account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_visibility = 'private'
where id in ('1a100000-0000-4000-8000-000000000001', '1a200000-0000-4000-8000-000000000001');
update public.profiles set account_status = 'active', email_verified_at = now(), profile_review_status = 'approved'
where id in ('1a300000-0000-4000-8000-000000000001', '1a400000-0000-4000-8000-000000000001');
select set_config('workora.allow_admin_moderation', 'off', true);
insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('1a100000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool'),
       ('1a200000-0000-4000-8000-000000000001', 'support_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;
insert into public.freelancer_profiles (user_id, profile_slug) values ('1a400000-0000-4000-8000-000000000001', 'five-freelancer-r5')
on conflict (user_id) do nothing;

-- F-4 Deactivated accounts -------------------------------------------------------------

select ok(position('deactivated' in (select pg_get_constraintdef(oid) from pg_constraint where conname = 'profiles_account_status_check')) > 0,
  'profiles accept the deactivated state');
select pg_temp.as_member('1a300000-0000-4000-8000-000000000001');
set local role authenticated;
select ok(public.request_account_change('deactivation', 'Closing the business.') is not null, 'the member asks to deactivate');
reset role;
select pg_temp.as_admin('1a100000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.admin_decide_account_request((select id from public.account_requests where user_id = '1a300000-0000-4000-8000-000000000001' limit 1),
  'complete', null, 'Member confirmed by email') ->> 'status', 'completed', 'the request is completed');
reset role;
select pg_temp.as_postgres();
select is((select account_status from public.profiles where id = '1a300000-0000-4000-8000-000000000001'), 'deactivated', 'the account is deactivated, not suspended');
select pg_temp.as_member('1a300000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.current_active_user(), null, 'a deactivated member has no access');
reset role;
select pg_temp.as_admin('1a100000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.admin_set_account_access('1a300000-0000-4000-8000-000000000001', 'active', 'Member asked to come back') ->> 'account_status', 'active',
  'an administrator can reactivate a deactivated account');
reset role;
select pg_temp.as_postgres();
select ok(exists (select 1 from public.notifications where user_id = '1a300000-0000-4000-8000-000000000001' and title = 'Your GoWorkora account is reactivated'),
  'the member is told the account is reactivated');

-- F-5 Restrictions tell the member; login lock is visible to the app -----------------------

select pg_temp.as_admin('1a100000-0000-4000-8000-000000000001');
set local role authenticated;
select ok(public.admin_restrict_account('1a400000-0000-4000-8000-000000000001', 'login_lock', 'policy_review', 'Internal: suspected account takeover',
  '', now() + interval '2 days', 'Please contact support to confirm your identity.') is not null, 'a login lock is applied with a message');
reset role;
select pg_temp.as_postgres();
select ok((select body like '%signing in%Please contact support to confirm your identity.' and body not like '%takeover%' from public.notifications
  where user_id = '1a400000-0000-4000-8000-000000000001' and notification_type = 'account_restriction_applied'),
  'the member is told about the lock with the message and without the internal reason');
select pg_temp.as_member('1a400000-0000-4000-8000-000000000001');
set local role authenticated;
select ok((public.my_account_access() ->> 'locked')::boolean, 'the app can see the member is locked');
select ok(public.my_account_access() ->> 'lock_ends_at' is not null, 'and until when');
reset role;
select pg_temp.as_admin('1a100000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.admin_release_account_restriction((select id from public.account_restrictions where user_id = '1a400000-0000-4000-8000-000000000001' and status = 'active' limit 1),
  'Identity confirmed by video call', 'Thanks for confirming.') ->> 'released', 'true', 'the lock is released with a message');
reset role;
select pg_temp.as_postgres();
select ok((select body like '%Thanks for confirming.' from public.notifications where user_id = '1a400000-0000-4000-8000-000000000001' and notification_type = 'account_restriction_released'),
  'the member is told the lock was lifted');
select pg_temp.as_member('1a400000-0000-4000-8000-000000000001');
set local role authenticated;
select ok(not (public.my_account_access() ->> 'locked')::boolean, 'the member is no longer locked');
reset role;

-- F-6 Credits tell the member; GoSparks use their own approval threshold ---------------------

select pg_temp.as_admin('1a100000-0000-4000-8000-000000000001');
set local role authenticated;
select is((public.admin_issue_credit('1a400000-0000-4000-8000-000000000001', 'application', 20, null, 'goodwill', 'Goodwill for the review delay', 'r5-sparks-small-credit-key') ->> 'approval_required')::boolean,
  false, 'a small GoSparks credit posts straight away');
select is((public.admin_issue_credit('1a400000-0000-4000-8000-000000000001', 'application', 600, null, 'goodwill', 'Large goodwill credit for testing', 'r5-sparks-large-credit-key') ->> 'approval_required')::boolean,
  true, '600 GoSparks need a second approver');
reset role;
select pg_temp.as_postgres();
select ok(exists (select 1 from public.notifications where user_id = '1a400000-0000-4000-8000-000000000001' and notification_type = 'credit_added' and title = '20 GoSparks added to your account'),
  'the member is told about the credit');
select ok(not exists (select 1 from public.notifications where user_id = '1a400000-0000-4000-8000-000000000001' and title like '600 GoSparks%'),
  'a credit waiting for approval is not announced yet');
select is((select value #>> '{}' from public.platform_settings where key = 'admin.gosparks_approval_threshold'), '500', 'the threshold is a platform setting');

-- F-10 Company decisions carry a message to the owner --------------------------------------

insert into public.companies (id, owner_user_id, name, slug) values ('1a500000-0000-4000-8000-000000000001', '1a300000-0000-4000-8000-000000000001', 'Five Freight', 'five-freight');
select pg_temp.as_admin('1a100000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.admin_set_company_verification('1a500000-0000-4000-8000-000000000001', 'reject', 'Internal: registry number belongs to another firm',
  'Please send the registry extract for Five Freight.') ->> 'verification_status', 'rejected', 'the company is rejected');
reset role;
select pg_temp.as_postgres();
select ok((select body like '%Please send the registry extract for Five Freight.' and body not like '%another firm%' from public.notifications
  where user_id = '1a300000-0000-4000-8000-000000000001' and notification_type = 'company_verification_rejected'),
  'the owner gets the message, not the internal reason');

-- F-9 Counts --------------------------------------------------------------------------------

select pg_temp.as_admin('1a100000-0000-4000-8000-000000000001');
set local role authenticated;
select is((public.admin_companies_overview(null, 'active', 1, 0) #>> '{counts,unverified}')::int,
  (select (queue ->> 'count')::int from jsonb_array_elements(public.admin_triage_summary() -> 'queues') queue where queue ->> 'key' = 'companies'),
  'Companies "Not verified" and the Today card count the same companies');
select ok(public.admin_review_demo_counts() ? 'approved', 'approvals can show how many demo accounts each tab includes');
select ok((select (queue ->> 'count')::int >= coalesce((queue ->> 'failed')::int, 0)
  from jsonb_array_elements(public.admin_triage_summary() -> 'queues') queue where queue ->> 'key' = 'delivery'),
  'the delivery headline counts failed items (and waiting ones when stalled)');
reset role;

-- F-3 Support attachments ---------------------------------------------------------------------

select ok(exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'support_attachments_support_admin_select'),
  'support administrators can open support attachments');
insert into public.support_requests (id, user_id, category, subject, description, attachment_path)
values ('1a600000-0000-4000-8000-000000000001', '1a400000-0000-4000-8000-000000000001', 'technical', 'Screenshot attached',
  'The upload button does nothing; screenshot attached.', '1a400000-0000-4000-8000-000000000001/screen.png');
select pg_temp.as_admin('1a200000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.admin_support_attachment('1a600000-0000-4000-8000-000000000001') ->> 'file_name', 'screen.png', 'support gets the attachment name and path');
reset role;

-- F-2 Enquiries -------------------------------------------------------------------------------

select pg_temp.as_postgres();
insert into public.contact_submissions (id, reference, name, email, email_hash, request_fingerprint, account_type, enquiry_type, subject, message, consent_at)
values ('1a700000-0000-4000-8000-000000000001', 'CT-R5-SAFE', 'Five Client', 'r5-client@test.invalid', 'hash-1', 'fp-1', 'client', 'safety-report',
  'Freelancer asked me to pay outside', 'The freelancer asked me to pay them directly by bank transfer.', now()),
  ('1a700000-0000-4000-8000-000000000002', 'CT-R5-VISIT', 'Vera Visitor', 'vera@example.com', 'hash-2', 'fp-2', 'visitor', 'sales',
  'Pricing for a team of ten', 'Could you share pricing for a team of ten recruiters?', now());
select ok(exists (select 1 from public.notifications where user_id = '1a200000-0000-4000-8000-000000000001' and notification_type = 'admin_enquiry_received'),
  'support administrators are told about new enquiries');
select ok(exists (select 1 from public.admin_live_events where area = 'enquiries'), 'enquiries send live signals');
select pg_temp.as_admin('1a200000-0000-4000-8000-000000000001');
set local role authenticated;
select ok((public.admin_enquiries('open', 'CT-R5', 10, 0) ->> 'total')::int = 2, 'both enquiries are in the open inbox');
select ok((select (queue ->> 'count')::int >= 2 and (queue ->> 'safety')::int >= 1 from jsonb_array_elements(public.admin_triage_summary() -> 'queues') queue where queue ->> 'key' = 'enquiries'),
  'Today counts open enquiries and safety ones');
select is(public.admin_reply_enquiry('1a700000-0000-4000-8000-000000000001', 'Thanks, we are looking into it now.', false) ->> 'delivery', 'notification',
  'a member gets the reply as a notification');
select is(public.admin_reply_enquiry('1a700000-0000-4000-8000-000000000002', 'Pricing sheet attached in our email.', true) ->> 'email', 'vera@example.com',
  'a visitor reply returns the address for the prepared email');
select ok((public.admin_add_note('enquiry', '1a700000-0000-4000-8000-000000000002', 'Sent pricing sheet v3.') ->> 'id') is not null, 'notes can be added to an enquiry');
select is(jsonb_array_length(public.admin_notes_list('enquiry', '1a700000-0000-4000-8000-000000000002', 10)), 1, 'and are listed');
select throws_ok($$select public.admin_convert_enquiry_to_report('1a700000-0000-4000-8000-000000000001', 'r5-freelancer@test.invalid', null, 'off_platform_payment', 'Support converting a report')$$,
  '42501', null, 'support administrators cannot create safety reports');
select is(public.admin_set_enquiry_status('1a700000-0000-4000-8000-000000000002', 'triaged', 'Reopened to follow up') ->> 'status', 'triaged', 'the status can change');
reset role;
select pg_temp.as_postgres();
select ok(exists (select 1 from public.notifications where user_id = '1a300000-0000-4000-8000-000000000001' and notification_type = 'enquiry_reply'),
  'the member received the reply');
select is((select status from public.contact_submissions where id = '1a700000-0000-4000-8000-000000000002'), 'triaged', 'the visitor enquiry is open again');

select pg_temp.as_admin('1a100000-0000-4000-8000-000000000001');
set local role authenticated;
select ok((public.admin_convert_enquiry_to_report('1a700000-0000-4000-8000-000000000001', 'r5-freelancer@test.invalid', null, 'off_platform_payment',
  'Safety enquiry needs a trust case') ->> 'report_id') is not null, 'a safety enquiry becomes a safety report');
select ok(exists (select 1 from jsonb_array_elements(public.admin_safety_reports('open', null, 50, 0) -> 'rows') report
  where report #>> '{reported,email}' = 'r5-freelancer@test.invalid' and report #>> '{reporter,name}' = 'Five Client'),
  'the safety queue shows who reported whom');
select throws_ok($$select public.admin_convert_enquiry_to_report('1a700000-0000-4000-8000-000000000001', 'nobody@example.com', null, 'other', 'Converting with an unknown account')$$,
  '22023', 'No account matches that email or id.', 'an unknown account is refused');
reset role;

-- Reports about jobs ------------------------------------------------------------------------------

select pg_temp.as_postgres();
select ok((select count(*) from public.admin_live_events where area = 'enquiries') >= 2, 'every enquiry change signals live pages');

select * from finish();
rollback;
