-- Optional password sign-in: database-side protections.
--
-- GoWorkora creates and confirms every account with an emailed code. Members
-- can add a password afterwards in Security settings. Two things must never
-- work, whatever the browser does:
--
--   1. Pre-registration takeover. Anyone can call the Auth API's sign-up
--      endpoint with someone else's email and a password. The account stays
--      unconfirmed, but if the real owner later confirms it with an emailed
--      code, the stranger's password would still open it. A password that
--      exists before the email is first confirmed is therefore wiped at the
--      moment of confirmation. The product never sets a password before
--      confirmation, so real members are unaffected.
--
--   2. Password changes during "view as user". A view session is a real
--      session for the member's account, and Auth API writes do not pass
--      through the read-only guard on public tables. While an administrator
--      view of an account is open, its password cannot be set or changed.
--
-- Re-runnable: every statement is idempotent.

create or replace function public.clear_password_set_before_email_confirmation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.email_confirmed_at is null
    and new.email_confirmed_at is not null
    and coalesce(new.encrypted_password, '') <> '' then
    new.encrypted_password := '';
  end if;
  return new;
end;
$$;

revoke all on function public.clear_password_set_before_email_confirmation() from public, anon, authenticated;

drop trigger if exists clear_password_set_before_email_confirmation on auth.users;
create trigger clear_password_set_before_email_confirmation
before update of email_confirmed_at on auth.users
for each row
execute function public.clear_password_set_before_email_confirmation();

create or replace function public.block_password_change_during_admin_view()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password
    and exists (
      select 1 from public.admin_view_sessions view_session
      where view_session.target_user_id = new.id
        and view_session.ended_at is null
        and view_session.expires_at > now()
    ) then
    raise exception 'The password cannot be changed while an administrator is viewing this account.'
      using errcode = '42501', hint = 'workora_view_only';
  end if;
  return new;
end;
$$;

revoke all on function public.block_password_change_during_admin_view() from public, anon, authenticated;

drop trigger if exists block_password_change_during_admin_view on auth.users;
create trigger block_password_change_during_admin_view
before update of encrypted_password on auth.users
for each row
execute function public.block_password_change_during_admin_view();
