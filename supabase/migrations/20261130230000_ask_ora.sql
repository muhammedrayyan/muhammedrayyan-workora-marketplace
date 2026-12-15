-- Ask Ora: a private account assistant for clients.
--
-- A signed-in client chats with Ora about their own account (tasks,
-- applicants, contracts, milestones, to-dos, payments, messages) and asks it
-- to do things. The ask-ora edge function answers; it reads the client's data
-- with the client's own token, so row level security decides what Ora can
-- see, exactly as on the web pages.
--
-- ora_conversations / ora_messages hold each client's chats. ora_actions holds
-- the actions Ora prepared that need the client's explicit confirmation
-- (anything that moves money, and irreversible changes): Ora only ever
-- creates a pending row; a separate confirm request from the owner runs it,
-- once, within 15 minutes.
--
-- Privacy: only the owner can read their rows (and delete a conversation,
-- which removes its messages and actions). There is NO administrator read
-- policy: administrators see usage counts in ai_requests (feature
-- 'ask_ora'), never the text of a chat. An administrator's read-only "view as
-- user" session can neither read nor delete these rows. Every write goes
-- through the edge function (service role).
--
-- Cleanup: conversations untouched for 180 days are deleted, and pending
-- actions past their deadline are marked expired, by a daily pg_cron job
-- (scheduled only where pg_cron is installed, like the other housekeeping).
--
-- Re-runnable: every statement is idempotent.

-- ---------------------------------------------------------------------------
-- Feature flag (seeded on; an administrator's later choice is kept).
-- ---------------------------------------------------------------------------
insert into public.feature_flags (flag_key, description, enabled, client_visible)
values ('ask_ora', 'Ask Ora: the private account assistant for clients. Answers questions about the client''s own tasks, contracts and payments and runs actions; anything that moves money needs the client''s confirmation. Off hides the panel and the assistant refuses new requests.', true, true)
on conflict (flag_key) do nothing;

-- ---------------------------------------------------------------------------
-- AI request log features (shared list, kept identical across builders).
-- ---------------------------------------------------------------------------
do $$
begin
  alter table public.ai_requests drop constraint if exists ai_requests_feature_check;
  alter table public.ai_requests add constraint ai_requests_feature_check
    check (feature in ('contract_plan','job_brief','progress_update','delivery_check','proposal_review','hiring_assistant','talent_match','criteria_suggest','scope_check','dispute_summary','ask_ora'));
end $$;

-- ---------------------------------------------------------------------------
-- Tables.
-- ---------------------------------------------------------------------------
create table if not exists public.ora_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New chat' check (length(title) between 1 and 160),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ora_conversations_user_idx on public.ora_conversations (user_id, updated_at desc);
create index if not exists ora_conversations_updated_idx on public.ora_conversations (updated_at);

create table if not exists public.ora_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ora_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null default '' check (length(content) <= 8000),
  cards jsonb not null default '[]'::jsonb check (jsonb_typeof(cards) = 'array' and pg_column_size(cards) <= 65536),
  source text check (source is null or source in ('ai', 'rules')),
  created_at timestamptz not null default now()
);
create index if not exists ora_messages_conversation_idx on public.ora_messages (conversation_id, created_at);
create index if not exists ora_messages_user_day_idx on public.ora_messages (user_id, created_at desc) where role = 'user';

create table if not exists public.ora_actions (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ora_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind ~ '^[a-z_]{3,40}$'),
  summary text not null check (length(summary) between 1 and 500),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 16384),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'done', 'failed', 'cancelled', 'expired')),
  result jsonb check (result is null or (jsonb_typeof(result) = 'object' and pg_column_size(result) <= 16384)),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists ora_actions_conversation_idx on public.ora_actions (conversation_id, created_at);
create index if not exists ora_actions_user_status_idx on public.ora_actions (user_id, status, expires_at);

-- ---------------------------------------------------------------------------
-- Row level security: owner-only read and delete, never in a view-as session.
-- ---------------------------------------------------------------------------
alter table public.ora_conversations enable row level security;
alter table public.ora_conversations force row level security;
alter table public.ora_messages enable row level security;
alter table public.ora_messages force row level security;
alter table public.ora_actions enable row level security;
alter table public.ora_actions force row level security;

