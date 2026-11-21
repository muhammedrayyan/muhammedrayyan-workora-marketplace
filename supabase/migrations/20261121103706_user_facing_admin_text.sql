-- Admin text shown to users.
--
-- 1. GoSparks ledger: freelancers see a neutral description for credit
--    adjustments; the administrator's internal reason stays in the admin
--    credit records and the audit log.
-- 2. Reporters are notified when their report is resolved or dismissed.

create or replace function public.neutralize_gospark_admin_description()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.entry_type = 'admin_adjustment' then
    new.description := 'Credit adjustment by GoWorkora support';
  end if;
  return new;
end;
$$;

revoke all on function public.neutralize_gospark_admin_description() from public, anon, authenticated;

drop trigger if exists gospark_ledger_neutral_admin_description on public.gospark_ledger;
create trigger gospark_ledger_neutral_admin_description
before insert on public.gospark_ledger
for each row
execute function public.neutralize_gospark_admin_description();

-- Existing adjustment rows carried the internal reason. The reason is kept in
-- credit_adjustment_requests / admin_credit_ledger and the admin audit log.
update public.gospark_ledger
set description = 'Credit adjustment by GoWorkora support'
where entry_type = 'admin_adjustment'
  and description <> 'Credit adjustment by GoWorkora support';

create or replace function public.notify_reporter_of_report_outcome()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  reporter uuid;
  subject text;
  target_url text := '#notifications';
begin
  if new.status is not distinct from old.status
    or new.status not in ('resolved', 'dismissed') then
    return new;
  end if;

  if tg_table_name = 'message_reports' then
    reporter := new.reporter_user_id;
    subject := 'message';
    target_url := '#messages/' || new.conversation_id::text;
  else
    reporter := new.reporter_user_id;
    subject := case when new.message_id is not null then 'message'
      when new.job_id is not null then 'job'
      else 'account' end;
  end if;
  if reporter is null then
    return new;
  end if;

  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (
    reporter,
    'report_' || new.status,
    case new.status when 'resolved' then 'Your report was reviewed' else 'Your report was closed' end,
    case new.status
      when 'resolved' then 'Thanks for reporting this ' || subject || '. GoWorkora Trust & Safety reviewed it and took appropriate action.'
      else 'Thanks for reporting this ' || subject || '. GoWorkora Trust & Safety reviewed it and found no policy violation.'
    end,
    target_url,
    jsonb_build_object('report_id', new.id, 'report_type', tg_table_name, 'status', new.status)
  );
  return new;
end;
$$;

revoke all on function public.notify_reporter_of_report_outcome() from public, anon, authenticated;

drop trigger if exists message_reports_notify_reporter on public.message_reports;
create trigger message_reports_notify_reporter
after update of status on public.message_reports
for each row
execute function public.notify_reporter_of_report_outcome();

drop trigger if exists user_reports_notify_reporter on public.user_reports;
create trigger user_reports_notify_reporter
after update of status on public.user_reports
for each row
execute function public.notify_reporter_of_report_outcome();
