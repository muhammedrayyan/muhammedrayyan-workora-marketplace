-- Monday Briefing: every Monday morning (the client's own time zone) Ora
-- tells each active client what happened last week and what needs them now:
-- work done, money in and held, work at risk or overdue, and the decisions
-- waiting on them, each with a link to act.
--
-- * client_briefing_facts() works the numbers out from the database, so the
--   briefing never relies on the AI for a figure.
-- * The client-briefing Edge Function (scheduled hourly below) writes one
--   briefing per client per week. Pro, Team and trial clients also get a
--   two-sentence summary from Ora; Free clients get the headline numbers.
-- * Each briefing raises a notification ('client_briefing'), which the
--   existing email queue sends unless the client turned briefing emails off.
--
-- Re-runnable: every statement is idempotent.

-- ---------------------------------------------------------------------------
-- 0. AI request log: the shared feature list (identical in every migration).
-- ---------------------------------------------------------------------------
do $$
begin
  alter table public.ai_requests drop constraint if exists ai_requests_feature_check;
  alter table public.ai_requests add constraint ai_requests_feature_check
    check (feature in ('contract_plan','job_brief','progress_update','delivery_check','proposal_review','hiring_assistant','talent_match','criteria_suggest','scope_check','dispute_summary','ask_ora','client_briefing'));
end $$;

-- ---------------------------------------------------------------------------
-- 1. The switch and the email setting.
-- ---------------------------------------------------------------------------
insert into public.feature_flags (flag_key, description, enabled, configuration, client_visible)
values ('monday_briefing', 'Ora''s Monday Briefing for clients: a weekly summary in the app and by email. Off: no new briefings.', true,
  jsonb_build_object('local_hour', 7), true)
on conflict (flag_key) do nothing;

alter table public.notification_preferences add column if not exists email_briefing boolean not null default true;

create or replace function public.notification_email_allowed(p_user_id uuid, p_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(preference.email_enabled, true) and case
    when p_type = 'client_briefing' then coalesce(preference.email_briefing, true)
    when p_type like '%invitation%' then coalesce(preference.email_invitations, true)
    when p_type like '%proposal%' then coalesce(preference.email_proposals, true)
    when p_type = 'new_message' then coalesce(preference.email_messages, true)
    when p_type like '%contract%' then coalesce(preference.email_contracts, true)
    when p_type like '%milestone%' or p_type in ('work_submitted', 'revision_requested') then coalesce(preference.email_milestones, true)
    when p_type like '%payment%' or p_type like '%payout%' or p_type like '%release%' then coalesce(preference.email_payments, true)
    when p_type like '%review%' then coalesce(preference.email_reviews, true)
    when p_type like '%dispute%' then coalesce(preference.email_disputes, true)
    else true
  end
  from (select 1) base
  left join public.notification_preferences preference on preference.user_id = p_user_id
$$;
revoke all on function public.notification_email_allowed(uuid, text) from public;
grant execute on function public.notification_email_allowed(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Briefings: one per client per week. Clients read their own; only the
--    Edge Function (service role) writes them.
-- ---------------------------------------------------------------------------
create table if not exists public.client_briefings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  week_start date not null,
  period_from timestamptz not null,
  period_to timestamptz not null,
  facts jsonb not null,
  summary text,
  ai boolean not null default false,
  plan text not null default 'free' check (plan in ('free', 'pro', 'team')),
  full_access boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, week_start),
  constraint client_briefings_summary_length check (summary is null or length(summary) <= 1200)
);
create index if not exists client_briefings_user_recent on public.client_briefings (user_id, week_start desc);

alter table public.client_briefings enable row level security;
revoke all on public.client_briefings from public, anon, authenticated;
grant select on public.client_briefings to authenticated;
drop policy if exists client_briefings_owner_read on public.client_briefings;
create policy client_briefings_owner_read on public.client_briefings
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.mark_client_briefing_read(p_briefing_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.client_briefings set read_at = coalesce(read_at, now()), updated_at = now()
  where id = p_briefing_id and user_id = auth.uid();
  update public.notifications set read_at = coalesce(read_at, now())
  where user_id = auth.uid() and notification_type = 'client_briefing' and data->>'briefing_id' = p_briefing_id::text;
$$;
revoke all on function public.mark_client_briefing_read(uuid) from public, anon;
grant execute on function public.mark_client_briefing_read(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The facts. Everything a client manages: their own contracts and tasks,
--    and their company's. Amounts are USD minor units.
-- ---------------------------------------------------------------------------
create or replace function public.client_briefing_facts(p_user_id uuid, p_from timestamptz, p_to timestamptz, p_now timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  company uuid;
  contract_ids uuid[];
  job_ids uuid[];
  done jsonb;
  spend jsonb;
  at_risk jsonb;
  overdue jsonb;
  waiting jsonb;
  coming jsonb;
  activity jsonb;
  unread integer;
  active_contracts integer;
  open_tasks integer;
begin
  select client.company_id into company from public.client_profiles client where client.user_id = p_user_id;
  select coalesce(array_agg(contract.id), '{}') into contract_ids from public.contracts contract
  where contract.client_user_id = p_user_id or (company is not null and contract.company_id = company);
  select coalesce(array_agg(job.id), '{}') into job_ids from public.jobs job
  where job.client_user_id = p_user_id or (company is not null and job.company_id = company);

  select count(*) filter (where contract.status = 'active') into active_contracts
  from public.contracts contract where contract.id = any(contract_ids);
  select count(*) into open_tasks from public.jobs job where job.id = any(job_ids) and job.status = 'published';

  -- Done last week: milestones approved or paid, and to-dos ticked off.
  with finished as (
    select milestone.id, milestone.title, milestone.contract_id, contract.title as contract_title,
      greatest(milestone.approved_at, milestone.released_at) as at
    from public.milestones milestone
    join public.contracts contract on contract.id = milestone.contract_id
    where milestone.contract_id = any(contract_ids)
      and milestone.status in ('approved', 'released')
      and coalesce(milestone.approved_at, milestone.released_at) >= p_from
      and coalesce(milestone.approved_at, milestone.released_at) < p_to
  )
  select jsonb_build_object(
    'milestones', (select count(*) from finished),
    'todos', (select count(*) from public.contract_tasks task
      where task.contract_id = any(contract_ids) and task.status = 'done' and task.completed_at >= p_from and task.completed_at < p_to),
    'items', coalesce((select jsonb_agg(jsonb_build_object('title', title, 'contract', contract_title, 'href', '/app/contracts/' || contract_id) order by at desc)
      from (select * from finished order by at desc limit 4) latest), '[]'::jsonb)
  ) into done;

  -- Money: paid in, refunded and released last week, and what sits in escrow now.
  select jsonb_build_object(
    'funded_minor', coalesce(sum(amount_minor) filter (where transaction_type = 'funding'), 0),
    'refunded_minor', coalesce(sum(amount_minor) filter (where transaction_type = 'refund'), 0),
    'released_minor', coalesce(sum(amount_minor) filter (where transaction_type = 'release'), 0)
  ) into spend
  from public.payment_transactions payment
  where payment.contract_id = any(contract_ids) and payment.status = 'succeeded'
    and coalesce(payment.processed_at, payment.created_at) >= p_from and coalesce(payment.processed_at, payment.created_at) < p_to;
  spend := spend || jsonb_build_object(
    'net_minor', (spend->>'funded_minor')::bigint - (spend->>'refunded_minor')::bigint,
    'escrow_minor', (select coalesce(sum(milestone.amount_minor), 0) from public.milestones milestone
      where milestone.contract_id = any(contract_ids) and milestone.funding_source = 'verified'
        and milestone.status in ('funded', 'in_progress', 'submitted', 'revision_requested', 'approved')));

  -- Open work: overdue, and at risk (due within 3 days with under 70% of its to-dos done).
  with open_work as (
    select milestone.id, milestone.title, milestone.status, milestone.due_at, milestone.amount_minor, milestone.contract_id,
      contract.title as contract_title,
      coalesce(nullif(profile.display_name, ''), nullif(trim(concat(profile.first_name, ' ', profile.last_name)), ''), 'Your freelancer') as freelancer,
      (select case when count(*) = 0 then null else round(100.0 * count(*) filter (where task.status = 'done') / count(*)) end
        from public.contract_tasks task where task.milestone_id = milestone.id) as percent
    from public.milestones milestone
    join public.contracts contract on contract.id = milestone.contract_id
    left join public.profiles profile on profile.id = contract.freelancer_user_id
    where milestone.contract_id = any(contract_ids)
      and contract.status in ('active', 'pending_funding')
      and milestone.status in ('awaiting_funding', 'funded', 'in_progress', 'revision_requested')
      and milestone.due_at is not null
  )
  select
    coalesce(jsonb_agg(jsonb_build_object('title', title, 'contract', contract_title, 'freelancer', freelancer, 'due_at', due_at,
      'days_late', greatest(1, extract(day from p_now - due_at)::integer), 'href', '/app/contracts/' || contract_id) order by due_at)
      filter (where due_at < p_now), '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object('title', title, 'contract', contract_title, 'freelancer', freelancer, 'due_at', due_at,
      'percent', percent, 'href', '/app/contracts/' || contract_id) order by due_at)
      filter (where due_at >= p_now and due_at < p_now + interval '3 days' and status <> 'awaiting_funding' and coalesce(percent, 0) < 70), '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object('title', title, 'contract', contract_title, 'due_at', due_at, 'amount_minor', amount_minor,
      'href', '/app/contracts/' || contract_id) order by due_at)
      filter (where due_at >= p_now and due_at < p_now + interval '7 days'), '[]'::jsonb)
  into overdue, at_risk, coming
  from open_work;

  -- Waiting on the client: deliveries to review, payments to release or fund,
  -- new proposals and unread messages (most urgent first).
  select coalesce(sum(member_unread), 0)::integer into unread from (
    select (select count(*) from public.messages message
      where message.conversation_id = member.conversation_id and message.sender_user_id <> p_user_id
        and message.created_at > coalesce(member.last_read_at, '-infinity'::timestamptz)) as member_unread
    from public.conversation_members member
    where member.user_id = p_user_id and member.left_at is null
  ) counts;

  with items as (
    select 0 as rank, milestone.submitted_at as at, jsonb_build_object('kind', 'review', 'label', 'Review delivery',
      'title', milestone.title, 'detail', contract.title, 'amount_minor', milestone.amount_minor, 'href', '/app/contracts/' || contract.id) as item
    from public.milestones milestone join public.contracts contract on contract.id = milestone.contract_id
    where milestone.contract_id = any(contract_ids) and milestone.status = 'submitted'
    union all
    select 1, milestone.approved_at, jsonb_build_object('kind', 'release', 'label', 'Release payment',
      'title', milestone.title, 'detail', contract.title, 'amount_minor', milestone.amount_minor, 'href', '/app/payments')
    from public.milestones milestone join public.contracts contract on contract.id = milestone.contract_id
    where milestone.contract_id = any(contract_ids) and milestone.status = 'approved'
    union all
    select 2, milestone.due_at, jsonb_build_object('kind', 'fund', 'label', 'Fund milestone',
      'title', milestone.title, 'detail', contract.title, 'amount_minor', milestone.amount_minor, 'href', '/app/contracts/' || contract.id)
    from public.milestones milestone join public.contracts contract on contract.id = milestone.contract_id
    where milestone.contract_id = any(contract_ids) and milestone.status = 'awaiting_funding' and contract.status in ('active', 'pending_funding')
    union all
    select 3, max(proposal.submitted_at), jsonb_build_object('kind', 'proposals', 'label', case when count(*) = 1 then 'Review proposal' else 'Review proposals' end,
      'title', count(*) || ' new proposal' || case when count(*) = 1 then '' else 's' end, 'detail', job.title, 'count', count(*),
      'href', '/app/jobs/' || job.slug || '/proposals')
    from public.proposals proposal join public.jobs job on job.id = proposal.job_id
    where proposal.job_id = any(job_ids) and proposal.status in ('submitted', 'viewed') and job.status = 'published'
    group by job.id, job.title, job.slug
    union all
    select 4, p_now, jsonb_build_object('kind', 'messages', 'label', 'Open messages',
      'title', unread || ' unread message' || case when unread = 1 then '' else 's' end, 'detail', 'Freelancers are waiting for your reply', 'count', unread, 'href', '/app/messages')
    where unread > 0
  )
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(item order by rank, at nulls last) filter (where row_number <= 6), '[]'::jsonb))
  into waiting
  from (select item, rank, at, row_number() over (order by rank, at nulls last) as row_number from items) ranked;

  select jsonb_build_object(
    'proposals', (select count(*) from public.proposals proposal where proposal.job_id = any(job_ids)
      and proposal.status <> 'draft' and proposal.submitted_at >= p_from and proposal.submitted_at < p_to),
    'hires', (select count(*) from public.contracts contract where contract.id = any(contract_ids)
      and contract.created_at >= p_from and contract.created_at < p_to),
    'tasks_posted', (select count(*) from public.jobs job where job.id = any(job_ids)
      and job.published_at >= p_from and job.published_at < p_to)
  ) into activity;

  return jsonb_build_object(
    'from', p_from, 'to', p_to, 'currency', 'USD',
    'active_contracts', active_contracts, 'open_tasks', open_tasks,
    'done', done, 'spend', spend, 'activity', activity,
    'overdue', overdue, 'at_risk', at_risk, 'waiting', waiting, 'coming_up', coming,
    -- Nothing to say: no live work and nothing happened. No briefing is sent.
    'quiet', active_contracts = 0 and open_tasks = 0 and (done->>'milestones')::integer = 0
      and (spend->>'funded_minor')::bigint = 0 and (spend->>'escrow_minor')::bigint = 0
      and (waiting->>'total')::integer = 0
  );
