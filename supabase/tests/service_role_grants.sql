begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(4);

select is(
  (select array_agg(c.relname::text order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
     and not (has_table_privilege('service_role', c.oid, 'select') and has_table_privilege('service_role', c.oid, 'insert')
       and has_table_privilege('service_role', c.oid, 'update') and has_table_privilege('service_role', c.oid, 'delete'))),
  null,
  'server-side code can read and write every public table'
);

select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and not has_function_privilege('service_role', p.oid, 'execute')),
  null,
  'server-side code can call every public function'
);

-- Objects created later inherit the grants, whatever the platform defaults are.
create table public.service_role_grant_probe (id int primary key);
create function public.service_role_grant_probe_fn() returns int language sql as 'select 1';
select ok(has_table_privilege('service_role', 'public.service_role_grant_probe', 'select, insert, update, delete'), 'new tables reach service_role');
select ok(has_function_privilege('service_role', 'public.service_role_grant_probe_fn()', 'execute'), 'new functions reach service_role');

select * from finish();
rollback;
