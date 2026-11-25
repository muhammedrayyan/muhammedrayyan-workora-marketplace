-- Owner chooses their own account details after confirming their email.
--
-- GoWorkora's sign-up sends no profile details before the email is verified;
-- the account type, name and headline are chosen afterwards. But anyone can
-- call the Auth API with someone else's email plus metadata (role, name,
-- headline). The account stays unconfirmed, yet a pending profile is created
-- from that metadata, and when the real owner later confirms with an emailed
-- code they would inherit a stranger's account type (which cannot be changed)
-- and details.
--
-- At the moment of first confirmation:
--   * profile-shaping metadata keys are removed (BEFORE trigger, extending the
--     password wipe from 20261125100000). Auth writes the metadata it holds in
--     memory again right after confirming, so once confirmed those keys can
--     also never be re-added to an account that does not already carry them;
--     the product never writes them after sign-up (account type comes from
--     choose_account_role), and
--   * a profile created before confirmation that never finished onboarding is
--     removed, so the owner goes to the normal account-type choice. This runs
--     before sync_workora_profile_after_auth_change (triggers fire in name
--     order) and never blocks confirmation: if anything references the row,
--     it is left as it was.
--
-- Re-runnable: every statement is idempotent.

create or replace function public.clear_password_set_before_email_confirmation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_keys text[] := array['role', 'full_name', 'display_name', 'headline', 'organization', 'location', 'bio'];
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null then
    if coalesce(new.encrypted_password, '') <> '' then
      new.encrypted_password := '';
    end if;
    new.raw_user_meta_data := coalesce(new.raw_user_meta_data, '{}'::jsonb) - profile_keys;
  elsif new.email_confirmed_at is not null
    and not coalesce(old.raw_user_meta_data, '{}'::jsonb) ?| profile_keys then
    new.raw_user_meta_data := coalesce(new.raw_user_meta_data, '{}'::jsonb) - profile_keys;
  end if;
  return new;
end;
$$;

revoke all on function public.clear_password_set_before_email_confirmation() from public, anon, authenticated;

drop trigger if exists clear_password_set_before_email_confirmation on auth.users;
create trigger clear_password_set_before_email_confirmation
before update of email_confirmed_at, raw_user_meta_data on auth.users
for each row
execute function public.clear_password_set_before_email_confirmation();

create or replace function public.reset_profile_created_before_confirmation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null
    and exists (
      select 1 from public.profiles profile
      where profile.id = new.id
        and profile.role in ('client', 'freelancer')
        and not coalesce(profile.onboarding_completed, false)
    ) then
    begin
      delete from public.client_profiles where user_id = new.id;
      delete from public.freelancer_profiles where user_id = new.id;
      delete from public.profiles where id = new.id;
    exception when others then
      -- Confirmation must never fail; keep the row if something depends on it.
      null;
    end;
  end if;
  return null;
end;
$$;

revoke all on function public.reset_profile_created_before_confirmation() from public, anon, authenticated;

drop trigger if exists reset_profile_created_before_confirmation on auth.users;
create trigger reset_profile_created_before_confirmation
after update of email_confirmed_at on auth.users
for each row
execute function public.reset_profile_created_before_confirmation();