end;
$$;
revoke all on function public.client_briefing_facts(uuid, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.client_briefing_facts(uuid, timestamptz, timestamptz, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Who is due: active clients for whom it is Monday at or after the set
--    hour in their own time zone, without this week's briefing yet.
-- ---------------------------------------------------------------------------
create or replace function public.client_briefings_due(p_now timestamptz default now(), p_limit integer default 40)
returns table (user_id uuid, week_start date, period_from timestamptz, period_to timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with settings as (
    select coalesce((flag.configuration->>'local_hour')::integer, 7) as local_hour
    from public.feature_flags flag where flag.flag_key = 'monday_briefing' and flag.enabled
  ), clients as (
    -- An unknown time zone falls back to UTC rather than skipping the client.
    select profile.id,
      case when profile.timezone in (select name from pg_catalog.pg_timezone_names) then profile.timezone else 'UTC' end as zone
    from public.profiles profile
    where profile.role = 'client' and profile.account_status = 'active' and profile.email_verified_at is not null
  ), local as (
    select clients.id, clients.zone, (p_now at time zone clients.zone) as local_now from clients
  )
  select local.id, (local.local_now)::date,
    ((local.local_now)::date - 7)::timestamp at time zone local.zone,
    ((local.local_now)::date)::timestamp at time zone local.zone
  from local, settings
  where extract(isodow from local.local_now) = 1
    and extract(hour from local.local_now) >= settings.local_hour
    and not exists (select 1 from public.client_briefings briefing
      where briefing.user_id = local.id and briefing.week_start = (local.local_now)::date)
  order by local.id
  limit least(greatest(p_limit, 1), 200)
$$;
revoke all on function public.client_briefings_due(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.client_briefings_due(timestamptz, integer) to service_role;

-- The week a client asks for now ("Get this week's briefing"): the last
-- seven full days up to today's midnight in their time zone.
create or replace function public.client_briefing_window(p_user_id uuid, p_now timestamptz default now())
returns table (week_start date, period_from timestamptz, period_to timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with zone as (
    select case when profile.timezone in (select name from pg_catalog.pg_timezone_names) then profile.timezone else 'UTC' end as name
    from public.profiles profile where profile.id = p_user_id
  )
  select (date_trunc('week', p_now at time zone zone.name))::date,
    ((p_now at time zone zone.name)::date - 7)::timestamp at time zone zone.name,
    ((p_now at time zone zone.name)::date)::timestamp at time zone zone.name
  from zone
$$;
revoke all on function public.client_briefing_window(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.client_briefing_window(uuid, timestamptz) to service_role;

-- Saves a briefing and raises its notification (which queues the email).
-- A briefing asked for on demand replaces that week's copy without a second
-- notification.
create or replace function public.save_client_briefing(
  p_user_id uuid, p_week_start date, p_from timestamptz, p_to timestamptz,
  p_facts jsonb, p_summary text, p_ai boolean, p_plan text, p_full boolean, p_notify boolean,
  p_title text, p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved uuid;
  is_new boolean;
begin
  insert into public.client_briefings as briefing (user_id, week_start, period_from, period_to, facts, summary, ai, plan, full_access)
  values (p_user_id, p_week_start, p_from, p_to, p_facts, left(p_summary, 1200), p_ai, coalesce(p_plan, 'free'), p_full)
  on conflict (user_id, week_start) do update
    set facts = excluded.facts, summary = excluded.summary, ai = excluded.ai, plan = excluded.plan,
      full_access = excluded.full_access, period_from = excluded.period_from, period_to = excluded.period_to, updated_at = now()
  returning briefing.id, (xmax = 0) into saved, is_new;
  if p_notify and is_new then
    insert into public.notifications (user_id, notification_type, title, body, action_url, data)
    values (p_user_id, 'client_briefing', left(p_title, 160), left(p_body, 480), '#briefing',
      jsonb_build_object('briefing_id', saved, 'week_start', p_week_start));
  end if;
  return saved;
end;
$$;
revoke all on function public.save_client_briefing(uuid, date, timestamptz, timestamptz, jsonb, text, boolean, text, boolean, boolean, text, text) from public, anon, authenticated;
grant execute on function public.save_client_briefing(uuid, date, timestamptz, timestamptz, jsonb, text, boolean, text, boolean, boolean, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Scheduled worker: a Vault secret and an hourly job (each client is
--    briefed in the first run after the set hour on their Monday).
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'goworkora_briefing_worker_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'goworkora_briefing_worker_secret',
      'Authenticates scheduled calls to the client-briefing Edge Function.'
    );
  end if;
end;
$$;

create or replace function public.verify_worker_secret(p_name text, p_candidate text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  stored text;
begin
  if p_name not in ('goworkora_push_worker_secret', 'goworkora_email_worker_secret', 'goworkora_auto_release_worker_secret', 'goworkora_briefing_worker_secret')
    or p_candidate is null or length(p_candidate) not between 32 and 256 then
    return false;
  end if;
  select decrypted_secret into stored from vault.decrypted_secrets where name = p_name;
  if stored is null then
    return false;
  end if;
  -- Compare fixed-length digests rather than the raw values.
  return extensions.digest(p_candidate, 'sha256') = extensions.digest(stored, 'sha256');
end;
$$;
revoke all on function public.verify_worker_secret(text, text) from public, anon, authenticated;
grant execute on function public.verify_worker_secret(text, text) to service_role;

select cron.unschedule(jobid) from cron.job where jobname = 'goworkora-client-briefing';
select cron.schedule(
  'goworkora-client-briefing',
  '7 * * * *',
  $job$
    select net.http_post(
      url := 'https://zjkoravrmiieclneepiy.supabase.co/functions/v1/client-briefing',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-workora-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'goworkora_briefing_worker_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
  $job$
);

-- ---------------------------------------------------------------------------
-- 6. The briefing email's button reads "Read your briefing". (The rest of
--    queue_notification_email is unchanged from its latest version.)
-- ---------------------------------------------------------------------------
create or replace function public.queue_notification_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  queue_key text;
  safe_action_url text;
  action_label text;
  email_group text := nullif(new.data->>'email_group', '');
  group_key text;
  waiting public.notification_email_queue%rowtype;
  batch_count integer;
  actor_name text := nullif(new.data->>'actor_name', '');
  context_title text := nullif(new.data->>'context_title', '');
begin
  if not public.notification_email_allowed(new.user_id, new.notification_type) then return new; end if;
  -- People are not emailed about what they just did themselves.
  if auth.uid() is not null and new.user_id = auth.uid() then return new; end if;
  -- Low-value signals stay in the app.
  if new.notification_type = 'proposal_viewed' then return new; end if;

  safe_action_url := case when new.action_url is null or new.action_url ~ '^#[A-Za-z0-9_/?=&.-]+$' then new.action_url else null end;
  action_label := case
    when new.notification_type = 'client_briefing' then 'Read your briefing'
    when new.notification_type = 'new_message' then 'Open conversation'
    when new.notification_type like 'milestone%' or new.notification_type like 'contract%' then 'Open contract'
    when new.notification_type like '%offer%' then 'Review offer'
    when new.notification_type like '%interview%' then 'View interview'
    when new.notification_type like '%invitation%' then 'View invitation'
    when new.notification_type like 'proposal%' then 'View proposal'
    when new.notification_type like '%dispute%' then 'Open dispute'
    else 'Open GoWorkora'
  end;

  if email_group is not null then
    group_key := new.user_id::text || ':' || email_group;
    perform pg_advisory_xact_lock(hashtext('email-group:' || group_key));

    if new.notification_type = 'new_message' and exists (
      select 1 from public.conversation_members as member
      where member.conversation_id = nullif(new.data->>'conversation_id', '')::uuid
        and member.user_id = new.user_id
        and (member.muted_at is not null or member.last_read_at > now() - interval '5 minutes')
    ) then
      -- Muted, or the recipient is in the conversation right now.
      return new;
    end if;

    select * into waiting
    from public.notification_email_queue as queue
    where queue.coalesce_key = group_key
      and queue.created_at > now() - interval '30 minutes'
      and queue.status <> 'suppressed'
    order by queue.created_at desc
    limit 1;

    -- An email for this group already announced things that are still unread:
    -- fold this event into it rather than sending another.
    if found and exists (
      select 1 from public.notifications as earlier
      where earlier.user_id = new.user_id
        and earlier.data->>'email_group' = email_group
        and earlier.read_at is null
        and earlier.created_at >= waiting.created_at
        and earlier.id <> new.id
    ) then
      if waiting.status = 'pending' then
        batch_count := coalesce((waiting.template_data->>'batch_count')::integer, 1) + 1;
        update public.notification_email_queue
        set template_data = waiting.template_data || jsonb_build_object(
              'batch_count', batch_count,
              'title', case when new.notification_type = 'new_message'
                then 'New messages' || coalesce(' from ' || actor_name, '')
                else 'Milestones updated' || coalesce(' on “' || context_title || '”', '') end,
              'body', case when new.notification_type = 'new_message'
                then coalesce(actor_name, 'Your contact') || ' sent you ' || batch_count || ' messages'
                  || coalesce(' about “' || context_title || '”', '') || '.'
                else coalesce(actor_name, 'The client') || ' made ' || batch_count || ' milestone changes'
                  || coalesce(' on “' || context_title || '”', '') || '. Review the latest titles, amounts and due dates.' end
            ),
            updated_at = now()
        where id = waiting.id;
      end if;
      return new;
    end if;
  end if;

  queue_key := case when group_key is not null then 'group:' || group_key || ':' || new.id::text
    else 'notification:' || new.id::text end;
  insert into public.notification_email_queue (
    notification_id, user_id, notification_type, template_data, dedupe_key, available_at, coalesce_key
  ) values (
    new.id, new.user_id, new.notification_type,
    jsonb_build_object(
      'title', new.title,
      'body', new.body,
      'action_url', safe_action_url,
      'action_label', action_label,
      'email_group', email_group,
      'batch_count', 1
    ),
    queue_key,
    case
      when new.notification_type = 'new_message' then now() + interval '2 minutes'
      when email_group is not null then now() + interval '10 minutes'
      else now()
    end,
    group_key
  ) on conflict (dedupe_key) do nothing;
  return new;
end;
$function$;
revoke all on function public.queue_notification_email() from public, anon, authenticated;

comment on table public.client_briefings is 'Ora''s Monday Briefing: one per client per week. facts are computed by client_briefing_facts(); summary is Ora''s two sentences for Pro, Team and trial clients. Written by the client-briefing function.';
