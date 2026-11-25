# Optional password sign-in

Emailed codes remain the main way in. Every account is still created and
confirmed with a code (see `otp-security-hardening.md`). After that, a member
can add a password in **Settings → Security** and use it on the login screen
("Have a password? Sign in with it"). A forgotten password is recovered by
signing in with a code and setting a new one; there is no separate reset email.

## What protects it

| Risk | Protection | Where |
|---|---|---|
| Weak or guessable passwords | 10+ characters, ≤72 bytes (bcrypt limit), not the email, not one repeated character | `validateNewPassword` in `features/auth/flow.js`; Auth `minimum_password_length = 10` |
| Passwords leaked elsewhere | Supabase leaked-password check (HaveIBeenPwned), when enabled in the dashboard | Hosted setting, Pro plan |
| Probing which emails have accounts | Every failed password sign-in shows the same message | `classifyPasswordError` |
| Someone pre-registers your email with their password | A password that existed before the first email confirmation is wiped when the owner confirms | `clear_password_set_before_email_confirmation` trigger on `auth.users` |
| A stranger pre-fills your account type, name or headline | Those details are dropped at first confirmation (and can't be re-added afterwards), and a profile created before confirmation is removed, so you choose your own account type | `20261125130000_reset_unconfirmed_signup_details.sql` |
| Stolen old session used to change the password | Supabase "secure password change": a session older than 24 hours must enter an emailed code first | Auth `secure_password_change = true` |
| Other devices still signed in after a change | Saving a password signs out every other session | `signOut({ scope: "others" })` in Security settings |
| Administrator "view as user" setting a password | Blocked in the database while a view is open; the form is also hidden | `block_password_change_during_admin_view` trigger |
| Administrator accounts | A password only gives AAL1; admin areas still need the authenticator code | Existing MFA checks |
| Password guessing by bots | Hosted per-IP sign-in rate limit; Turnstile CAPTCHA recommended | Hosted settings |

## Hosted-project settings (Supabase dashboard)

Authentication → Sign In / Providers → Email:

1. **Confirm email: ON.** Without it, anyone could create a confirmed account
   for someone else's email by calling the Auth API with a password.
2. **Secure password change: ON.**
3. **Minimum password length: 10.**
4. **Prevent use of leaked passwords: ON** (needs the Pro plan).

Authentication → Rate Limits: keep "sign-ups and sign-ins" at 30 per 5 minutes
per IP or lower. Authentication → Attack Protection: enable Turnstile once keys exist.

## Tests

- `tests/password-sign-in.test.mjs`: validation, identical failure messages, nonce flow, UI wiring, config.
- `supabase/tests/password_sign_in_safety.sql`: both `auth.users` triggers.
- Manual attack run against the local stack (pre-registration takeover, email
  probing, weak password, stale-session change, view-as change, sign out others).
