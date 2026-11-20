begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(10);

select is(public.canonical_marketplace_category('Software Development'), 'Development & IT', 'Software Development maps to Development & IT');
select is(public.canonical_marketplace_category(' data & analytics '), 'Data Science', 'mapping ignores case and surrounding spaces');
select is(public.canonical_marketplace_category('Healthcare Administration'), 'Healthcare', 'Healthcare Administration maps to Healthcare');
select is(public.canonical_marketplace_category('Customer Support'), 'Admin & Support', 'Customer Support maps to Admin & Support');
select is(public.canonical_marketplace_category('Design & Creative'), 'Design & Creative', 'canonical values are unchanged');
select is(public.canonical_marketplace_category('Something New'), 'Something New', 'unknown values pass through untouched');

select is(
  (select count(*) from public.jobs where category <> public.canonical_marketplace_category(category)),
  0::bigint,
  'no job keeps a legacy category'
);
select is(
  (select count(*) from public.freelancer_profiles
   where primary_category is not null
     and primary_category <> public.canonical_marketplace_category(primary_category)),
  0::bigint,
  'no freelancer keeps a legacy primary category'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values ('00000000-0000-0000-0000-000000000000', 'e4000000-0000-4000-8000-000000000001',
  'authenticated', 'authenticated', 'category-client@test.invalid',
  crypt('local-test-only', gen_salt('bf')), now(), now(),
  '{"provider":"email","providers":["email"]}', '{"role":"client","full_name":"Category Client"}',
  now(), now(), '', '', '', '');

insert into public.jobs (
  id, client_user_id, title, slug, description, category, experience_level,
  engagement_type, budget_min_minor, budget_max_minor, currency, visibility, status
)
values ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001',
  'Legacy category draft', 'category-legacy-draft', repeat('L', 60), 'Software Development',
  'intermediate', 'fixed', 10000, 20000, 'USD', 'private', 'draft');

select is(
  (select category from public.jobs where id = 'e5000000-0000-4000-8000-000000000001'),
  'Development & IT',
  'new jobs sent with a legacy category are stored on the unified list'
);

select is(
  (select value from public.platform_settings where key = 'marketplace.job_categories'),
  (select value from public.platform_settings where key = 'marketplace.skill_categories'),
  'job and skill category settings describe the same list'
);

select * from finish();
rollback;
