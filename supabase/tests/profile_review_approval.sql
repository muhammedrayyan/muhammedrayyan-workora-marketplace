begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(44);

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

create or replace function pg_temp.clear_claims()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- Local-only identities: a brand-new freelancer and client with no role yet,
-- an unverified identity, an administrator and a support administrator.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values
  ('00000000-0000-0000-0000-000000000000', 'f1000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'review-freelancer@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'f2000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'review-client@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'f3000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'review-unverified@test.invalid',
   crypt('local-test-only', gen_salt('bf')), null, now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'f4000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'review-admin@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Review Administrator"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'f5000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'review-support@test.invalid',
   crypt('local-test-only', gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Review Support"}', now(), now(), '', '', '', '');

select set_config('workora.allow_admin_moderation', 'on', true);
update public.profiles
set role = 'admin', account_status = 'active', email_verified_at = now(), onboarding_completed = true, profile_visibility = 'private'
where id in ('f4000000-0000-4000-8000-000000000001', 'f5000000-0000-4000-8000-000000000001');
select set_config('workora.allow_admin_moderation', 'off', true);
insert into public.admin_memberships (user_id, role_key, status, provisioned_by_source)
values ('f4000000-0000-4000-8000-000000000001', 'super_admin', 'active', 'trusted_tool'),
       ('f5000000-0000-4000-8000-000000000001', 'support_admin', 'active', 'trusted_tool')
on conflict (user_id) do update set role_key = excluded.role_key, status = excluded.status;

-- Backfill and catalogue -----------------------------------------------------

select is(
  (select count(*) from public.profiles profile
   where profile.role in ('client', 'freelancer') and profile.onboarding_completed
     and profile.profile_review_status <> 'approved'
     and not exists (
       select 1 from public.profile_review_events event
       where event.user_id = profile.id and event.event_type in ('submitted', 'resubmitted')
     )),
  0::bigint,
  'every completed profile that predates review (never submitted) is approved by the backfill'
);
select ok(
  exists (select 1 from public.admin_role_permissions where role_key = 'super_admin' and permission_key = 'users.review')
  and not exists (select 1 from public.admin_role_permissions where role_key = 'support_admin' and permission_key = 'users.review'),
  'users.review is granted to reviewer roles only'
);

-- Choosing a role after verification -----------------------------------------

select is((select count(*) from public.profiles where id = 'f1000000-0000-4000-8000-000000000001'), 0::bigint,
  'a verified identity without a role has no profile yet');

select pg_temp.set_claims('f3000000-0000-4000-8000-000000000001', 'aal1', 'otp');
select throws_ok($$select public.choose_account_role('freelancer')$$, '42501', null,
  'an unverified identity cannot choose a role');

select pg_temp.set_claims('f1000000-0000-4000-8000-000000000001', 'aal1', 'otp');
select throws_ok($$select public.choose_account_role('admin')$$, '22023', null, 'admin can never be chosen');
select is(public.choose_account_role('freelancer'), 'freelancer', 'a verified identity chooses freelancer');
select is(public.choose_account_role('freelancer'), 'freelancer', 'choosing the same role again is harmless');
select throws_ok($$select public.choose_account_role('client')$$, '42501', null, 'an existing role cannot be changed');
select is((select profile_review_status from public.profiles where id = 'f1000000-0000-4000-8000-000000000001'), 'draft',
  'a new profile starts as a draft');

select pg_temp.set_claims('f2000000-0000-4000-8000-000000000001', 'aal1', 'otp');
select is(public.choose_account_role('client'), 'client', 'a verified identity chooses client');

-- Owners cannot set their own review status -----------------------------------

select pg_temp.set_claims('f1000000-0000-4000-8000-000000000001', 'aal1', 'otp');
set local role authenticated;
select throws_ok(
  $$update public.profiles set profile_review_status = 'approved' where id = 'f1000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'the owner cannot approve their own profile'
);
select throws_ok(
  $$update public.profiles set profile_review_note = 'self note' where id = 'f1000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'the owner cannot edit review notes'
);
select throws_ok($$select public.finalize_profile_onboarding()$$, '23514', null,
  'an incomplete profile cannot be submitted for approval');
reset role;

select pg_temp.set_claims('f4000000-0000-4000-8000-000000000001', 'aal2', 'totp');
set local role authenticated;
select throws_ok(
  $$update public.profiles set profile_review_status = 'approved' where id = 'f1000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'administrators cannot bypass the review workflow with a direct update'
);
reset role;
select pg_temp.clear_claims();

-- Complete both wizards (as the database owner for brevity) ------------------

update public.profiles
set first_name = 'Rae', last_name = 'Fielding', display_name = 'Rae Fielding', full_name = 'Rae Fielding',
    country_code = 'NZ', city = 'Wellington', timezone = 'Pacific/Auckland',
    avatar_path = 'f1000000-0000-4000-8000-000000000001/avatar-test.jpg',
    terms_accepted_at = now(), privacy_accepted_at = now()
where id = 'f1000000-0000-4000-8000-000000000001';
update public.freelancer_profiles
set professional_title = 'Senior product designer', primary_category = 'Design & Creative',
    specialties = array['Product design'], years_experience = 8, experience_level = 'expert',
    bio = 'I design calm, accessible product experiences for marketplaces and SaaS teams, from research through to tested interface systems.',
    hourly_rate_minor = 9000, currency = 'USD', weekly_capacity_hours = 30,
    profile_slug = 'rae-fielding-review-test'
where user_id = 'f1000000-0000-4000-8000-000000000001';
insert into public.freelancer_skills (freelancer_user_id, skill_id)
select 'f1000000-0000-4000-8000-000000000001', id from public.skills where is_active order by name limit 3;

select is(public.profile_submission_gaps('f1000000-0000-4000-8000-000000000001'), array['languages'],
  'the submission checklist names the missing language');
insert into public.freelancer_languages (freelancer_user_id, language_code, language_name, proficiency_level)
values ('f1000000-0000-4000-8000-000000000001', 'en', 'English', 'native');

update public.freelancer_profiles set bio = bio || ' Email me at rae@example.com.' where user_id = 'f1000000-0000-4000-8000-000000000001';
select ok('bio_contact_details' = any(public.profile_submission_gaps('f1000000-0000-4000-8000-000000000001')),
  'contact details in the bio block submission');
update public.freelancer_profiles set bio = replace(bio, ' Email me at rae@example.com.', '') where user_id = 'f1000000-0000-4000-8000-000000000001';

update public.profiles
set first_name = 'Cal', last_name = 'Hirer', display_name = 'Cal Hirer', full_name = 'Cal Hirer',
    country_code = 'AU', timezone = 'Australia/Sydney', terms_accepted_at = now(), privacy_accepted_at = now()
where id = 'f2000000-0000-4000-8000-000000000001';
update public.client_profiles
set independent_client = true, hiring_categories = array['Design & Creative'], typical_project_size = '1k-5k',
    preferred_engagement_type = 'fixed', hiring_urgency = 'within_month', billing_country = 'AU', preferred_currency = 'USD'
where user_id = 'f2000000-0000-4000-8000-000000000001';

select pg_temp.set_claims('f1000000-0000-4000-8000-000000000001', 'aal1', 'otp');
select ok(public.finalize_profile_onboarding(), 'the freelancer submits the profile for approval');
select pg_temp.set_claims('f2000000-0000-4000-8000-000000000001', 'aal1', 'otp');
select ok(public.finalize_profile_onboarding(), 'the client submits the profile for approval');
select pg_temp.clear_claims();

select results_eq(
  $$select profile_review_status, onboarding_completed, onboarding_version::int from public.profiles where id = 'f1000000-0000-4000-8000-000000000001'$$,
  $$values ('pending'::text, true, 3)$$,
  'a submitted profile is complete and pending review'
);
select is((select event_type from public.profile_review_events where user_id = 'f1000000-0000-4000-8000-000000000001'), 'submitted',
  'the submission is recorded in the review history');

-- Locks while pending ---------------------------------------------------------

select ok(not public.is_discoverable_freelancer('f1000000-0000-4000-8000-000000000001'), 'a pending freelancer is not discoverable');
select is((select count(*) from public.freelancer_public_profiles where user_id = 'f1000000-0000-4000-8000-000000000001'), 0::bigint,
  'a pending freelancer has no public profile');

insert into public.jobs (
  id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status, published_at
) values (
  'f6000000-0000-4000-8000-000000000001', (select id from public.profiles where email = 'client@goworkora.test'),
  'Approval lock job', 'approval-lock-job', 'Local-only published job used to test approval locks.',
  'Design & Creative', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'published', now()
);
insert into public.proposals (id, job_id, freelancer_user_id, cover_letter, proposed_budget_minor, currency, status, submitted_at)
values ('f7000000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-000000000001',
  'f1000000-0000-4000-8000-000000000001', 'I can help with this design project and start straight away.', 150000, 'USD', 'draft', null);

select pg_temp.set_claims('f1000000-0000-4000-8000-000000000001', 'aal1', 'otp');
select throws_like(
  $$select public.submit_proposal('f7000000-0000-4000-8000-000000000001')$$,
  'Your profile needs to be approved before you can submit proposals%',
  'a pending freelancer cannot submit a proposal'
);
select lives_ok(
  $$update public.proposals set cover_letter = 'I have designed three marketplace products and can start next week.' where id = 'f7000000-0000-4000-8000-000000000001'$$,
  'a pending freelancer can keep editing a draft proposal'
);

select pg_temp.set_claims('f2000000-0000-4000-8000-000000000001', 'aal1', 'otp');
select lives_ok(
  $$insert into public.jobs (id, client_user_id, title, slug, description, category, experience_level, engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status)
    values ('f6000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000001', 'Draft while pending', 'draft-while-pending', 'A draft job written while the profile is pending.', 'Design & Creative', 'intermediate', 'fixed', 100000, 200000, 'USD', 'public', 'draft')$$,
  'a pending client can save a draft job'
);
select throws_like(
  $$update public.jobs set status = 'published', published_at = now() where id = 'f6000000-0000-4000-8000-000000000002'$$,
  'Your profile needs to be approved before you can publish jobs%',
  'a pending client cannot publish a job'
);
select throws_like(
  $$select public.start_talent_conversation((select id from public.profiles where email = 'freelancer@goworkora.test'), 'Hello, I would like to discuss a design project with you soon.', gen_random_uuid())$$,
  'Your profile needs to be approved before you can contact freelancers%',
  'a pending client cannot contact talent directly'
);
select pg_temp.clear_claims();

-- Administrator review ---------------------------------------------------------

select pg_temp.set_claims('f5000000-0000-4000-8000-000000000001', 'aal2', 'totp');
select throws_ok($$select public.admin_review_profile('f1000000-0000-4000-8000-000000000001', 'approve')$$, '42501', null,
  'an administrator without users.review cannot decide');
select pg_temp.set_claims('f4000000-0000-4000-8000-000000000001', 'aal1', 'otp');
select throws_ok($$select public.admin_review_profile('f1000000-0000-4000-8000-000000000001', 'approve')$$, '42501', null,
  'a review decision requires recent MFA');

select pg_temp.set_claims('f4000000-0000-4000-8000-000000000001', 'aal2', 'totp');
select ok(
  (select bool_or((row_item ->> 'user_id')::uuid = 'f1000000-0000-4000-8000-000000000001')
   from jsonb_array_elements(public.admin_profile_review_queue('pending', 'freelancer') -> 'rows') row_item),
  'the pending freelancer is in the approvals queue'
);
select ok((public.admin_control_overview() -> 'users' ->> 'pending_approvals')::int >= 2, 'the overview counts pending approvals');
select throws_ok($$select public.admin_review_profile('f1000000-0000-4000-8000-000000000001', 'request_changes', array['other'], 'short')$$, '22023', null,
  'an "other" reason needs a note');
select lives_ok(
  $$select public.admin_review_profile('f1000000-0000-4000-8000-000000000001', 'request_changes', array['photo', 'bio'], 'Please use a clear photo of your face.')$$,
  'a reviewer requests changes'
);
select pg_temp.clear_claims();

select results_eq(
  $$select profile_review_status, profile_review_reasons, profile_review_note from public.profiles where id = 'f1000000-0000-4000-8000-000000000001'$$,
  $$values ('changes_requested'::text, array['bio', 'photo']::text[], 'Please use a clear photo of your face.'::text)$$,
  'the requested changes and note are stored on the profile'
);
select ok(
  exists (select 1 from public.notifications where user_id = 'f1000000-0000-4000-8000-000000000001' and notification_type = 'profile_approval_changes_requested')
  and exists (select 1 from public.notification_email_queue where user_id = 'f1000000-0000-4000-8000-000000000001' and notification_type = 'profile_approval_changes_requested'),
  'the member gets an in-app notification and a queued email'
);
select ok(exists (select 1 from public.admin_actions where target_user_id = 'f1000000-0000-4000-8000-000000000001' and action_type = 'profile.review_changes_requested'),
  'the decision is written to the administrator action log');

select pg_temp.set_claims('f1000000-0000-4000-8000-000000000001', 'aal1', 'otp');
select ok(public.finalize_profile_onboarding(), 'the freelancer resubmits after fixing the profile');
select pg_temp.clear_claims();
select ok(exists (select 1 from public.profile_review_events where user_id = 'f1000000-0000-4000-8000-000000000001' and event_type = 'resubmitted' and to_status = 'pending'),
  'the resubmission is recorded');

select pg_temp.set_claims('f4000000-0000-4000-8000-000000000001', 'aal2', 'totp');
select lives_ok($$select public.admin_review_profile('f1000000-0000-4000-8000-000000000001', 'approve')$$, 'a reviewer approves the freelancer');
select lives_ok($$select public.admin_review_profile('f2000000-0000-4000-8000-000000000001', 'reject', array['misleading'], 'The business details could not be confirmed.')$$,
  'a reviewer rejects the client');
select pg_temp.clear_claims();

-- After the decision -----------------------------------------------------------

select ok(public.is_discoverable_freelancer('f1000000-0000-4000-8000-000000000001'), 'an approved freelancer is discoverable');
select pg_temp.set_claims('f1000000-0000-4000-8000-000000000001', 'aal1', 'otp');
select lives_ok(
  $$select public.submit_proposal('f7000000-0000-4000-8000-000000000001')$$,
  'an approved freelancer can submit a proposal'
);
select pg_temp.set_claims('f2000000-0000-4000-8000-000000000001', 'aal1', 'otp');
select throws_like(
  $$update public.jobs set status = 'published', published_at = now() where id = 'f6000000-0000-4000-8000-000000000002'$$,
  'Your profile was not approved%',
  'a rejected client stays locked'
);
select throws_ok($$select public.finalize_profile_onboarding()$$, '42501', null, 'a rejected profile cannot resubmit itself');
select pg_temp.clear_claims();

select * from finish();
rollback;
