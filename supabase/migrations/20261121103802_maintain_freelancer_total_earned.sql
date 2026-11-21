-- Keep freelancer_profiles.total_earned_minor in step with released payments.
--
-- Like Upwork's "Total earned", the figure is the gross amount clients have
-- released to the freelancer (before the GoWorkora fee). It is recomputed from
-- succeeded release transactions whenever a release is recorded or reversed,
-- so retries and webhook replays cannot double count.

create or replace function public.refresh_freelancer_total_earned(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null then
    return;
  end if;
  perform set_config('workora.allow_freelancer_system_update', 'on', true);
  update public.freelancer_profiles profile
  set total_earned_minor = coalesce((
        select sum(transaction.amount_minor)
        from public.payment_transactions transaction
        where transaction.payee_user_id = p_user_id
          and transaction.transaction_type = 'release'
          and transaction.status = 'succeeded'
      ), 0),
      updated_at = now()
  where profile.user_id = p_user_id
    and profile.total_earned_minor is distinct from coalesce((
        select sum(transaction.amount_minor)
        from public.payment_transactions transaction
        where transaction.payee_user_id = p_user_id
          and transaction.transaction_type = 'release'
          and transaction.status = 'succeeded'
      ), 0);
  perform set_config('workora.allow_freelancer_system_update', 'off', true);
end;
$$;

revoke all on function public.refresh_freelancer_total_earned(uuid) from public, anon, authenticated;

create or replace function public.sync_freelancer_total_earned()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.transaction_type = 'release'
    and (tg_op = 'INSERT' or new.status is distinct from old.status) then
    perform public.refresh_freelancer_total_earned(new.payee_user_id);
  end if;
  return new;
end;
$$;

revoke all on function public.sync_freelancer_total_earned() from public, anon, authenticated;

drop trigger if exists payment_transactions_sync_total_earned on public.payment_transactions;
create trigger payment_transactions_sync_total_earned
after insert or update of status on public.payment_transactions
for each row
execute function public.sync_freelancer_total_earned();

-- Backfill every freelancer from existing release history.
select public.refresh_freelancer_total_earned(profile.user_id)
from public.freelancer_profiles profile;
