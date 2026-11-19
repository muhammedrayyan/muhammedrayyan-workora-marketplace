-- Remove TRUNCATE, TRIGGER and REFERENCES from the browser API roles.
--
-- Supabase's default privileges grant ALL on new public tables to anon and
-- authenticated. Tables whose migrations never issued an explicit
-- revoke/grant (work_diary_entries, support_requests, notification queues,
-- dispute evidence, ...) therefore still carried TRUNCATE, TRIGGER and
-- REFERENCES for both roles. None of these are used by PostgREST, and
-- TRUNCATE in particular is not subject to row-level security, so any SQL path
-- running as an API role could empty a table wholesale.
--
-- SELECT/INSERT/UPDATE/DELETE grants are left as they are (they remain RLS
-- constrained); service_role and postgres are unaffected.

revoke truncate, trigger, references
  on all tables in schema public
  from anon, authenticated;

-- Future tables created by migrations (run as postgres) no longer receive
-- these privileges by default. Tables created by supabase_admin keep the
-- platform defaults, which postgres cannot alter.
alter default privileges for role postgres in schema public
  revoke truncate, trigger, references on tables from anon, authenticated;

-- work_diary_entries was only ever meant for authenticated participants
-- (20260730120000_freelancer_workspace_reports granted DML to authenticated
-- and service_role only), so the inherited anonymous grant is removed too.
revoke all on table public.work_diary_entries from anon;
