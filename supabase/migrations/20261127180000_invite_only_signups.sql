-- Invite-only sign-ups.
--
-- With the invite_only_signups flag on, a new account can only be created
-- with a valid founding-beta invite code. The browser shows the invitation
-- message and never asks Auth to create an account without a code, but the
-- rule lives here so a direct call to the Auth API cannot get around it.
--
-- The guard runs before Supabase Auth inserts the user:
--  * accounts created already confirmed (administrator provisioning, the
--    demo-data tool, the Auth admin API) are not sign-ups and pass;
--  * otherwise the sign-up must carry invite_code in its metadata, and
--    founding_invite_preview must call that code valid (not revoked, not
--    expired, uses left). The invite is redeemed after onboarding as before.
-- Existing members sign in as usual: signing in never inserts a user.
--
-- The flag starts off; administrators switch it from the feature flags page.

insert into public.feature_flags (flag_key, description, enabled, client_visible)
values (
  'invite_only_signups',
  'New accounts need a valid founding-beta invite code. Existing members sign in as usual.',
  false,
  true
)
on conflict (flag_key) do update
set description = excluded.description, client_visible = true;

create or replace function public.guard_invite_only_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is not null then
    return new;
  end if;
  if not coalesce((select enabled from public.feature_flags where flag_key = 'invite_only_signups'), false) then
    return new;
  end if;
  if public.founding_invite_preview(nullif(new.raw_user_meta_data ->> 'invite_code', '')) ->> 'status' = 'valid' then
    return new;
  end if;
  raise exception 'GoWorkora is accepting new members by invitation only'
    using errcode = 'P0001', hint = 'invite_only_signup';
end;
$$;

revoke all on function public.guard_invite_only_signup() from public, anon, authenticated;

drop trigger if exists guard_invite_only_signup on auth.users;
create trigger guard_invite_only_signup
  before insert on auth.users
  for each row execute function public.guard_invite_only_signup();
