# Production readiness (2026-11-26)

The full write-up (where files and data live, hosting and database options, release steps) was shared as a page; this note keeps the parts the repository depends on.

## Recommended setup
- **Database and backend:** a new Supabase project on the Pro plan in Sydney (`ap-southeast-2`) as production; the current project (`zjkoravrmiieclneepiy`, "Workora Development", Singapore) becomes staging. All 91 migrations rebuild the database from nothing. Server code stays in Supabase Edge Functions; no separate backend server.
- **Website hosting:** AWS S3 + CloudFront (`infra/aws/`, `.github/workflows/deploy-aws.yml`, enabled by the `AWS_DEPLOY_ENABLED` repository variable) for security headers; GitHub Pages stays as fallback until DNS moves.
- If production moves to a new project, update the project URL in `deploy-pages.yml`, `deploy-aws.yml`, the `GOWORKORA_SUPABASE_URL` repository variable, the publishable-key secrets, and the worker URLs in the `schedule_notification_workers` migration's cron jobs.

## Hardening in this release
- `20261127110000_revoke_anon_function_execute.sql`: signed-out callers can execute only 16 allowlisted SECURITY DEFINER functions (checked by `supabase/tests/anon_function_execute.sql`). A new function that signed-out visitors need must be granted to `anon` explicitly and added to both lists.
- The Supabase client is self-hosted at `public/goworkora/vendor/supabase-js-2.110.6.js`; the CSP allows scripts only from `'self'` (checked by `tests/self-hosted-scripts.test.mjs`).

## Rebuilding the Supabase client bundle
In an empty scratch folder:

```sh
npm init -y && npm install --ignore-scripts @supabase/supabase-js@<version>
printf 'export { createClient } from "@supabase/supabase-js";\n' > entry.mjs
NODE_PATH=$PWD/node_modules <repo>/node_modules/.bin/esbuild entry.mjs --bundle --format=esm \
  --platform=browser --target=es2020 --minify --outfile=<repo>/public/goworkora/vendor/supabase-js-<version>.js
```

Keep the licence header line, update the import in `public/goworkora/main.js`, bump its `?v=` key in `index.html`, then `npm run static:sync`.