revoke all on public.ora_conversations from public, anon, authenticated;
revoke all on public.ora_messages from public, anon, authenticated;
revoke all on public.ora_actions from public, anon, authenticated;
grant select, delete on public.ora_conversations to authenticated;
grant select on public.ora_messages to authenticated;
grant select on public.ora_actions to authenticated;
grant all on public.ora_conversations to service_role;
grant all on public.ora_messages to service_role;
grant all on public.ora_actions to service_role;

drop policy if exists ora_conversations_select_owner on public.ora_conversations;
create policy ora_conversations_select_owner on public.ora_conversations for select to authenticated
using (user_id = (select auth.uid()) and (select public.current_active_user()) is not null
  and not (select public.is_admin_view_session()));

drop policy if exists ora_conversations_delete_owner on public.ora_conversations;
create policy ora_conversations_delete_owner on public.ora_conversations for delete to authenticated
using (user_id = (select auth.uid()) and (select public.current_active_user()) is not null
  and not (select public.is_admin_view_session()));

drop policy if exists ora_messages_select_owner on public.ora_messages;
create policy ora_messages_select_owner on public.ora_messages for select to authenticated
using (user_id = (select auth.uid()) and (select public.current_active_user()) is not null
  and not (select public.is_admin_view_session()));

drop policy if exists ora_actions_select_owner on public.ora_actions;
create policy ora_actions_select_owner on public.ora_actions for select to authenticated
using (user_id = (select auth.uid()) and (select public.current_active_user()) is not null
  and not (select public.is_admin_view_session()));

-- Admin "view as user" sessions must not change data here either (the
-- cascade from a conversation delete reaches messages and actions too).
drop trigger if exists zz_guard_admin_view_session on public.ora_conversations;
create trigger zz_guard_admin_view_session after insert or update or delete on public.ora_conversations
for each row execute function public.guard_admin_view_session_writes();
drop trigger if exists zz_guard_admin_view_session on public.ora_messages;
create trigger zz_guard_admin_view_session after insert or update or delete on public.ora_messages
for each row execute function public.guard_admin_view_session_writes();
drop trigger if exists zz_guard_admin_view_session on public.ora_actions;
create trigger zz_guard_admin_view_session after insert or update or delete on public.ora_actions
for each row execute function public.guard_admin_view_session_writes();

-- ---------------------------------------------------------------------------
-- Claiming a pending action. One conditional update moves it from pending to
-- confirmed, so two confirm requests cannot both run it. Only the edge
-- function (service role) calls this, always with the caller's own user id.
-- ---------------------------------------------------------------------------
create or replace function public.claim_ora_action(p_action_id uuid, p_user_id uuid)
returns public.ora_actions
language plpgsql
security definer
set search_path = ''
as $$
declare
  claimed public.ora_actions%rowtype;
begin
  update public.ora_actions
  set status = 'expired', decided_at = now()
  where id = p_action_id and user_id = p_user_id and status = 'pending' and expires_at <= now();

  update public.ora_actions
  set status = 'confirmed', decided_at = now()
  where id = p_action_id and user_id = p_user_id and status = 'pending' and expires_at > now()
  returning * into claimed;
  return claimed;
end;
$$;

revoke all on function public.claim_ora_action(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_ora_action(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Housekeeping: delete chats untouched for 180 days, expire stale actions.
-- ---------------------------------------------------------------------------
create or replace function public.ora_housekeeping()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
  expired integer;
begin
  delete from public.ora_conversations where updated_at < now() - interval '180 days';
  get diagnostics removed = row_count;
  update public.ora_actions set status = 'expired', decided_at = now()
  where status = 'pending' and expires_at <= now();
  get diagnostics expired = row_count;
  return jsonb_build_object('conversations_removed', removed, 'actions_expired', expired);
end;
$$;

revoke all on function public.ora_housekeeping() from public, anon, authenticated;
grant execute on function public.ora_housekeeping() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'goworkora-ora-housekeeping') then
      perform cron.unschedule('goworkora-ora-housekeeping');
    end if;
    perform cron.schedule('goworkora-ora-housekeeping', '17 3 * * *', 'select public.ora_housekeeping()');
  end if;
end;
$$;

comment on table public.ora_conversations is 'Ask Ora chats. Owner-only (no admin read, no view-as read); written by the ask-ora function. Deleted after 180 days without activity.';
comment on table public.ora_messages is 'Messages in Ask Ora chats: client prompts and Ora replies with typed cards. Owner-only.';
comment on table public.ora_actions is 'Actions Ora prepared that need the client''s confirmation (finance and irreversible). Pending for 15 minutes; run once through claim_ora_action by the ask-ora function.';
