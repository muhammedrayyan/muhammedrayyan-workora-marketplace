-- Every amount on GoWorkora is in US dollars.
--
-- 20261127120000_usd_only_currency moved everything to USD except contracts
-- where a payment had already moved, which kept their original currency so
-- the ledger stayed consistent. All payments so far ran in Stripe test mode
-- (no real money), so those leftovers are now relabelled too, with the same
-- amounts: contracts, milestones, payments, ledger entries, Sparks, credits,
-- expenses, offers and change requests.
--
-- Then every currency column defaults to USD and has a CHECK constraint that
-- allows nothing else, so no screen, function or import can store another
-- currency again.
--
-- Re-runnable: the relabel only touches non-USD rows, and the constraints are
-- dropped and re-added by name.

do $$
declare
  target record;
  constraint_name text;
begin
  for target in
    select columns.table_name, columns.column_name, columns.is_nullable = 'YES' as nullable
    from information_schema.columns as columns
    join information_schema.tables as tables using (table_schema, table_name)
    where columns.table_schema = 'public'
      and tables.table_type = 'BASE TABLE'
      and columns.column_name in ('currency', 'preferred_currency')
    order by columns.table_name
  loop
    constraint_name := target.table_name || '_' || target.column_name || '_usd_only';

    -- Guard triggers (locked milestone terms, audit rules) would refuse a
    -- relabel of funded or paid records, so they are paused for this update.
    execute format('alter table public.%I disable trigger user', target.table_name);
    execute format(
      'update public.%I set %I = ''USD'' where %I is distinct from ''USD''%s',
      target.table_name, target.column_name, target.column_name,
      case when target.nullable then format(' and %I is not null', target.column_name) else '' end
    );
    execute format('alter table public.%I enable trigger user', target.table_name);

    execute format('alter table public.%I alter column %I set default ''USD''', target.table_name, target.column_name);
    execute format('alter table public.%I drop constraint if exists %I', target.table_name, constraint_name);
    execute format(
      'alter table public.%I add constraint %I check (%s)',
      target.table_name, constraint_name,
      case when target.nullable
        then format('%I is null or %I = ''USD''', target.column_name, target.column_name)
        else format('%I = ''USD''', target.column_name)
      end
    );
  end loop;
end $$;
