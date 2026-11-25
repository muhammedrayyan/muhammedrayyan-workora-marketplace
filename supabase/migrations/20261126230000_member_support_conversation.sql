-- F-3 (member half): a support request is a conversation.
--
-- * my_support_requests(): the member's own requests with the full history:
--   their original request, every GoWorkora reply and their own replies, in
--   order, with timestamps.
-- * reply_to_support_request(): the member answers on the request. The reply
--   is stored with the team's replies, the request goes back to the support
--   queue (in progress when someone is assigned, otherwise submitted) and the
--   administrators who handle support are notified.
-- * admin_support_replies() now marks which entries came from the member.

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
revoke all on function public.my_support_requests(integer) from public, anon;
grant execute on function public.my_support_requests(integer) to authenticated;

create or replace function public.reply_to_support_request(p_request_id uuid, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  request public.support_requests%rowtype;
  clean_message text := btrim(regexp_replace(replace(coalesce(p_message, ''), E'\r', ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'));
  next_status text;
  reply_id uuid;
begin
  if caller_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;
  if length(clean_message) < 2 or length(clean_message) > 4000 then
    raise exception 'Write a reply between 2 and 4,000 characters.' using errcode = '22023';
  end if;
  select * into request from public.support_requests where id = p_request_id for update;
  -- Someone else's request looks the same as a missing one.
  if not found or request.user_id <> caller_id then
    raise exception 'Support request not found' using errcode = 'P0002';
  end if;
  if request.status = 'closed' then
    raise exception 'This request is closed. Start a new support request if you still need help.' using errcode = '23514';
  end if;
  if (select count(*) from public.support_request_replies as reply
      where reply.author_user_id = caller_id and reply.created_at > now() - interval '10 minutes') >= 10 then
    raise exception 'You have sent several replies in a short time. Please wait a few minutes.' using errcode = 'P0001';
  end if;

  next_status := case when request.assigned_admin_user_id is not null then 'in_progress' else 'submitted' end;
  insert into public.support_request_replies (support_request_id, author_user_id, body, status_after)
  values (p_request_id, caller_id, clean_message, next_status)
  returning id into reply_id;
  if request.status <> next_status then
    update public.support_requests set status = next_status, updated_at = now() where id = p_request_id;
  else
    update public.support_requests set updated_at = now() where id = p_request_id;
  end if;

  perform public.admin_notify_admins('support.read', 'admin_support_member_reply',
    'Member replied to ' || request.reference_code,
    'The member replied to “' || left(request.subject, 120) || '”. It is back in the support queue.',
    '#admin/support?q=' || request.id::text, 'admin-support-reply:' || reply_id::text);

  return jsonb_build_object('reply_id', reply_id, 'status', next_status);
end;
$$;
revoke all on function public.reply_to_support_request(uuid, text) from public, anon;
grant execute on function public.reply_to_support_request(uuid, text) to authenticated;

create or replace function public.admin_support_replies(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_permission('support.read', false);
  return coalesce((select jsonb_agg(jsonb_build_object('id', reply.id, 'body', reply.body, 'status_after', reply.status_after,
      'created_at', reply.created_at,
      'from_member', reply.author_user_id = request.user_id,
      'author_name', case when reply.author_user_id = request.user_id then 'Member' else public.admin_display_name(reply.author_user_id) end)
      order by reply.created_at)
    from public.support_request_replies reply
    join public.support_requests request on request.id = reply.support_request_id
    where reply.support_request_id = p_request_id), '[]'::jsonb);
end;
$$;
