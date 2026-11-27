begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(10);

set local role anon;
select is((public.join_waitlist('  Someone@Example.COM ', 'client')) ->> 'received', 'true', 'a visitor can join the waitlist');
select is((public.join_waitlist('someone@example.com', 'freelancer')) ->> 'received', 'true', 'joining twice gives the same answer');
select is((public.join_waitlist('bot@example.com', 'client', 'http://spam.example')) ->> 'received', 'true', 'bots get a quiet success');
select throws_ok($$select public.join_waitlist('not-an-email', 'client')$$, '22023', 'Enter a valid email address.', 'invalid emails are refused');
select throws_ok($$select * from public.waitlist_entries$$, '42501', null, 'visitors cannot read the list');
select throws_ok($$select public.admin_waitlist()$$, '42501', null, 'visitors cannot call the admin list');
reset role;

select is((select count(*)::int from public.waitlist_entries where email = 'someone@example.com'), 1, 'emails are stored once, trimmed and lower-cased');
select is((select role_interest from public.waitlist_entries where email = 'someone@example.com'), 'client', 'a repeat sign-up does not change the entry');
select is((select count(*)::int from public.waitlist_entries where email = 'bot@example.com'), 0, 'bot submissions are not stored');
select ok(has_function_privilege('anon', 'public.join_waitlist(text,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_set_waitlist_status(uuid,text,text)', 'execute'),
  'only joining is open to signed-out visitors');

select * from finish();
rollback;
