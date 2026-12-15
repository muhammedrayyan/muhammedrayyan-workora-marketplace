-- Timesheets (formerly "work diary") for hourly contracts.
--
-- 1. contract_timesheet_settings: one row per hourly contract.
--    - edits_locked: the client can stop the freelancer adding, editing or
--      deleting manual time. Time recorded by the GoWorkora desktop tracker
--      is not affected (it arrives through the tracker, not by hand).
--    - capture_mode: what the desktop tracker captures while the freelancer
--      tracks time: off, the active screen, all displays, or all displays
--      plus a webcam photo. The client chooses it.
--    - webcam_consent: the webcam is only ever used when the freelancer has
--      also agreed, so the effective mode never includes the webcam without
--      consent. Both choices are written through functions and logged in
--      the contract history.
-- 2. work_diary_entries gains source ('manual' or 'tracker'), and an edited
--    marker: the first edit keeps the original minutes so the client can see
--    what changed. Tracked entries can be deleted but not re-timed.
-- 3. tracker_snapshots + the private tracker-snapshots bucket hold the
--    tracker's screenshots/webcam photos, readable only by the contract's
--    two parties (and administrators).
--
-- Re-runnable: every statement is idempotent.

create table if not exists public.contract_timesheet_settings (
  contract_id uuid primary key references public.contracts(id) on delete cascade,
  edits_locked boolean not null default false,
  capture_mode text not null default 'active_screen'
    check (capture_mode in ('off', 'active_screen', 'all_displays', 'all_displays_webcam')),
  webcam_consent boolean not null default false,
  webcam_consent_at timestamptz,
  updated_by_user_id uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.contract_timesheet_settings enable row level security;
alter table public.contract_timesheet_settings force row level security;
revoke all on public.contract_timesheet_settings from public, anon, authenticated;
grant select on public.contract_timesheet_settings to authenticated;

drop policy if exists timesheet_settings_select_parties on public.contract_timesheet_settings;
create policy timesheet_settings_select_parties on public.contract_timesheet_settings for select to authenticated
using (
  public.is_admin() or exists (
    select 1 from public.contracts contract
    where contract.id = contract_timesheet_settings.contract_id
      and public.current_active_user() in (contract.client_user_id, contract.freelancer_user_id)
  )
);

-- Settings as the tracker and the pages should apply them: no webcam without consent.
create or replace function public.contract_timesheet_rules(p_contract_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  contract_record public.contracts%rowtype;
  settings public.contract_timesheet_settings%rowtype;
begin
  select * into contract_record from public.contracts where id = p_contract_id;
  if not found or (not public.is_admin() and caller_id is distinct from contract_record.client_user_id and caller_id is distinct from contract_record.freelancer_user_id) then
    raise exception 'Contract not found' using errcode = 'P0002';
  end if;
  select * into settings from public.contract_timesheet_settings where contract_id = p_contract_id;
  return jsonb_build_object(
    'contract_id', p_contract_id,
    'edits_locked', coalesce(settings.edits_locked, false),
    'capture_mode', coalesce(settings.capture_mode, 'active_screen'),
    'webcam_consent', coalesce(settings.webcam_consent, false),
    'effective_capture_mode', case
      when coalesce(settings.capture_mode, 'active_screen') = 'all_displays_webcam' and not coalesce(settings.webcam_consent, false) then 'all_displays'
      else coalesce(settings.capture_mode, 'active_screen') end,
    'updated_at', settings.updated_at
  );
end;
$$;

-- The client (or an administrator) locks editing and chooses what the tracker captures.
create or replace function public.set_contract_timesheet_settings(
  p_contract_id uuid,
  p_edits_locked boolean default null,
  p_capture_mode text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  contract_record public.contracts%rowtype;
  previous public.contract_timesheet_settings%rowtype;
  next_mode text := nullif(lower(trim(coalesce(p_capture_mode, ''))), '');
begin
  if caller_id is null then raise exception 'An active verified account is required' using errcode = '42501'; end if;
  select * into contract_record from public.contracts where id = p_contract_id for update;
  if not found then raise exception 'Contract not found' using errcode = 'P0002'; end if;
  -- Administrators use admin_set_timesheet_settings, which checks a permission and is audited.
  if caller_id <> contract_record.client_user_id then
    raise exception 'Only the client can change timesheet settings' using errcode = '42501';
  end if;
  if contract_record.contract_type <> 'hourly' then
    raise exception 'Timesheets apply to hourly contracts only' using errcode = '23514';
  end if;
  if next_mode is not null and next_mode not in ('off', 'active_screen', 'all_displays', 'all_displays_webcam') then
    raise exception 'Choose off, active screen, all displays, or all displays with webcam' using errcode = '22023';
  end if;

  select * into previous from public.contract_timesheet_settings where contract_id = p_contract_id;
  insert into public.contract_timesheet_settings (contract_id, edits_locked, capture_mode, updated_by_user_id, updated_at)
  values (p_contract_id, coalesce(p_edits_locked, false), coalesce(next_mode, 'active_screen'), caller_id, now())
  on conflict (contract_id) do update
    set edits_locked = coalesce(p_edits_locked, public.contract_timesheet_settings.edits_locked),
        capture_mode = coalesce(next_mode, public.contract_timesheet_settings.capture_mode),
        updated_by_user_id = caller_id,
        updated_at = now();

  if p_edits_locked is not null and p_edits_locked is distinct from coalesce(previous.edits_locked, false) then
    insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
    values (p_contract_id, caller_id, case when p_edits_locked then 'timesheet_locked' else 'timesheet_unlocked' end, '{}'::jsonb);
    insert into public.notifications (user_id, notification_type, title, body, action_url, data)
    values (contract_record.freelancer_user_id, 'contract_timesheet_lock',
      case when p_edits_locked then 'Timesheet editing locked' else 'Timesheet editing unlocked' end,
      case when p_edits_locked then 'The client locked manual time for ' else 'You can add and edit manual time again for ' end || contract_record.title || '.',
      '#contracts/' || p_contract_id::text, jsonb_build_object('contract_id', p_contract_id));
  end if;
  if next_mode is not null and next_mode is distinct from coalesce(previous.capture_mode, 'active_screen') then
    insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
    values (p_contract_id, caller_id, 'tracker_capture_changed', jsonb_build_object('capture_mode', next_mode, 'reason', replace(next_mode, '_', ' ')));
  end if;
  return public.contract_timesheet_rules(p_contract_id);
end;
$$;

-- Only the freelancer can agree to webcam photos, and can withdraw at any time.
create or replace function public.set_timesheet_webcam_consent(p_contract_id uuid, p_consent boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  contract_record public.contracts%rowtype;
begin
  select * into contract_record from public.contracts where id = p_contract_id;
  if not found then raise exception 'Contract not found' using errcode = 'P0002'; end if;
  if caller_id is null or caller_id <> contract_record.freelancer_user_id then
    raise exception 'Only the freelancer can give or withdraw webcam consent' using errcode = '42501';
  end if;
  insert into public.contract_timesheet_settings (contract_id, webcam_consent, webcam_consent_at, updated_by_user_id, updated_at)
  values (p_contract_id, coalesce(p_consent, false), case when p_consent then now() end, caller_id, now())
  on conflict (contract_id) do update
    set webcam_consent = coalesce(p_consent, false),
        webcam_consent_at = case when p_consent then now() else null end,
        updated_by_user_id = caller_id,
        updated_at = now();
  insert into public.contract_events (contract_id, actor_user_id, event_type, metadata)
  values (p_contract_id, caller_id, case when p_consent then 'webcam_consent_given' else 'webcam_consent_withdrawn' end, '{}'::jsonb);
  return public.contract_timesheet_rules(p_contract_id);
end;
$$;

revoke all on function public.contract_timesheet_rules(uuid) from public, anon, authenticated;
revoke all on function public.set_contract_timesheet_settings(uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.set_timesheet_webcam_consent(uuid, boolean) from public, anon, authenticated;
grant execute on function public.contract_timesheet_rules(uuid) to authenticated;
grant execute on function public.set_contract_timesheet_settings(uuid, boolean, text) to authenticated;
grant execute on function public.set_timesheet_webcam_consent(uuid, boolean) to authenticated;

-- Entries: where the time came from, and whether it was edited.
alter table public.work_diary_entries add column if not exists source text not null default 'manual';
alter table public.work_diary_entries add column if not exists original_minutes integer;
alter table public.work_diary_entries add column if not exists edited_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'work_diary_entries_source_check') then
    alter table public.work_diary_entries add constraint work_diary_entries_source_check check (source in ('manual', 'tracker'));
  end if;
end $$;

-- Runs before guard_work_diary_entry (triggers fire in name order).
create or replace function public.guard_timesheet_edits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_contract uuid;
  locked boolean;
begin
  if public.is_admin() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then target_contract := old.contract_id; else target_contract := new.contract_id; end if;
  select settings.edits_locked into locked
  from public.contract_timesheet_settings settings where settings.contract_id = target_contract;
  locked := coalesce(locked, false);

  if tg_op = 'INSERT' then
    -- Tracked time arrives through the desktop tracker's own path, never by hand.
    if new.source <> 'manual' then
      raise exception 'Tracked time is recorded by the GoWorkora tracker' using errcode = '42501';
    end if;
    if locked then
      raise exception 'The client has locked timesheet editing for this contract' using errcode = '42501';
    end if;
    new.original_minutes := null;
    new.edited_at := null;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.source is distinct from old.source then
      raise exception 'Where time came from cannot be changed' using errcode = '42501';
    end if;
    if locked then
      raise exception 'The client has locked timesheet editing for this contract' using errcode = '42501';
    end if;
    if old.source = 'tracker' and new.minutes is distinct from old.minutes then
      raise exception 'Tracked time cannot be re-timed; delete it instead' using errcode = '42501';
    end if;
    if new.minutes is distinct from old.minutes or new.work_date is distinct from old.work_date or new.memo is distinct from old.memo then
      new.original_minutes := coalesce(old.original_minutes, old.minutes);
      new.edited_at := now();
    else
      new.original_minutes := old.original_minutes;
      new.edited_at := old.edited_at;
    end if;
    return new;
  end if;

  -- DELETE
  if locked and old.source = 'manual' then
    raise exception 'The client has locked timesheet editing for this contract' using errcode = '42501';
  end if;
  return old;
end;
$$;

drop trigger if exists guard_timesheet_edits on public.work_diary_entries;
create trigger guard_timesheet_edits before insert or update or delete on public.work_diary_entries
  for each row execute function public.guard_timesheet_edits();

-- Tracker captures (screens and, with consent, webcam photos).
create table if not exists public.tracker_snapshots (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  freelancer_user_id uuid not null references auth.users(id) on delete cascade,
  captured_at timestamptz not null,
  kind text not null check (kind in ('screen', 'webcam')),
  display_index smallint not null default 0 check (display_index between 0 and 15),
  file_path text not null unique check (length(file_path) between 10 and 400),
  activity_percent smallint check (activity_percent between 0 and 100),
  created_at timestamptz not null default now()
);
create index if not exists tracker_snapshots_contract_time_idx on public.tracker_snapshots (contract_id, captured_at desc);

alter table public.tracker_snapshots enable row level security;
alter table public.tracker_snapshots force row level security;
revoke all on public.tracker_snapshots from public, anon, authenticated;
grant select, insert on public.tracker_snapshots to authenticated;

drop policy if exists tracker_snapshots_select_parties on public.tracker_snapshots;
create policy tracker_snapshots_select_parties on public.tracker_snapshots for select to authenticated
using (
  public.is_admin() or exists (
    select 1 from public.contracts contract
    where contract.id = tracker_snapshots.contract_id
      and public.current_active_user() in (contract.client_user_id, contract.freelancer_user_id)
  )
);

drop policy if exists tracker_snapshots_insert_freelancer on public.tracker_snapshots;
create policy tracker_snapshots_insert_freelancer on public.tracker_snapshots for insert to authenticated
with check (
  freelancer_user_id = public.current_active_user()
  and split_part(file_path, '/', 1) = contract_id::text
  and split_part(file_path, '/', 2) = freelancer_user_id::text
  and captured_at <= now() + interval '5 minutes'
  and exists (
    select 1 from public.contracts contract
    where contract.id = tracker_snapshots.contract_id
      and contract.freelancer_user_id = public.current_active_user()
      and contract.contract_type = 'hourly'
      and contract.status = 'active'
  )
  and (public.contract_timesheet_rules(contract_id)->>'effective_capture_mode') <> 'off'
  and (kind = 'screen' or (public.contract_timesheet_rules(contract_id)->>'effective_capture_mode') = 'all_displays_webcam')
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tracker-snapshots', 'tracker-snapshots', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists workora_tracker_snapshots_select on storage.objects;
create policy workora_tracker_snapshots_select on storage.objects for select to authenticated
using (
  bucket_id = 'tracker-snapshots'
  and exists (
    select 1 from public.contracts contract
    where contract.id::text = split_part(name, '/', 1)
      and (contract.client_user_id = auth.uid() or contract.freelancer_user_id = auth.uid() or public.is_admin())
  )
);

drop policy if exists workora_tracker_snapshots_insert on storage.objects;
create policy workora_tracker_snapshots_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'tracker-snapshots'
  and split_part(name, '/', 2) = auth.uid()::text
  and lower(storage.extension(name)) in ('png', 'jpg', 'jpeg', 'webp')
  and exists (
    select 1 from public.contracts contract
    where contract.id::text = split_part(name, '/', 1)
      and contract.freelancer_user_id = auth.uid()
      and contract.contract_type = 'hourly'
      and contract.status = 'active'
  )
);

comment on table public.contract_timesheet_settings is 'Per hourly contract: client lock on manual time edits, desktop tracker capture mode, and the freelancer''s webcam consent.';
comment on table public.tracker_snapshots is 'Screenshots and (with consent) webcam photos captured by the GoWorkora desktop tracker.';
