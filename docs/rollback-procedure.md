# GoWorkora rollback procedure

Status: written 2026-12-17. **None of these procedures has been rehearsed against production.** Steps marked
"verified" were checked against the repository or the AWS template; the rest are untested. Rehearse the website
rollback on a quiet day before you need it (section 8).

Rules for every rollback:
- A rollback changes production, so it needs the owner's explicit approval in the conversation, like any release
  (see `AGENTS.md`). In a real emergency, get the approval first, then act. Do not skip it.
- Never reset, truncate or overwrite production data to roll back. Roll forward with a new change wherever you can.
- Decide first what broke: the **website** (section 2), an **Edge Function** (3), the **database** (4), a **feature**
  (5) or a **secret** (6). Start with the smallest change that stops the harm. A feature flag is the smallest.

## 1. Decision guide

| What is wrong | Fastest safe action | Section |
| --- | --- | --- |
| A new feature misbehaves for users | Turn its feature flag off | 5 |
| The website is broken after a deploy | Revert the commit and push | 2A |
| The website is broken and CI is also broken or slow | Redeploy a known-good tag, or restore S3 object versions | 2B, 2C |
| An Edge Function misbehaves | Redeploy the previous version from git | 3 |
| A migration broke something | Forward-fix migration; flag the feature off meanwhile | 4A |
| Data was lost or damaged | Stop writes, restore from backup into a scratch database, then repair with a reviewed forward fix | 4B |
| A secret leaked | Rotate it first, investigate second | 6 |

## 2. Website (static site on S3 + CloudFront)

Facts (verified in `infra/aws/goworkora-site.yaml` and `.github/workflows/deploy-aws.yml`): the site is the contents
of `github-pages-dist/` uploaded to S3 bucket `goworkora-site-523741415419-eu-north-1`, served by CloudFront
distribution `E1Z2F30BT4HNAE`. The bucket has **versioning enabled** and keeps old versions for 30 days. A deploy
runs on every push to `main`, after the quality gates pass, and invalidates the CloudFront cache.

**2A. Revert the commit (preferred, about 5 minutes, goes through the gates).**
1. Find the bad commit: `git log --oneline -10 origin/main`.
2. `git revert <sha>` (use `git revert -m 1 <sha>` for a merge commit). Do not force-push or rewrite history.
3. With approval, push to `main`. The workflow runs the gates and deploys.
4. Confirm: open the site, check the change is gone, check `https://www.goworkora.com/build-meta.json` shows the new build id.

**2B. Redeploy a known-good tag (when you need a specific earlier build).**
1. `git tag rollback-YYYYMMDD <known-good-sha>` and `git push github rollback-YYYYMMDD`.
2. Run the deploy workflow on that tag: `gh workflow run deploy-aws.yml --ref rollback-YYYYMMDD`.
   Note the gates run too. If the earlier commit predates the gates, only its own checks run.

**2C. Emergency: restore S3 object versions (no CI, untested).** Use only if the site is down and CI cannot run.
1. Pick the time just before the bad deploy.
2. For each object changed since then, copy the previous version back:
   `aws s3api list-object-versions --bucket goworkora-site-523741415419-eu-north-1 --prefix <key>`, then
   `aws s3api copy-object --copy-source "bucket/key?versionId=<id>" ...`. Restore `index.html`, `config.js`,
   `build-meta.json` and the `main.js` or `.css` files it references together, or the page will load mismatched files.
3. Invalidate CloudFront: `aws cloudfront create-invalidation --distribution-id E1Z2F30BT4HNAE --paths '/*'`.
4. Afterwards, make git match what is live (2A), so the next deploy does not undo the rollback.

Browsers cache assets for an hour (`max-age=3600`) and HTML is `no-cache`, so most visitors get the fix on their next
page load; a few may need a hard refresh for up to an hour.

## 3. Edge Functions (Supabase)

