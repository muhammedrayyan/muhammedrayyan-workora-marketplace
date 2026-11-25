-- A client profile may only point at a company the person owns or is an
-- active member of.
--
-- client_profiles.company_id is writable by its owner (onboarding links the
-- company it just created; accepting an invitation links the company joined).
-- Access itself is always checked against companies.owner_user_id and
-- company_members, so a stray link grants nothing, but it would let a client
-- show another (possibly verified) company's name on their own profile and in
-- admin review screens. Trusted service and migration writes (no JWT) are not
-- affected.
--
-- Re-runnable: every statement is idempotent.

create or replace function public.guard_client_company_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.company_id is null
    or (tg_op = 'UPDATE' and new.company_id is not distinct from old.company_id)
    or auth.uid() is null
    or public.is_admin() then
    return new;
  end if;
  if exists (
      select 1 from public.companies company
      where company.id = new.company_id and company.owner_user_id = new.user_id
    )
    or exists (
      select 1 from public.company_members member
      where member.company_id = new.company_id
        and member.user_id = new.user_id
        and member.status = 'active'
    ) then
    return new;
  end if;
  raise exception 'You can only link your profile to a company you own or have joined'
    using errcode = '42501';
end;
$$;

revoke all on function public.guard_client_company_link() from public, anon, authenticated;

drop trigger if exists guard_client_company_link on public.client_profiles;
create trigger guard_client_company_link
before insert or update of company_id on public.client_profiles
for each row
execute function public.guard_client_company_link();
