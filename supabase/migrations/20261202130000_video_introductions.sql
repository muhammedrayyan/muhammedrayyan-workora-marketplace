-- Video introductions on proposals.
--
-- A freelancer can record (in the browser) or upload a short video with a
-- proposal, up to 2 minutes. On each task the client chooses:
--   jobs.video_intro = 'off'      no prompt (freelancers can still add one)
--                    = 'welcome'  the proposal form invites a video
--                    = 'required' a proposal can't be submitted without one
-- Set with set_job_video_intro (the client or a company member who manages
-- the task), so save_client_job keeps its signature.
--
-- The video lives in the private bucket proposal-videos at
--   <job_id>/<freelancer_user_id>/<uuid>.<webm|mp4|mov>
-- and is linked on the proposal (proposals.video_path, _duration_seconds,
-- _content_type, _size_bytes) while it is a draft. Only the freelancer, the
-- people who manage the task (once the proposal is submitted) and admins can
-- watch it. Once submitted, the video can't be swapped.
--
-- Re-runnable.

-- ---------------------------------------------------------------------------
-- 1. Columns.
-- ---------------------------------------------------------------------------
alter table public.jobs add column if not exists video_intro text not null default 'off';
alter table public.jobs drop constraint if exists jobs_video_intro_check;
alter table public.jobs add constraint jobs_video_intro_check check (video_intro in ('off', 'welcome', 'required'));

alter table public.proposals
  add column if not exists video_path text,
  add column if not exists video_duration_seconds integer,
  add column if not exists video_content_type text,
  add column if not exists video_size_bytes bigint;
alter table public.proposals drop constraint if exists proposals_video_check;
alter table public.proposals add constraint proposals_video_check check (
  (video_path is null and video_duration_seconds is null and video_content_type is null and video_size_bytes is null)
  or (
    video_path is not null
    and video_path like job_id::text || '/' || freelancer_user_id::text || '/%'
    and video_duration_seconds between 1 and 125
    and video_content_type in ('video/webm', 'video/mp4', 'video/quicktime')
    and video_size_bytes between 1 and 209715200
  )
);

-- ---------------------------------------------------------------------------
-- 2. The client's setting.
-- ---------------------------------------------------------------------------
create or replace function public.set_job_video_intro(p_job_id uuid, p_mode text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if p_mode not in ('off', 'welcome', 'required') then
    raise exception 'Choose off, welcome or required' using errcode = '22023';
  end if;
  if not public.can_manage_job(p_job_id) then
    raise exception 'Only the client who manages this task can change it' using errcode = '42501';
  end if;
  update public.jobs set video_intro = p_mode, updated_at = now() where id = p_job_id;
  if not found then raise exception 'Task not found' using errcode = 'P0002'; end if;
  return p_mode;
end;
$$;
revoke all on function public.set_job_video_intro(uuid, text) from public, anon, authenticated;
grant execute on function public.set_job_video_intro(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Proposal rules: the video is a real upload by the freelancer, it is
--    fixed once submitted, and a "required" task needs one.
-- ---------------------------------------------------------------------------
create or replace function public.guard_proposal_video()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  mode text;
  changed boolean;
begin
  if tg_op = 'INSERT' then changed := new.video_path is not null;
  else changed := new.video_path is distinct from old.video_path;
  end if;
  if changed then
    if tg_op = 'UPDATE' and old.status <> 'draft' and not public.is_admin() then
      raise exception 'The video can''t be changed after the proposal is submitted' using errcode = '42501';
    end if;
    if new.video_path is not null and not exists (
      select 1 from storage.objects object
      where object.bucket_id = 'proposal-videos' and object.name = new.video_path
    ) then
      raise exception 'Upload the video before attaching it' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.status = 'draft' and new.status = 'submitted' and new.video_path is null then
    select job.video_intro into mode from public.jobs job where job.id = new.job_id;
    if mode = 'required' then
      raise exception 'This client asks for a video introduction. Record or upload one before you submit.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_proposal_video() from public, anon, authenticated;

drop trigger if exists proposals_guard_video on public.proposals;
create trigger proposals_guard_video
before insert or update on public.proposals
for each row execute function public.guard_proposal_video();

-- ---------------------------------------------------------------------------
-- 4. Storage: private bucket, up to 200 MB, video files only.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('proposal-videos', 'proposal-videos', false, 209715200, array['video/webm', 'video/mp4', 'video/quicktime'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- The freelancer uploads into their own folder for a published task.
drop policy if exists workora_proposal_videos_insert on storage.objects;
create policy workora_proposal_videos_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'proposal-videos'
  and split_part(name, '/', 2) = (select auth.uid())::text
  and lower(storage.extension(name)) in ('webm', 'mp4', 'mov')
  and exists (
    select 1 from public.jobs job
    where job.id::text = split_part(name, '/', 1) and job.status = 'published'
  )
);

-- Watching: the freelancer; the task's managers once the proposal is submitted; admins.
drop policy if exists workora_proposal_videos_select on storage.objects;
create policy workora_proposal_videos_select on storage.objects for select to authenticated
using (
  bucket_id = 'proposal-videos'
  and (
    split_part(name, '/', 2) = (select auth.uid())::text
    or (select public.is_admin())
    or exists (
      select 1 from public.proposals proposal
      where proposal.video_path = name
        and proposal.status <> 'draft'
        and public.can_manage_job(proposal.job_id)
    )
  )
);

-- The freelancer can remove a video that isn't on a submitted proposal.
drop policy if exists workora_proposal_videos_delete on storage.objects;
create policy workora_proposal_videos_delete on storage.objects for delete to authenticated
using (
  bucket_id = 'proposal-videos'
  and split_part(name, '/', 2) = (select auth.uid())::text
  and not exists (
    select 1 from public.proposals proposal
    where proposal.video_path = name and proposal.status <> 'draft'
  )
);
