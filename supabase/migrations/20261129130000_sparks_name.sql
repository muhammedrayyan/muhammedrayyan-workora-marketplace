-- GoSparks are now called Sparks. Ledger and notification text built by
-- gosparks_label() uses the new name from now on; older stored rows are
-- translated when shown (shared/notification-text.js sparksText).
-- Table, column and function names keep "gospark" so nothing else changes.
--
-- Re-runnable: create or replace only.

create or replace function public.gosparks_label(p_amount bigint)
returns text
language sql
immutable
set search_path = ''
as $$
  select p_amount || case when p_amount = 1 then ' Spark' else ' Sparks' end
$$;
