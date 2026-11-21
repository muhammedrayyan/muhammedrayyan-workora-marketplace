-- The client can withdraw a pending offer before the freelancer responds
-- (Upwork behaviour). Both sides are notified and the application stays open
-- on the client's shortlist so a new offer can be sent later.

create or replace function public.withdraw_proposal_offer(p_offer_id uuid, p_reason text default null)
returns public.proposal_offers
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  offer_record public.proposal_offers%rowtype;
  proposal_record public.proposals%rowtype;
  job_record public.jobs%rowtype;
  reason text := nullif(left(trim(coalesce(p_reason, '')), 500), '');
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into offer_record from public.proposal_offers where id = p_offer_id for update;
  if not found then raise exception 'Offer not found' using errcode = 'P0002'; end if;
  select * into proposal_record from public.proposals where id = offer_record.proposal_id for update;
  select * into job_record from public.jobs where id = proposal_record.job_id;
  if not public.can_manage_job(job_record.id) then
    raise exception 'Only the hiring client can withdraw this offer' using errcode = '42501';
  end if;
  if offer_record.status <> 'pending' then
    raise exception 'This offer is no longer awaiting a response' using errcode = '23514';
  end if;

  update public.proposal_offers
  set status = 'withdrawn', responded_at = now(), updated_at = now()
  where id = p_offer_id
  returning * into offer_record;

  -- Keep the application open on the client's shortlist.
  if proposal_record.status in ('submitted', 'viewed') then
    update public.proposals set status = 'shortlisted', updated_at = now()
    where id = proposal_record.id;
  end if;

  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values
    (proposal_record.freelancer_user_id, 'proposal_offer_withdrawn', 'Offer withdrawn',
      'The client withdrew their offer for ' || job_record.title || '.' ||
        coalesce(' Reason: ' || reason, ''),
      '#proposals/' || proposal_record.id::text,
      jsonb_build_object('proposal_id', proposal_record.id, 'offer_id', p_offer_id, 'job_id', job_record.id)),
    (caller_id, 'proposal_offer_withdrawn', 'You withdrew an offer',
      'Your offer for ' || job_record.title || ' was withdrawn. The application stays on your shortlist.',
      '#proposals/' || proposal_record.id::text,
      jsonb_build_object('proposal_id', proposal_record.id, 'offer_id', p_offer_id, 'job_id', job_record.id));

  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, new_values, context)
  values (caller_id, 'proposal_offer.withdrawn', 'proposal_offers', p_offer_id,
    jsonb_build_object('status', 'withdrawn'),
    jsonb_build_object('proposal_id', proposal_record.id, 'reason', coalesce(reason, '')));
  return offer_record;
end;
$$;

revoke all on function public.withdraw_proposal_offer(uuid, text) from public, anon, authenticated;
grant execute on function public.withdraw_proposal_offer(uuid, text) to authenticated;
