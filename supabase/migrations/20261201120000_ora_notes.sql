-- Ask Ora long-term memory: notes a client asks Ora to keep ("remember that
-- Felix is my go-to designer"). Ora also remembers earlier chats, but that
-- comes from ora_conversations.state, so deleting a chat forgets it.
--
-- Only the ask-ora function (service role) writes notes, and only when the
-- client's own message asked to remember something. A client can read and
-- delete their own notes; nobody else can see them, including admins in a
-- view-as session. At most 50 notes per client: the oldest goes first.

create table if not exists public.ora_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 3 and 300),
  conversation_id uuid references public.ora_conversations (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists ora_notes_user_created_idx on public.ora_notes (user_id, created_at desc);

alter table public.ora_notes enable row level security;
revoke all on public.ora_notes from public, anon, authenticated;
grant select, delete on public.ora_notes to authenticated;
grant all on public.ora_notes to service_role;

drop policy if exists ora_notes_select_owner on public.ora_notes;
create policy ora_notes_select_owner on public.ora_notes for select to authenticated
using (user_id = (select auth.uid()) and (select public.current_active_user()) is not null
  and not (select public.is_admin_view_session()));

drop policy if exists ora_notes_delete_owner on public.ora_notes;
create policy ora_notes_delete_owner on public.ora_notes for delete to authenticated
using (user_id = (select auth.uid()) and (select public.current_active_user()) is not null
  and not (select public.is_admin_view_session()));

drop trigger if exists zz_guard_admin_view_session on public.ora_notes;
create trigger zz_guard_admin_view_session after insert or update or delete on public.ora_notes
for each row execute function public.guard_admin_view_session_writes();

-- Keep the newest 50 notes per client.
create or replace function public.ora_notes_keep_newest()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.ora_notes
  where user_id = new.user_id
    and id in (
      select id from public.ora_notes where user_id = new.user_id
      order by created_at desc, id desc offset 50
    );
  return null;
end;
$$;

revoke all on function public.ora_notes_keep_newest() from public, anon, authenticated;

drop trigger if exists ora_notes_keep_newest on public.ora_notes;
create trigger ora_notes_keep_newest after insert on public.ora_notes
for each row execute function public.ora_notes_keep_newest();
