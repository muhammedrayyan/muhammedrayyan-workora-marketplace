-- Tell both contract participants when an administrator moves their dispute.
--
-- open_contract_dispute notifies the other participant, but
-- admin_transition_dispute (awaiting client/freelancer, under review,
-- resolved, closed, cancelled) inserted no notification at all, so neither
-- side learned that Trust & Safety needed something from them or had
-- decided the case. This trigger notifies the client and the freelancer of
-- every status change after the case is opened. It only adds notifications;
-- it never moves funds or changes the contract.

create or replace function public.notify_dispute_status_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  contract_record public.contracts%rowtype;
  status_title text;
  status_body text;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  select * into contract_record from public.contracts where id = new.contract_id;
  if not found then
    return new;
  end if;

  status_title := case new.status
    when 'awaiting_client' then 'Dispute: response needed from the client'
    when 'awaiting_freelancer' then 'Dispute: response needed from the freelancer'
    when 'under_review' then 'Dispute under review'
    when 'resolved_client' then 'Dispute resolved'
    when 'resolved_freelancer' then 'Dispute resolved'
    when 'resolved_split' then 'Dispute resolved'
    when 'closed' then 'Dispute closed'
    when 'cancelled' then 'Dispute cancelled'
    else 'Dispute updated'
  end;
  status_body := coalesce(
    nullif(trim(coalesce(new.resolution_notes, '')), ''),
    'Open the dispute workspace to see the latest update from GoWorkora Trust & Safety.'
  );

  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  select participant, 'dispute_update', status_title, left(status_body, 500),
    '#disputes/' || new.id::text,
    jsonb_build_object('dispute_id', new.id, 'contract_id', new.contract_id, 'status', new.status)
  from unnest(array[contract_record.client_user_id, contract_record.freelancer_user_id]) as participant
  where participant is not null;

  return new;
end;
$$;

revoke all on function public.notify_dispute_status_change() from public, anon, authenticated;

drop trigger if exists disputes_notify_status_change on public.disputes;
create trigger disputes_notify_status_change
after update of status on public.disputes
for each row
execute function public.notify_dispute_status_change();
