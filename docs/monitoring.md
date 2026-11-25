# Site monitoring

GoWorkora is checked every 15 minutes by the **GoWorkora site health** workflow
(`.github/workflows/site-health.yml`). The checks live in
`scripts/site-health.mjs`, a dependency-free Node script, and are unit-tested in
`tests/site-health.test.mjs` with a fake `fetch` (no network).

The checks are read-only: they only send `GET` and `OPTIONS` requests, and
never sign in or write anything.

## What is checked

| Check | Passes when |
| --- | --- |
| `homepage` | `https://www.goworkora.com/` returns 200, contains the app shell marker `id="goworkora-base"`, and serves a Content-Security-Policy (response header or `<meta http-equiv>` tag; GitHub Pages can only do the meta tag). |
| `apex-redirect` | `https://goworkora.com/` answers with a 3xx redirect to `https://www.goworkora.com`. |
| `tls-certificate` | The certificate for `www.goworkora.com` is trusted and valid for more than 14 days. |
| `page-login`, `page-find-talent` | `/login` and `/find-talent` return 200 with the app shell (not GitHub's own 404 page). |
| `runtime-config` | `/config.js` (written by `scripts/generate-goworkora-config.mjs`) defines `WORKORA_CONFIG` with `environment: "production"` and the production Supabase URL. |
| `supabase-auth` | `GET {SUPABASE_URL}/auth/v1/health` with the publishable `apikey` returns 200. |
| `supabase-rest` | `GET {SUPABASE_URL}/rest/v1/skills?select=id&is_active=eq.true&limit=1` returns 200 and a JSON array. It is the same anonymous read the logged-out homepage makes (RLS policy `skills_select_active`). |
| `edge-functions` | A CORS preflight (`OPTIONS`) to the `public-page-actions` function returns 2xx and allows the `https://www.goworkora.com` origin. The shared preflight helper answers before any handler code runs, so nothing is invoked. |

Every request has a 10 second timeout, and every check is retried once after
3 seconds before it counts as failed. The checks run in parallel; the worst
case is well under a minute, and the workflow caps the script at 150 seconds.

### Configuration

Nothing needs to be configured. The script defaults to the production site and
the production Supabase project. Optional overrides (environment variables):

- `GOWORKORA_SUPABASE_URL` – expected Supabase URL (the workflow passes the
  repository variable of the same name when it is set).
- `GOWORKORA_SUPABASE_PUBLISHABLE_KEY` – the key used for the Supabase checks.
  When unset, the script reads the publishable key from the live `config.js`,
  which is public anyway. The workflow passes the repository variable
  `GOWORKORA_PRODUCTION_SUPABASE_PUBLISHABLE_KEY` if one exists.
- `GOWORKORA_SITE_URL` – site to check (default `https://www.goworkora.com`).

## How alerts arrive

When any check fails, the workflow opens a GitHub issue labelled `site-down`
titled `GoWorkora is down: <failed checks>`, with a table of every check, the
failure details, the time, and a link to the workflow run. GitHub emails the
repository owner about new issues and comments, so no extra accounts are needed.

- While the outage continues, the workflow comments on the same open issue
  whenever the set of failing checks changes. It does not comment again when
  the same checks are still failing, so a long outage does not send an email
  every 15 minutes. The run's summary page always shows the latest result.
- When every check passes again, it posts a "Recovered" comment and closes the
  issue.
- The `site-down` label is created automatically the first time it is needed.

To make sure the emails reach you, check
**GitHub → Settings → Notifications**: "Watching" must be on for the repository
(or at least "Issues"), with email delivery enabled. Owners watch their own
repositories by default.

## Running it locally

```sh
node scripts/site-health.mjs            # readable report, exit code 1 if anything fails
node scripts/site-health.mjs --json     # machine-readable report
node scripts/site-health.mjs --report /tmp/site-health.json
```

The script itself never creates issues or sends alerts; only the workflow's
alert step does. To run the scheduled workflow by hand without touching
issues, use **Actions → GoWorkora site health → Run workflow** and tick
**dry_run**.

Tests: `node --test tests/site-health.test.mjs`.

## How to silence it

- **During planned maintenance:** disable the workflow (Actions → GoWorkora
  site health → "…" → Disable workflow, or
  `gh workflow disable site-health.yml`). Re-enable it afterwards; the next run
  closes any open issue once the site is healthy.
- **For an outage you already know about:** keep the issue open. Repeated
  failures of the same checks do not post new comments. Unsubscribe from that
  single issue if you want no further emails about it.
- **To stop monitoring entirely:** delete `.github/workflows/site-health.yml`.

GitHub also pauses scheduled workflows after 60 days without repository
activity; re-enable it from the Actions tab if that happens.
