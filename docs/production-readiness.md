# Production readiness (2026-11-27)

The full write-up (where files and data live, hosting and database options, release steps) was shared as a page; this note keeps the parts the repository depends on.

## Recommended setup
- **Database and backend:** a new Supabase project on the Pro plan in Sydney (`ap-southeast-2`) as production; the current project (`zjkoravrmiieclneepiy`, "Workora Development", Singapore) becomes staging. All 95 migrations rebuild the database from nothing. Server code stays in Supabase Edge Functions; no separate backend server.
- **Website hosting:** AWS S3 + CloudFront (`infra/aws/`, `.github/workflows/deploy-aws.yml`, enabled by the `AWS_DEPLOY_ENABLED` repository variable) for security headers; GitHub Pages stays as fallback until DNS moves.
- If production moves to a new project, update the project URL in `deploy-pages.yml`, `deploy-aws.yml`, the `GOWORKORA_SUPABASE_URL` repository variable, the publishable-key secrets, and the worker URLs in the `schedule_notification_workers` migration's cron jobs.

## Hardening in this release
- `20261127110000_revoke_anon_function_execute.sql`: signed-out callers can execute only 16 allowlisted SECURITY DEFINER functions (checked by `supabase/tests/anon_function_execute.sql`). A new function that signed-out visitors need must be granted to `anon` explicitly and added to both lists.
- `20261127120000_usd_only_currency.sql`: GoWorkora prices, charges and pays out in US dollars only. New jobs, proposals, offers, contracts and profile rates must be USD; records with no payment history were relabelled; contracts that already moved money keep their currency. The mobile app's currency lists still need the same change before it ships.
- `20261127140000_contract_work_board.sql`: the contract work board (`contract_tasks`, written only through `save_contract_task`, `set_contract_task_status` and `delete_contract_task`; published to Realtime so the contract page updates live). Checked by `supabase/tests/contract_work_board.sql` and `tests/contract-work-board.test.mjs`.
- `20261127150000_ai_contract_plan.sql` with the `ai-contract-plan` Edge Function: the client drafts milestones, "done means" checklists (`milestones.acceptance_criteria`, locked once a milestone leaves draft) and tasks from the job post, reviews them, then saves them with `apply_contract_plan`. Claude only proposes shares and day offsets; `supabase/functions/_shared/ai-plan.ts` computes every amount and date so the plan adds up exactly to the contract value left. Each call is logged in `ai_requests` (20 plans per client per day). Checked by `supabase/tests/ai_contract_plan.sql` and `tests/ai-contract-plan.test.mjs`.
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

## Stripe settlement currency
Payouts use separate charges and transfers: each release is a transfer funded by the milestone's original charge, and Stripe requires the transfer currency to match the currency that charge settled in. `stripe-release-milestone` reads the charge's balance transaction and sends the freelancer the same share of the settled amount, in the settled currency (`supabase/functions/_shared/settlement.ts`, tested in `tests/stripe-settlement.test.mjs`). On a USD-settling account that is simply the USD net. The test account is registered in the UAE and settles in AED, so test freelancers receive AED (US$1,200 settled as AED 4,407.30; the 90% release was AED 3,966.57). The ledger keeps the USD amounts. For production, a Stripe account that settles in USD avoids the conversion and its fees, and a US account supports cross-border payouts to freelancers.

## AI features
- Model `claude-opus-5-5` through the official TypeScript SDK (`npm:@anthropic-ai/sdk@1.8.0`) with structured JSON output and server-side refusal fallbacks (`fallbacks: "default"`).
- Production needs its own Anthropic API key, stored as the Edge Function secret `ANTHROPIC_API_KEY` (`supabase secrets set ANTHROPIC_API_KEY=...`), separate from the local demo key, with billing and a monthly spend limit set in the Anthropic Console.
- A contract plan takes about 30–40 seconds and costs about US$0.05 (roughly 1.4k input and 2.3k output tokens).
