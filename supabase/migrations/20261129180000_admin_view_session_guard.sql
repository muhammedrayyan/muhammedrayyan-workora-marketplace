-- Read-only "view as" sessions cannot sign the member out of their devices.
--
-- The view session is a real Auth session for the member, so its token could
-- call the Auth API's logout with scope "global" (every session of the
-- member) or "others" (every session except the view). The database guards
-- never saw that: the Auth server deletes auth.sessions rows directly.
--
-- This statement-level trigger looks at what one Auth-server delete removed
-- while a view of that member is open:
--   * only the view session            -> allowed (the view ending)
--   * one member session, by its id    -> allowed (the member signing out on
--                                         one device; a view token can only
--                                         end its own session this way)
--   * the view session and others, with
--     member sessions left             -> allowed (the member chose "sign out
--                                         other devices", which ends the view)
--   * member sessions, view survives   -> refused (the view's "others")
--   * every session of the member      -> refused ("global": the caller cannot
--                                         be told apart, so the member waits
--                                         until the view ends, at most 30 min)
-- Deletes run by GoWorkora's own functions (suspension, closing a view) do
-- not come from the Auth server's database role and are not affected.
--
-- Re-runnable.

create or replace function public.block_session_sweep_during_admin_view()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  view_row record;
  removed integer;
  view_removed boolean;
  sessions_left integer;
begin
  if session_user <> 'supabase_auth_admin' then
    return null;
  end if;
  for view_row in
    select view_session.target_user_id, view_session.auth_session_id
    from public.admin_view_sessions view_session
    where view_session.ended_at is null
      and view_session.expires_at > now()
      and view_session.target_user_id in (select gone.user_id from old_sessions gone)
  loop
    select count(*) filter (where gone.id is distinct from view_row.auth_session_id),
           bool_or(gone.id = view_row.auth_session_id)
      into removed, view_removed
    from old_sessions gone
    where gone.user_id = view_row.target_user_id;
    continue when removed = 0;
    if coalesce(view_removed, false) then
      select count(*) into sessions_left from auth.sessions where user_id = view_row.target_user_id;
      continue when sessions_left > 0;
    elsif removed = 1 and current_query() !~* 'user_id' then
      continue;
    end if;
    raise exception 'Devices cannot be signed out while an administrator is viewing this account.'
      using errcode = '42501', hint = 'workora_view_only';
  end loop;
  return null;
end;
$$;

revoke all on function public.block_session_sweep_during_admin_view() from public, anon, authenticated;

drop trigger if exists block_session_sweep_during_admin_view on auth.sessions;
create trigger block_session_sweep_during_admin_view
after delete on auth.sessions
referencing old table as old_sessions
for each statement execute function public.block_session_sweep_during_admin_view();
