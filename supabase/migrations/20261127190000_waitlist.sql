-- Waitlist for invite-only sign-ups.
--
-- While new accounts are by invitation only, visitors can leave an email
-- address and say whether they want to hire or work. join_waitlist is the
-- only way in (anon and authenticated): it trims and validates the email,
-- silently drops bot submissions (honeypot), answers the same whether or not
-- the address is already listed (so it reveals nothing), and caps the whole
-- list at 500 new entries a day. Nobody but administrators with
-- founding.read can read the list; founding.manage moves an entry through
-- waiting -> invited -> closed, with the change in the audit history.
-- Administrators following up are notified in one batched email.
--
-- Re-runnable: every statement is idempotent.

create table if not exists public.waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (length(email) between 3 and 254),
  role_interest text not null check (role_interest in ('client', 'freelancer', 'not_sure')),
  source text not null default 'signup' check (source in ('signup', 'other')),
  status text not null default 'waiting' check (status in ('waiting', 'invited', 'closed')),
  admin_note text check (admin_note is null or length(admin_note) <= 2000),
  status_changed_at timestamptz,
  status_changed_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists waitlist_entries_status_created_idx on public.waitlist_entries (status, created_at desc);

alter table public.waitlist_entries enable row level security;
alter table public.waitlist_entries force row level security;
revoke all on public.waitlist_entries from public, anon, authenticated;

drop trigger if exists zz_guard_admin_view_session on public.waitlist_entries;
create trigger zz_guard_admin_view_session before insert or update or delete on public.waitlist_entries
  for each row execute function public.guard_admin_view_session_writes();

create or replace function public.join_waitlist(
  p_email text,
  p_role_interest text default 'not_sure',
  p_website text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_email text := lower(public.founding_clean_text(p_email));
  clean_role text := lower(coalesce(public.founding_clean_text(p_role_interest), 'not_sure'));
  new_id uuid;
begin
  -- Bots fill the hidden "website" field. Pretend it worked and store nothing.
  if public.founding_clean_text(p_website) is not null then
    return jsonb_build_object('received', true);
  end if;
  if clean_email is null or length(clean_email) > 254
    or clean_email !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$' then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;
  if clean_role not in ('client', 'freelancer', 'not_sure') then clean_role := 'not_sure'; end if;

  perform pg_advisory_xact_lock(hashtextextended('waitlist', 0));
  -- Already listed: same answer as a new entry, so the form reveals nothing.
  if exists (select 1 from public.waitlist_entries where email = clean_email) then
    return jsonb_build_object('received', true);
  end if;
  if (select count(*) from public.waitlist_entries where created_at > now() - interval '24 hours') >= 500 then
    raise exception 'We''re receiving a lot of interest right now. Please try again tomorrow.' using errcode = 'P0001';
  end if;

  insert into public.waitlist_entries (email, role_interest)
  values (clean_email, clean_role)
  returning id into new_id;

  -- One batched email to the administrators who follow up; no visitor text.
  begin
    if (select count(*) from public.waitlist_entries where created_at > now() - interval '1 hour') <= 50 then
      insert into public.notifications (user_id, notification_type, title, body, action_url, data, dedupe_key)
      select distinct membership.user_id, 'waitlist_joined', 'New waitlist sign-up',
        'Someone joined the waitlist as ' || case clean_role when 'client' then 'a client' when 'freelancer' then 'a freelancer' else 'not sure yet' end || '.',
        '#admin/waitlist', jsonb_build_object('waitlist_entry_id', new_id, 'email_group', 'waitlist'),
        'waitlist:' || new_id::text
      from public.admin_memberships membership
      join public.admin_role_permissions allowed on allowed.role_key = membership.role_key and allowed.permission_key = 'founding.read'
      join public.profiles profile on profile.id = membership.user_id and profile.account_status = 'active'
      where membership.status = 'active'
      on conflict do nothing;
    end if;
  exception when insufficient_privilege then null;
  end;

  return jsonb_build_object('received', true);
end;
$$;

revoke all on function public.join_waitlist(text, text, text) from public, anon, authenticated;
grant execute on function public.join_waitlist(text, text, text) to anon, authenticated;

create or replace function public.admin_waitlist(
  p_status text default null,
  p_query text default null,
  p_limit integer default 30,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  safe_status text := nullif(lower(trim(coalesce(p_status, ''))), '');
  safe_query text := nullif(left(trim(coalesce(p_query, '')), 120), '');
  safe_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  safe_offset integer := greatest(coalesce(p_offset, 0), 0);
  result jsonb;
begin
  perform public.require_admin_permission('founding.read');
  if safe_status is not null and safe_status not in ('waiting', 'invited', 'closed') then safe_status := null; end if;
  with filtered as (
    select entry.* from public.waitlist_entries entry
    where (safe_status is null or entry.status = safe_status)
      and (safe_query is null or entry.email ilike '%' || safe_query || '%')
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'counts', (select jsonb_build_object(
      'waiting', count(*) filter (where status = 'waiting'),
      'invited', count(*) filter (where status = 'invited'),
      'closed', count(*) filter (where status = 'closed'),
      'client', count(*) filter (where role_interest = 'client'),
      'freelancer', count(*) filter (where role_interest = 'freelancer')) from public.waitlist_entries),
    'can_manage', public.admin_has_permission('founding.manage'),
    'rows', coalesce((select jsonb_agg(to_jsonb(page) order by page.created_at desc) from (
      select id, email, role_interest, source, status, admin_note, status_changed_at, created_at
      from filtered order by created_at desc limit safe_limit offset safe_offset
    ) page), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

create or replace function public.admin_set_waitlist_status(p_entry_id uuid, p_status text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_status text := lower(trim(coalesce(p_status, '')));
  clean_note text := public.founding_clean_text(p_note, true);
  existing public.waitlist_entries%rowtype;
begin
  perform public.require_admin_permission('founding.manage', true);
  if next_status not in ('waiting', 'invited', 'closed') then
    raise exception 'Choose waiting, invited or closed.' using errcode = '22023';
  end if;
  if clean_note is not null and length(clean_note) > 2000 then
    raise exception 'Keep the note under 2,000 characters.' using errcode = '22023';
  end if;
  select * into existing from public.waitlist_entries where id = p_entry_id for update;
  if not found then raise exception 'Waitlist entry not found' using errcode = 'P0002'; end if;
  update public.waitlist_entries
  set status = next_status,
    admin_note = coalesce(clean_note, admin_note),
    status_changed_at = case when status <> next_status then now() else status_changed_at end,
    status_changed_by_user_id = case when status <> next_status then auth.uid() else status_changed_by_user_id end,
    updated_at = now()
  where id = p_entry_id;
  perform public.append_admin_action(
    'founding.waitlist_status', 'waitlist_entries', p_entry_id, null,
    'Waitlist entry marked ' || next_status,
    jsonb_build_object('status', existing.status), jsonb_build_object('status', next_status),
    '{}'::jsonb
  );
  return jsonb_build_object('id', p_entry_id, 'status', next_status);
end;
$$;

revoke all on function public.admin_waitlist(text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_set_waitlist_status(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_waitlist(text, text, integer, integer) to authenticated;
grant execute on function public.admin_set_waitlist_status(uuid, text, text) to authenticated;
