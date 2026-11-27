begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(10);

select is(
  (select array_agg(tgrelid::regclass::text order by tgrelid::regclass::text)
   from pg_trigger where tgname = 'require_usd_currency' and not tgisinternal),
  array['client_profiles', 'contracts', 'freelancer_profiles', 'jobs', 'proposal_offers', 'proposals'],
  'every table that sets a price requires USD'
);

select is(
  (select count(*)::int from information_schema.columns
   where table_schema = 'public' and column_name = 'currency'
     and table_name in ('jobs', 'proposals', 'proposal_offers', 'contracts', 'milestones')
     and column_default like '''USD''%'),
  5,
  'pricing tables default to USD'
);

-- Exercise the trigger on a scratch table so the test needs no fixtures.
create temporary table usd_probe (id int primary key, currency text, note text);
create trigger require_usd_currency before insert or update of currency on usd_probe
  for each row execute function public.require_usd_currency('currency');

select lives_ok($$insert into usd_probe values (1, 'USD', 'new')$$, 'USD rows can be created');
select throws_ok($$insert into usd_probe values (2, 'AUD', 'new')$$, '23514',
  'GoWorkora payments are in US dollars (USD) only', 'other currencies are rejected');
select throws_ok($$insert into usd_probe values (3, null, 'new')$$, '23514', null, 'a missing currency is rejected');
select throws_ok($$update usd_probe set currency = 'NZD' where id = 1$$, '23514', null, 'switching away from USD is rejected');

-- Contracts with payment history keep their original currency and stay usable.
alter table usd_probe disable trigger require_usd_currency;
insert into usd_probe values (4, 'AUD', 'legacy');
alter table usd_probe enable trigger require_usd_currency;
select lives_ok($$update usd_probe set note = 'still editable' where id = 4$$, 'legacy rows keep working');
select lives_ok($$update usd_probe set currency = 'AUD' where id = 4$$, 'rewriting the same legacy currency is allowed');
select lives_ok($$update usd_probe set currency = 'USD' where id = 4$$, 'legacy rows can move to USD');

select is(
  (select count(*)::int from public.jobs j
   where j.currency <> 'USD'
     and not exists (
       select 1 from public.contracts c join public.payment_transactions t on t.contract_id = c.id
       where c.job_id = j.id
     )),
  0,
  'only jobs whose contracts have payment history are still in another currency'
);

select * from finish();
rollback;
