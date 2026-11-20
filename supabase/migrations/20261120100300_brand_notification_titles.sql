-- Keep the GoWorkora brand in system notification titles.
--
-- Several older database functions (for example send_conversation_message,
-- which titles every message notification "New Workora message") still write
-- the pre-rebrand name. The in-app list rewrites it for display, but the
-- email worker and push queue use the stored title, so people received
-- "GoWorkora: New Workora message". Titles are always system-written, so
-- they are normalised once on insert; bodies can quote user content and are
-- left untouched.

create or replace function public.brand_notification_title()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.title ~ '(^|[^A-Za-z])Workora([^A-Za-z]|$)' then
    new.title := regexp_replace(new.title, '(^|[^A-Za-z])Workora([^A-Za-z]|$)', '\1GoWorkora\2', 'g');
  end if;
  return new;
end;
$$;

revoke all on function public.brand_notification_title() from public, anon, authenticated;

-- "aaa_" sorts this BEFORE trigger ahead of any other BEFORE INSERT trigger.
drop trigger if exists aaa_notifications_brand_title on public.notifications;
create trigger aaa_notifications_brand_title
before insert on public.notifications
for each row
execute function public.brand_notification_title();

update public.notification_email_queue
set template_data = jsonb_set(template_data, '{title}',
  to_jsonb(regexp_replace(template_data ->> 'title', '(^|[^A-Za-z])Workora([^A-Za-z]|$)', '\1GoWorkora\2', 'g')))
where status = 'pending' and template_data ->> 'title' ~ '(^|[^A-Za-z])Workora([^A-Za-z]|$)';
