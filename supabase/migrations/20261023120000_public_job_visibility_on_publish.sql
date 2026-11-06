-- Publish client job posts to the freelancer marketplace by default.
-- Drafts may retain their chosen visibility, but every new publication is public.

create or replace function public.enforce_public_job_visibility_on_publish()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published' then
    new.visibility := 'public';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_public_job_visibility_on_publish()
  from public, anon, authenticated;

drop trigger if exists jobs_public_visibility_on_publish on public.jobs;
create trigger jobs_public_visibility_on_publish
before insert or update of status, visibility on public.jobs
for each row
execute function public.enforce_public_job_visibility_on_publish();

comment on function public.enforce_public_job_visibility_on_publish()
is 'Ensures newly published jobs are public and available on the freelancer marketplace.';