Supabase does not keep previous function versions for you; the previous version is the code in git.
1. Check out the last good commit in a separate worktree: `git worktree add ../rollback-fn <good-sha>`.
2. In that worktree: `npx supabase functions deploy <function-name> --remote=zjkoravrmiieclneepiy --use-api --yes`.
   Deploy only the function that broke. (With approval.)
3. If the function is new and harmful, switch off the feature that calls it (section 5) and deploy a stub that returns 503.
4. Verify: call it from the app, check the function logs in the Supabase dashboard.

## 4. Database

Migrations in this repository are **additive and forward-only**. There are no "down" migrations, by design: a
rollback that drops columns or tables loses data. So the rollback is a **forward fix**.

**4A. Forward fix (the normal case).**
1. Stop the harm: turn the feature flag off (section 5) or deploy the previous website (section 2).
2. Write a new migration that corrects the problem (restore a policy, re-add a default, fix a function). It must pass
   `npm run check:migrations`.
3. Test it on a fresh local database (`npm run test:db`), then apply to production with approval: fresh backup,
   `npx supabase db push --db-url "$PROD_DB_URL" --dry-run`, then apply.

**4B. Data loss or corruption (restore from backup).**
1. **Stop writes** if you can (turn off the affected features; as a last resort pause the project in the dashboard).
2. Take a fresh dump of the current state first, even though it is damaged. It may hold data newer than any backup.
3. Restore the latest good backup into a **scratch database, never over production**:
   `psql "$SCRATCH_URL" -v ON_ERROR_STOP=1 -f schema.sql -f data.sql`.
4. Compare the damaged table in scratch and in production, and write a reviewed repair script that copies back only the
   rows that are missing or wrong. Apply it in a transaction with approval.
5. Backups: before every production database change, take a dump (schema, data and roles with `pg_dump`) and keep it
   somewhere other than the laptop. A nightly encrypted backup job has been drafted on the local branch
   `backup/nightly-prod-dump` but is not merged or running. **Check that a recent backup exists before you need it.**
6. Replacing production data with a dump is the last resort and needs the owner's explicit approval each time.

Never run `supabase db reset`, `truncate`, or a bare `delete` against production.

## 5. Feature flags (the fastest rollback)

The `feature_flags` table switches features off without a deploy. Production flags include `ai_hiring_assistant`,
`ai_premium`, `ask_ora`, `monday_briefing` and `invite_only_signups`.
- Admin console: `/app/admin/feature-flags` (needs an administrator with a recent authenticator check).
- Or SQL, with approval: `update feature_flags set enabled = false where flag_key in ('ask_ora');`
- Client visibility is read through `get_client_feature_flags`; a change shows after the next page load.

## 6. Secrets

1. Rotate the leaked secret at its source (Stripe, Anthropic, Resend, Supabase keys, AWS access keys).
2. Set the new value: Supabase Edge Function secrets (`npx supabase secrets set NAME=...`), or GitHub Actions secrets.
3. Redeploy anything that caches it. For Supabase keys that the site embeds, regenerate `config.js` through a deploy.
4. Run `node scripts/check-secrets.mjs --history` to see whether it reached the repository. The repository is public:
   treat anything committed as exposed, even if removed later.

## 7. After any rollback

1. Write down what happened, what you changed, and when (an incident note in `docs/`).
2. Add a regression test for the cause (`AGENTS.md`: authorization changes need a test).
3. If users or money were affected, tell the owner immediately and list the affected records.

## 8. Rehearsal checklist (not yet done)

- [ ] On a quiet day, with approval: tag the current good commit, deploy a harmless change, then roll it back with 2A. Time it.
- [ ] Restore S3 object versions for one file in a copy of the bucket, following 2C, to confirm the commands.
- [ ] Redeploy one low-risk Edge Function from an older commit (section 3).
- [ ] Restore a database backup into a scratch database and compare row counts.
- [ ] Record the times here.
