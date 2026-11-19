-- Security hardening, round 2 (pre-launch review follow-ups).
--
-- 1. GoSpark webhooks: a delivery that failed once was recorded as 'failed'
--    and every Stripe retry was then answered as a duplicate, so the buyer
--    never received their credits. Failed/received events are now retried.
-- 2. Companies: owners could set their own verification_status to
--    'verified' (which also made the company publicly readable).
-- 3. Jobs: clients could set application_credit_cost (GoSpark price) to 0.
-- 4. The *_for_testing contract/milestone RPCs let any client mark a
--    contract active and milestones funded without money moving. They are
--    no longer callable from the browser.
-- 5. Analytics: the flood guard was keyed on a caller-chosen session id.
--    A global per-minute cap now bounds total inserts.
-- 6. ensure_gospark_account was only revoked from PUBLIC; Supabase grants
--    EXECUTE to anon/authenticated directly, so revoke those too.
--
-- Write guards treat a NULL auth.uid() (service role, migrations, trusted
-- SECURITY DEFINER callers acting without a user) or an administrator as
-- privileged, matching guard_freelancer_system_fields.

-- 1. Retry failed GoSpark webhook events ------------------------------------

create or replace function public.process_gospark_webhook_event(
  p_provider_event_id text,
  p_event_type text,
  p_object_id text,
  p_livemode boolean,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  purchase_id uuid;
  purchase_record public.gospark_purchases%rowtype;
  account_record public.gospark_accounts%rowtype;
  event_status text;
  inserted_count integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_livemode then raise exception 'Live GoSpark events are disabled' using errcode = '42501'; end if;

  insert into public.gospark_webhook_events (
    provider_event_id, event_type, object_id, livemode, payload
  ) values (p_provider_event_id, p_event_type, p_object_id, p_livemode, coalesce(p_payload, '{}'::jsonb))
  on conflict (provider_event_id) do nothing;
  get diagnostics inserted_count = row_count;
  if inserted_count = 0 then
    select status into event_status from public.gospark_webhook_events
    where provider_event_id = p_provider_event_id for update;
    if event_status in ('processed', 'ignored') then
      return jsonb_build_object('processed', true, 'duplicate', true, 'status', 'duplicate');
    end if;
    update public.gospark_webhook_events
    set status = 'received', error_message = null, processed_at = null
    where provider_event_id = p_provider_event_id;
  end if;

  begin
    purchase_id := nullif(p_payload ->> 'goworkora_gospark_purchase_id', '')::uuid;
    if purchase_id is null then
      update public.gospark_webhook_events set status = 'ignored', processed_at = now()
      where provider_event_id = p_provider_event_id;
      return jsonb_build_object('processed', true, 'duplicate', false, 'status', 'ignored');
    end if;

    select * into purchase_record from public.gospark_purchases where id = purchase_id for update;
    if not found then raise exception 'GoSpark purchase not found' using errcode = 'P0002'; end if;

    if p_event_type in ('checkout.session.completed', 'payment_intent.succeeded') then
      if p_event_type = 'checkout.session.completed'
        and coalesce(p_payload ->> 'payment_status', '') <> 'paid' then
        update public.gospark_webhook_events set status = 'ignored', processed_at = now()
        where provider_event_id = p_provider_event_id;
        return jsonb_build_object('processed', true, 'duplicate', false, 'status', 'awaiting_payment');
      end if;
      if p_payload ? 'amount_total'
        and (p_payload ->> 'amount_total')::integer <> purchase_record.amount_minor then
        raise exception 'GoSpark purchase amount mismatch' using errcode = '23514';
      end if;
      if p_payload ? 'amount_received'
        and (p_payload ->> 'amount_received')::integer <> purchase_record.amount_minor then
        raise exception 'GoSpark purchase amount mismatch' using errcode = '23514';
      end if;
      if coalesce(p_payload ->> 'currency', lower(purchase_record.currency)) <> lower(purchase_record.currency) then
        raise exception 'GoSpark purchase currency mismatch' using errcode = '23514';
      end if;

      account_record := public.ensure_gospark_account(purchase_record.user_id);
      select * into account_record
      from public.gospark_accounts
      where user_id = purchase_record.user_id
      for update;
      insert into public.gospark_ledger (
        user_id, delta, balance_after, entry_type, description, purchase_id, idempotency_key
      ) values (
        purchase_record.user_id, purchase_record.credits,
        account_record.balance + purchase_record.credits,
        'purchase', 'GoSparks purchased through Stripe test checkout.',
        purchase_record.id, 'purchase:' || purchase_record.id::text
      ) on conflict (idempotency_key) do nothing;
      get diagnostics inserted_count = row_count;
      if inserted_count = 1 then
        update public.gospark_accounts
        set balance = balance + purchase_record.credits,
            lifetime_purchased = lifetime_purchased + purchase_record.credits,
            updated_at = now()
        where user_id = purchase_record.user_id;
      end if;
      update public.gospark_purchases
      set status = 'succeeded',
          stripe_payment_intent_id = coalesce(stripe_payment_intent_id, nullif(p_payload ->> 'payment_intent_id', '')),
          failure_code = null, failure_message = null,
          completed_at = coalesce(completed_at, now()), updated_at = now()
      where id = purchase_record.id;
    elsif p_event_type = 'payment_intent.payment_failed' then
      update public.gospark_purchases
      set status = 'failed', failure_code = left(p_payload ->> 'failure_code', 120),
          failure_message = left(p_payload ->> 'failure_message', 1000), updated_at = now()
      where id = purchase_record.id and status <> 'succeeded';
    else
      update public.gospark_webhook_events set status = 'ignored', processed_at = now()
      where provider_event_id = p_provider_event_id;
      return jsonb_build_object('processed', true, 'duplicate', false, 'status', 'ignored');
    end if;

    update public.gospark_webhook_events set status = 'processed', processed_at = now()
    where provider_event_id = p_provider_event_id;
    return jsonb_build_object('processed', true, 'duplicate', false, 'status', 'processed');
  exception when others then
    update public.gospark_webhook_events
    set status = 'failed', error_message = left(sqlerrm, 1000), processed_at = now()
    where provider_event_id = p_provider_event_id;
    return jsonb_build_object('processed', false, 'duplicate', false, 'status', 'failed');
  end;
end;
$$;

-- 2. Company verification is administrator-managed --------------------------

create or replace function public.guard_company_verification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    new.verification_status := 'unverified';
  elsif new.verification_status is distinct from old.verification_status then
    raise exception 'Company verification is managed by GoWorkora administrators' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists companies_guard_verification on public.companies;
create trigger companies_guard_verification
before insert or update of verification_status on public.companies
for each row execute function public.guard_company_verification();

-- 3. GoSpark application price is administrator-managed ---------------------

create or replace function public.guard_job_application_credit_cost()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    new.application_credit_cost := 4;
  elsif new.application_credit_cost is distinct from old.application_credit_cost then
    raise exception 'The GoSpark application price is managed by GoWorkora administrators' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists jobs_guard_application_credit_cost on public.jobs;
create trigger jobs_guard_application_credit_cost
before insert or update of application_credit_cost on public.jobs
for each row execute function public.guard_job_application_credit_cost();

-- 4. Simulated funding is not available to browser sessions -----------------

revoke all on function public.activate_contract_for_testing(uuid) from public, anon, authenticated;
revoke all on function public.fund_milestone_for_testing(uuid) from public, anon, authenticated;

-- 5. Global analytics flood guard ----------------------------------------------

create or replace function public.guard_analytics_event_volume()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Silently drop events beyond 600 per minute across all visitors so a
  -- scripted caller cannot grow the table without bound.
  if (
    select count(*) from public.analytics_events event
    where event.occurred_at > now() - interval '1 minute'
  ) >= 600 then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists analytics_events_volume_guard on public.analytics_events;
create trigger analytics_events_volume_guard
before insert on public.analytics_events
for each row execute function public.guard_analytics_event_volume();

-- 6. Explicit role revokes ---------------------------------------------------

revoke all on function public.ensure_gospark_account(uuid) from public, anon, authenticated;

revoke all on function public.guard_company_verification() from public, anon, authenticated;
revoke all on function public.guard_job_application_credit_cost() from public, anon, authenticated;
revoke all on function public.guard_analytics_event_volume() from public, anon, authenticated;
