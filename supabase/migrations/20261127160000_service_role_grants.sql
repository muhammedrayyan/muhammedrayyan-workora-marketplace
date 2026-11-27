-- Server-side code (Edge Functions, workers, operator scripts) uses the
-- service role. Hosted Supabase no longer grants API roles access to new
-- tables and functions by default: tables made by postgres gave service_role
-- only maintenance rights, and functions reached it through the PUBLIC grant,
-- which 20261127110000 revokes. Locally the CLI still grants everything, so
-- the gap only showed in production (the AI planner could not read
-- ai_requests).
--
-- service_role bypasses row-level security and is never exposed to browsers,
-- so it gets full access to the public schema, now and for future objects.
-- anon and authenticated grants are unchanged.

grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select, update on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

alter default privileges for role postgres in schema public
  grant select, insert, update, delete on tables to service_role;
alter default privileges for role postgres in schema public
  grant usage, select, update on sequences to service_role;
alter default privileges for role postgres in schema public
  grant execute on functions to service_role;
