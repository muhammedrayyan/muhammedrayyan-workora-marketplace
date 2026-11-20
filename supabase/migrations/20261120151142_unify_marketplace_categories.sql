-- One marketplace category list, shared by jobs, skills, freelancers and
-- client hiring preferences.
--
-- Job posts used their own list ("Software Development", "Data & Analytics",
-- ...) while skills and freelancer profiles used the skill categories
-- ("Development & IT", "Data Science", ...). The freelancer feed compares
-- job.category with freelancer.primary_category, so the two never matched.
-- The skill categories are now the single list:
--
--   Admin & Support, Data Science, Design & Creative, Development & IT,
--   Finance & Accounting, Healthcare, Sales & Marketing, Writing & Translation
--
-- Explicit legacy -> canonical mapping (case-insensitive, trimmed):
--
--   Administrative Support, Administration, Customer Support, Operations,
--   Virtual Assistance, Project Management          -> Admin & Support
--   Data & Analytics, Data and Analytics, AI Services -> Data Science
--   Design and Creative, Creative                    -> Design & Creative
--   Software Development, Engineering, IT Support,
--   Quality Assurance                                -> Development & IT
--   Finance & Consulting, Finance                    -> Finance & Accounting
--   Healthcare Administration                        -> Healthcare
--   Marketing, Sales, Sales and Marketing            -> Sales & Marketing
--   Writing                                          -> Writing & Translation
--
-- Values not in the map are left untouched.
--
-- Reversal: every value this migration changes is recorded in
-- public.marketplace_category_remap_log (table, row key, column, old value,
-- new value). To undo, drop the normalising triggers below and run, per
-- logged row, an UPDATE that writes old_value back, e.g.
--   update public.jobs j set category = l.old_value
--   from public.marketplace_category_remap_log l
--   where l.table_name = 'jobs' and l.column_name = 'category'
--     and l.row_key = j.id::text;
-- (client_profiles.hiring_categories logs the whole array as text[] literal.)

create table if not exists public.marketplace_category_remap_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  column_name text not null,
  row_key text not null,
  old_value text not null,
  new_value text not null,
  remapped_at timestamptz not null default now()
);

alter table public.marketplace_category_remap_log enable row level security;
revoke all on public.marketplace_category_remap_log from public, anon, authenticated;

comment on table public.marketplace_category_remap_log is
  'Audit of category values rewritten by 20261120151142_unify_marketplace_categories; used to reverse it. Service role only.';

