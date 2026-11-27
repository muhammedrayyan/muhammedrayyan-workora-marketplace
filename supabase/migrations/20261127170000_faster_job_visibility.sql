-- Public job listings slowed down under load: the jobs select policy calls
-- can_view_job for every row, and for a signed-out visitor each hidden row
-- (demo or private jobs) ran the invitation, company-membership and admin
-- checks, which can never succeed without a signed-in user. Those branches
-- now only run when there is one. Who can see what is unchanged.

create or replace function public.can_view_job(p_job_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.jobs as job
    where job.id = p_job_id
      and (
        (
          job.status = 'published'
          and job.visibility = 'public'
          and job.moderation_status = 'visible'
          and (not job.is_demo or public.viewer_sees_demo())
        )
        or (
          auth.uid() is not null
          and (
            public.has_active_job_invitation(job.id)
            or exists (
              select 1
              from public.proposals as proposal
              where proposal.job_id = job.id
                and proposal.freelancer_user_id = auth.uid()
            )
            or public.can_view_company_job(job.id)
            or public.is_admin()
          )
        )
      )
  )
$$;
