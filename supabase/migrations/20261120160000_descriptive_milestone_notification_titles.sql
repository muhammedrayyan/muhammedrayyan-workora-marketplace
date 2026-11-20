-- Descriptive milestone notification titles.
--
-- change_milestone_state titles its notifications from the event name with
-- initcap() and drops the word "Milestone", so people get emails and pushes
-- titled "GoWorkora: Approved", "GoWorkora: Cancelled" or "Funding Requested".
-- Without the milestone context those titles are ambiguous. A BEFORE INSERT
-- trigger rewrites exactly that generated form into sentence case with the
-- milestone context ("Milestone approved", "Milestone funding requested");
-- every other title is left as written.

create or replace function public.describe_milestone_notification_title()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  generated text;
begin
  if new.notification_type like 'milestone\_%' then
    generated := replace(initcap(replace(new.notification_type, '_', ' ')), 'Milestone ', '');
    if new.title = generated then
      new.title := 'Milestone ' || lower(generated);
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.describe_milestone_notification_title() from public, anon, authenticated;

-- "aab_" runs after the brand normaliser (aaa_) and before the queue triggers.
drop trigger if exists aab_notifications_describe_milestone_title on public.notifications;
create trigger aab_notifications_describe_milestone_title
before insert on public.notifications
for each row
execute function public.describe_milestone_notification_title();

-- Pending emails and pushes not yet sent get the same title.
update public.notification_email_queue
set template_data = jsonb_set(template_data, '{title}',
      to_jsonb('Milestone ' || lower(template_data ->> 'title'))),
    updated_at = now()
where status = 'pending'
  and notification_type like 'milestone\_%'
  and template_data ->> 'title' = replace(initcap(replace(notification_type, '_', ' ')), 'Milestone ', '');

update public.notification_push_queue queue
set payload = jsonb_set(queue.payload, '{title}', to_jsonb('Milestone ' || lower(queue.payload ->> 'title'))),
    updated_at = now()
from public.notifications notification
where queue.notification_id = notification.id
  and queue.status = 'pending'
  and notification.notification_type like 'milestone\_%'
  and queue.payload ->> 'title' = replace(initcap(replace(notification.notification_type, '_', ' ')), 'Milestone ', '');

update public.notifications
set title = 'Milestone ' || lower(title)
where notification_type like 'milestone\_%'
  and title = replace(initcap(replace(notification_type, '_', ' ')), 'Milestone ', '');