create or replace function public.canonical_marketplace_category(p_value text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case lower(trim(coalesce(p_value, '')))
    when 'administrative support' then 'Admin & Support'
    when 'administration' then 'Admin & Support'
    when 'customer support' then 'Admin & Support'
    when 'operations' then 'Admin & Support'
    when 'virtual assistance' then 'Admin & Support'
    when 'project management' then 'Admin & Support'
    when 'admin & support' then 'Admin & Support'
    when 'data & analytics' then 'Data Science'
    when 'data and analytics' then 'Data Science'
    when 'ai services' then 'Data Science'
    when 'data science' then 'Data Science'
    when 'design and creative' then 'Design & Creative'
    when 'creative' then 'Design & Creative'
    when 'design & creative' then 'Design & Creative'
    when 'software development' then 'Development & IT'
    when 'engineering' then 'Development & IT'
    when 'it support' then 'Development & IT'
    when 'quality assurance' then 'Development & IT'
    when 'development & it' then 'Development & IT'
    when 'finance & consulting' then 'Finance & Accounting'
    when 'finance' then 'Finance & Accounting'
    when 'finance & accounting' then 'Finance & Accounting'
    when 'healthcare administration' then 'Healthcare'
    when 'healthcare' then 'Healthcare'
    when 'marketing' then 'Sales & Marketing'
    when 'sales' then 'Sales & Marketing'
    when 'sales and marketing' then 'Sales & Marketing'
    when 'sales & marketing' then 'Sales & Marketing'
    when 'writing' then 'Writing & Translation'
    when 'writing & translation' then 'Writing & Translation'
    else p_value
  end
$function$;

comment on function public.canonical_marketplace_category(text) is
  'Maps legacy job/skill category names onto the unified skill-category list; unknown values pass through.';

grant execute on function public.canonical_marketplace_category(text) to anon, authenticated;

-- Record, then rewrite, existing values.
insert into public.marketplace_category_remap_log (table_name, column_name, row_key, old_value, new_value)
select 'jobs', 'category', job.id::text, job.category, public.canonical_marketplace_category(job.category)
from public.jobs as job
where job.category is distinct from public.canonical_marketplace_category(job.category);

insert into public.marketplace_category_remap_log (table_name, column_name, row_key, old_value, new_value)
select 'skills', 'category', skill.id::text, skill.category, public.canonical_marketplace_category(skill.category)
from public.skills as skill
where skill.category is distinct from public.canonical_marketplace_category(skill.category);

insert into public.marketplace_category_remap_log (table_name, column_name, row_key, old_value, new_value)
select 'freelancer_profiles', 'primary_category', freelancer.user_id::text, freelancer.primary_category,
  public.canonical_marketplace_category(freelancer.primary_category)
from public.freelancer_profiles as freelancer
where freelancer.primary_category is not null
  and freelancer.primary_category is distinct from public.canonical_marketplace_category(freelancer.primary_category);

insert into public.marketplace_category_remap_log (table_name, column_name, row_key, old_value, new_value)
select 'client_profiles', 'hiring_categories', client.user_id::text, client.hiring_categories::text,
  remapped.categories::text
from public.client_profiles as client
cross join lateral (
  select coalesce(array_agg(distinct public.canonical_marketplace_category(item)), '{}'::text[]) as categories
  from unnest(client.hiring_categories) as item
) as remapped
where exists (
  select 1 from unnest(client.hiring_categories) as item
  where item is distinct from public.canonical_marketplace_category(item)
);

-- Job rows carry guard triggers (ownership, moderation, abuse limits) that
-- assume an end-user session; a data-only category rewrite must not trip them.
alter table public.jobs disable trigger user;
update public.jobs
set category = public.canonical_marketplace_category(category)
where category is distinct from public.canonical_marketplace_category(category);
alter table public.jobs enable trigger user;

update public.skills
set category = public.canonical_marketplace_category(category)
where category is distinct from public.canonical_marketplace_category(category);

alter table public.freelancer_profiles disable trigger user;
update public.freelancer_profiles
set primary_category = public.canonical_marketplace_category(primary_category)
where primary_category is not null
  and primary_category is distinct from public.canonical_marketplace_category(primary_category);
alter table public.freelancer_profiles enable trigger user;

alter table public.client_profiles disable trigger user;
update public.client_profiles as client
set hiring_categories = remapped.categories
from (
  select profile.user_id,
    coalesce(array_agg(distinct public.canonical_marketplace_category(item)), '{}'::text[]) as categories
  from public.client_profiles as profile
  cross join lateral unnest(profile.hiring_categories) as item
  group by profile.user_id
) as remapped
where remapped.user_id = client.user_id
  and client.hiring_categories is distinct from remapped.categories
  and exists (
    select 1 from unnest(client.hiring_categories) as item
    where item is distinct from public.canonical_marketplace_category(item)
  );
alter table public.client_profiles enable trigger user;

-- Keep new writes on the unified list, whichever client version sends them.
create or replace function public.normalize_marketplace_category()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_table_name = 'jobs' or tg_table_name = 'skills' then
    new.category := public.canonical_marketplace_category(new.category);
  elsif tg_table_name = 'freelancer_profiles' then
    if new.primary_category is not null then
      new.primary_category := public.canonical_marketplace_category(new.primary_category);
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists jobs_normalize_category on public.jobs;
create trigger jobs_normalize_category
  before insert or update of category on public.jobs
  for each row execute function public.normalize_marketplace_category();

drop trigger if exists skills_normalize_category on public.skills;
create trigger skills_normalize_category
  before insert or update of category on public.skills
  for each row execute function public.normalize_marketplace_category();

drop trigger if exists freelancer_profiles_normalize_category on public.freelancer_profiles;
create trigger freelancer_profiles_normalize_category
  before insert or update of primary_category on public.freelancer_profiles
  for each row execute function public.normalize_marketplace_category();

-- Admin settings describe the same single list.
update public.platform_settings
set value = '["Admin & Support","Data Science","Design & Creative","Development & IT","Finance & Accounting","Healthcare","Sales & Marketing","Writing & Translation"]'::jsonb
where key in ('marketplace.job_categories', 'marketplace.skill_categories');

-- Feed ranking compares canonical categories on both sides.
create or replace function public.get_freelancer_job_feed(p_limit integer default 12)
returns setof public.jobs
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller_id uuid := public.current_active_user();
begin
  if caller_id is null or public.current_user_role() <> 'freelancer' then
    raise exception 'An active freelancer account is required' using errcode = '42501';
  end if;
  return query
  select job.*
  from public.jobs job
  left join public.freelancer_profiles freelancer on freelancer.user_id = caller_id
  where job.status = 'published'
    and job.visibility = 'public'
    and job.moderation_status = 'visible'
    and (not job.is_demo or public.viewer_sees_demo())
    and (job.application_deadline is null or job.application_deadline > now())
    and exists (
      select 1
      from public.job_skills matching_job_skill
      join public.freelancer_skills matching_freelancer_skill
        on matching_freelancer_skill.skill_id = matching_job_skill.skill_id
      where matching_job_skill.job_id = job.id
        and matching_freelancer_skill.freelancer_user_id = caller_id
    )
  order by
    (select count(*)
     from public.job_skills job_skill
     join public.freelancer_skills freelancer_skill
       on freelancer_skill.skill_id = job_skill.skill_id
     where job_skill.job_id = job.id
       and freelancer_skill.freelancer_user_id = caller_id) desc,
    (
      freelancer.primary_category is not null
      and public.canonical_marketplace_category(job.category)
        = public.canonical_marketplace_category(freelancer.primary_category)
    ) desc,
    job.published_at desc nulls last,
    job.id
  limit greatest(1, least(coalesce(p_limit, 12), 50));
end;
$function$;
