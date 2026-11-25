-- N-3: support attachments keep their original file name.
--
-- Uploads are stored under a random object name; the name the member chose
-- is now saved with the request and used for display and for the signed
-- download name, for both the member and support administrators. Older
-- requests without a saved name show "attachment.<extension>" instead of the
-- random storage name.

alter table public.support_requests
  add column if not exists attachment_name text;

alter table public.support_requests
  drop constraint if exists support_requests_attachment_name_check;
alter table public.support_requests
  add constraint support_requests_attachment_name_check check (
    attachment_name is null
    or (length(attachment_name) between 1 and 180 and attachment_name !~ '[/\\[:cntrl:]]')
  );

comment on column public.support_requests.attachment_name is
  'Original file name of the attachment, shown to the member and support and used as the download name.';

create or replace function public.support_attachment_display_name(p_name text, p_path text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_path is null then null
    when nullif(btrim(p_name), '') is not null then btrim(p_name)
    -- Uploads are stored as <uuid>.<ext>; that random name is never shown.
    when regexp_replace(p_path, '^.*/', '') !~* '^[0-9a-f]{8}-?[0-9a-f-]*\.[a-z0-9]{1,8}$'
      then regexp_replace(p_path, '^.*/', '')
    else 'attachment' || coalesce('.' || nullif(lower(substring(p_path from '\.([A-Za-z0-9]{1,8})$')), ''), '')
  end
$$;

create or replace function public.my_support_requests(p_limit integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
begin
  if caller_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(item order by (item->>'created_at')::timestamptz desc)
    from (
      select jsonb_build_object(
        'id', request.id,
        'reference_code', request.reference_code,
        'category', request.category,
        'subject', request.subject,
        'status', request.status,
        'created_at', request.created_at,
        'updated_at', request.updated_at,
        'attachment_path', request.attachment_path,
        'attachment_name', public.support_attachment_display_name(request.attachment_name, request.attachment_path),
        'messages', jsonb_build_array(jsonb_build_object(
            'kind', 'member', 'body', request.description, 'created_at', request.created_at, 'author', 'You'))
          || coalesce((
            select jsonb_agg(jsonb_build_object(
              'kind', case when reply.author_user_id = request.user_id then 'member' else 'team' end,
              'body', reply.body,
              'created_at', reply.created_at,
              'author', case when reply.author_user_id = request.user_id then 'You' else 'GoWorkora support' end
            ) order by reply.created_at, reply.id)
            from public.support_request_replies as reply
            where reply.support_request_id = request.id
          ), '[]'::jsonb)
      ) as item
      from public.support_requests as request
      where request.user_id = caller_id
      order by request.created_at desc
      limit greatest(1, least(coalesce(p_limit, 20), 50))
    ) as requests
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_support_attachment(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  request record;
begin
  perform public.require_admin_permission('support.read', false);
  select attachment_path, attachment_name into request from public.support_requests where id = p_request_id;
  if request.attachment_path is null then return null; end if;
  return jsonb_build_object('path', request.attachment_path,
    'file_name', public.support_attachment_display_name(request.attachment_name, request.attachment_path));
end;
$$;
