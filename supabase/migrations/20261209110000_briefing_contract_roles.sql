-- The Monday briefing listed every company contract for any team member, with
-- actions such as "Fund milestone", even for recruiters and viewers, who can't
-- open contracts. Company contracts now follow can_access_contract's roles.
-- Everything else is unchanged from 20261202100000_monday_briefing.sql.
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
  -- Company contracts only for the roles that can open them (as can_access_contract):
  -- owner, admin, hiring manager and billing. Recruiters and viewers still see company tasks.
  select coalesce(array_agg(contract.id), '{}') into contract_ids from public.contracts contract
  where contract.client_user_id = p_user_id
    or (company is not null and contract.company_id = company and (
      exists (select 1 from public.companies owned where owned.id = company and owned.owner_user_id = p_user_id)
      or exists (select 1 from public.company_members member
        where member.company_id = company and member.user_id = p_user_id and member.status = 'active'
          and member.role in ('owner', 'admin', 'hiring_manager', 'billing'))));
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
