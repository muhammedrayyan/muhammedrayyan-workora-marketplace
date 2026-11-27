-- GoWorkora prices, charges and pays out in US dollars only.
--
-- 1. Records where no money has moved are relabelled to USD with the same
--    amounts. A contract with any payment transaction keeps its original
--    currency (with its job, proposals and offers) so the payment and ledger
--    history stays consistent.
-- 2. New jobs, proposals, offers, contracts and profile rates must be USD.
--    Milestones already have to match their contract's currency.
--
-- Re-runnable: the relabel only touches non-USD rows and the triggers are
-- replaced in place.

create temporary table usd_legacy_contracts on commit drop as
select distinct contract.id, contract.job_id, contract.proposal_id
from public.contracts as contract
join public.payment_transactions as tx on tx.contract_id = contract.id
where contract.currency <> 'USD';

alter table public.milestones disable trigger user;
update public.milestones
set currency = 'USD'
where currency <> 'USD'
  and contract_id not in (select id from usd_legacy_contracts);
alter table public.milestones enable trigger user;

alter table public.contracts disable trigger user;
update public.contracts
set currency = 'USD'
where currency <> 'USD'
  and id not in (select id from usd_legacy_contracts);
alter table public.contracts enable trigger user;

alter table public.proposal_offers disable trigger user;
update public.proposal_offers
set currency = 'USD'
where currency <> 'USD'
  and proposal_id not in (select proposal_id from usd_legacy_contracts where proposal_id is not null);
alter table public.proposal_offers enable trigger user;

alter table public.proposals disable trigger user;
update public.proposals
set currency = 'USD'
where currency <> 'USD'
  and id not in (select proposal_id from usd_legacy_contracts where proposal_id is not null);
alter table public.proposals enable trigger user;

alter table public.jobs disable trigger user;
update public.jobs
set currency = 'USD'
where currency <> 'USD'
  and id not in (select job_id from usd_legacy_contracts);
alter table public.jobs enable trigger user;

alter table public.freelancer_profiles disable trigger user;
update public.freelancer_profiles set currency = 'USD' where currency is distinct from 'USD';
alter table public.freelancer_profiles enable trigger user;

alter table public.client_profiles disable trigger user;
update public.client_profiles set preferred_currency = 'USD' where preferred_currency is distinct from 'USD';
alter table public.client_profiles enable trigger user;

alter table public.jobs alter column currency set default 'USD';
alter table public.proposals alter column currency set default 'USD';
alter table public.proposal_offers alter column currency set default 'USD';
alter table public.contracts alter column currency set default 'USD';
alter table public.milestones alter column currency set default 'USD';

-- tg_argv[0] names the currency column. Only new rows and currency changes
-- are checked, so legacy contracts with payment history keep working.
create or replace function public.require_usd_currency()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  next_currency text := to_jsonb(new) ->> tg_argv[0];
begin
  if (tg_op = 'INSERT' or next_currency is distinct from (to_jsonb(old) ->> tg_argv[0]))
    and next_currency is distinct from 'USD' then
    raise exception 'GoWorkora payments are in US dollars (USD) only' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists require_usd_currency on public.jobs;
create trigger require_usd_currency before insert or update of currency on public.jobs
  for each row execute function public.require_usd_currency('currency');
drop trigger if exists require_usd_currency on public.proposals;
create trigger require_usd_currency before insert or update of currency on public.proposals
  for each row execute function public.require_usd_currency('currency');
drop trigger if exists require_usd_currency on public.proposal_offers;
create trigger require_usd_currency before insert or update of currency on public.proposal_offers
  for each row execute function public.require_usd_currency('currency');
drop trigger if exists require_usd_currency on public.contracts;
create trigger require_usd_currency before insert or update of currency on public.contracts
  for each row execute function public.require_usd_currency('currency');
drop trigger if exists require_usd_currency on public.freelancer_profiles;
create trigger require_usd_currency before insert or update of currency on public.freelancer_profiles
  for each row execute function public.require_usd_currency('currency');
drop trigger if exists require_usd_currency on public.client_profiles;
create trigger require_usd_currency before insert or update of preferred_currency on public.client_profiles
  for each row execute function public.require_usd_currency('preferred_currency');
