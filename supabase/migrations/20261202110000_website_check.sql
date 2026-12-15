-- Website check: when a freelancer delivers a live link, the delivery check
-- (ai-delivery-check / milestone-auto-release, via _shared/site-test.ts)
-- visits it and tests it: does it open, HTTPS, phone layout, speed, broken
-- links, placeholder text, page title, image descriptions, forms and, when
-- PAGESPEED_API_KEY is set, Google Lighthouse scores with phone and desktop
-- screenshots. Ora's check reads the results and screenshots, and a failed
-- website test keeps the check at "needs attention" (no automatic payout).
--
-- * public.milestone_delivery_checks.site_test jsonb (null = no live link)
--     { url, final_url, tested_at, reachable, error, status, https, load_ms, bytes,
--       page { title, description, viewport, images, forms, placeholders, ... },
--       links { checked, broken[] }, lighthouse { mobile, desktop, ran, error },
--       screenshots { mobile?, desktop? } (data:image/jpeg;base64 URIs),
--       tests [{ key, label, status: pass|warn|fail|skip, detail }] }
--   Written by the service role right after record_milestone_delivery_check;
--   the parties read it with the row (existing select policy).
--
-- Re-runnable.

alter table public.milestone_delivery_checks
  add column if not exists site_test jsonb;

alter table public.milestone_delivery_checks drop constraint if exists milestone_delivery_checks_site_test_check;
alter table public.milestone_delivery_checks add constraint milestone_delivery_checks_site_test_check
  check (site_test is null or (jsonb_typeof(site_test) = 'object' and pg_column_size(site_test) <= 1500000));

comment on column public.milestone_delivery_checks.site_test is
  'Website test of the live link in the submission (see _shared/site-test.ts); null when the delivery had no live link.';
