-- Job post display options.
--
-- A client can choose whether the job post shows its engagement type (fixed
-- or hourly) and its budget or rate range. Both default to shown, so every
-- existing job looks the same as before. The values are still stored and
-- used for proposals, offers and AI suggestions; only the job post wording
-- changes. Clients already update their own jobs directly (jobs_update_manager),
-- so no new function is needed.
--
-- Re-runnable: every statement is idempotent.

alter table public.jobs add column if not exists show_engagement boolean not null default true;
alter table public.jobs add column if not exists show_budget boolean not null default true;

comment on column public.jobs.show_engagement is 'When false, the job post hides whether the job is fixed price or hourly.';
comment on column public.jobs.show_budget is 'When false, the job post hides the budget or hourly rate range.';
