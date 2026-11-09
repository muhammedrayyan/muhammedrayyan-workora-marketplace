-- Run the notification workers on a schedule from inside the database.
--
-- pg_cron triggers pg_net HTTP calls to the Edge Functions. Each call carries a
-- worker secret that is generated here, stored only in Supabase Vault and
-- never displayed, committed or copied. The workers verify it through
-- verify_worker_secret(), which only the service role can execute. The
-- previous environment-variable secrets keep working for manual callers.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- Generate the Vault secrets once; re-running this migration keeps them.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'goworkora_push_worker_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'goworkora_push_worker_secret',
      'Authenticates scheduled calls to the notification-push-worker Edge Function.'
    );
  end if;
  if not exists (select 1 from vault.secrets where name = 'goworkora_email_worker_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'goworkora_email_worker_secret',
      'Authenticates scheduled calls to the notification-email-worker Edge Function.'
    );
  end if;
end;
$$;

create or replace function public.verify_worker_secret(p_name text, p_candidate text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  stored text;
begin
  if p_name not in ('goworkora_push_worker_secret', 'goworkora_email_worker_secret')
    or p_candidate is null or length(p_candidate) not between 32 and 256 then
    return false;
  end if;
  select decrypted_secret into stored from vault.decrypted_secrets where name = p_name;
  if stored is null then
    return false;
  end if;
  -- Compare fixed-length digests rather than the raw values.
  return extensions.digest(p_candidate, 'sha256') = extensions.digest(stored, 'sha256');
end;
$$;

revoke all on function public.verify_worker_secret(text, text) from public, anon, authenticated;
grant execute on function public.verify_worker_secret(text, text) to service_role;

-- Replace an earlier job that referenced a Vault secret which was never created
-- (every call returned 401). The jobs below supersede it.
select cron.unschedule(jobid) from cron.job where jobname = 'workora-notification-email-worker';

-- Browser push alerts: every minute. Email: every five minutes (the worker
-- returns "email_not_configured" without touching the queue until Resend is set).
select cron.schedule(
  'goworkora-notification-push-worker',
  '* * * * *',
  $job$
    select net.http_post(
      url := 'https://zjkoravrmiieclneepiy.supabase.co/functions/v1/notification-push-worker',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-workora-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'goworkora_push_worker_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000
    );
  $job$
);

select cron.schedule(
  'goworkora-notification-email-worker',
  '*/5 * * * *',
  $job$
    select net.http_post(
      url := 'https://zjkoravrmiieclneepiy.supabase.co/functions/v1/notification-email-worker',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-workora-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'goworkora_email_worker_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000
    );
  $job$
);

-- Keep the scheduler's own run history small.
select cron.schedule(
  'goworkora-cron-history-cleanup',
  '17 3 * * *',
  $job$ delete from cron.job_run_details where end_time < now() - interval '7 days' $job$
);

comment on function public.verify_worker_secret(text, text) is 'Service-role-only check of a notification worker secret stored in Supabase Vault.';
