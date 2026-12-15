-- Contract templates and legal details.
--
-- A client can (optionally) record the legal details of their account, keep
-- their own written agreement templates next to GoWorkora's read-only
-- standard template, and attach a filled-in agreement to an offer. The
-- freelancer reads it and ticks "I have read and agree" when accepting; the
-- acceptance and the contract are created in one transaction.
--
-- What is stored:
--
-- * public.client_legal_details    one row per client account (a company, or
--     an independent client with no company): legal name, entity type,
--     registration number, tax ID, registered address, country, region,
--     governing law, signatory name/title and an email for legal notices.
--     Read by the account's owner, company administrators and hiring
--     managers (they preview offers); written only by the owner or a company
--     administrator through save_client_legal_details().
-- * public.freelancer_legal_details  one row per freelancer: legal name,
--     business name, tax ID, address, country. Read and written only by the
--     freelancer. Never on public profiles: a client sees these details only
--     inside an agreement the freelancer has accepted.
-- * public.contract_templates      the GoWorkora standard agreement
--     (system_key = 'standard', read-only, visible to every client) plus each
--     client account's own templates: name, description, body (<= 100 KB),
--     version (bumped on every edit), is_default, status active | archived.
--     At most 50 templates per account. Written only through the RPCs below.
-- * public.contract_agreements     the agreement sent with one offer: the
--     template id/name/version it came from, whether it was edited for this
--     offer, the client-side text (draft_body, freelancer fields still to
--     fill) and, once the freelancer accepts, the final text (body), its
--     SHA-256, both parties' details as written into it, who accepted and
--     when. Never changed after acceptance; editing or deleting a template
--     never changes an agreement already sent or signed.
--
-- Merge fields ({{client.legal_name}} and so on, see
-- agreement_merge_field_keys()) are filled on the server: client, task and
-- price fields when the offer is sent, freelancer fields when the freelancer
-- reads and accepts it. Missing legal details fall back to display names.
-- Unknown merge fields are refused when a template or offer is saved.
--
-- "In use" (a template cannot be deleted, only archived): at least one
-- agreement made from it belongs to an offer that is still pending, or to an
-- accepted offer whose contract is not finished (pending_funding, active,
-- paused or disputed). Agreements of declined or withdrawn offers and of
-- completed or cancelled contracts do not count: their text is a snapshot,
-- so the template can go (the agreement keeps its template name and version).
-- delete_contract_template() explains the count; a trigger enforces it too.
--
-- Company roles: owners and company administrators edit legal details and
-- templates; hiring managers can read them and pick a template when sending
-- an offer (send_proposal_offer already requires can_manage_job).
-- Administrators read agreements through admin_contract_agreement()
-- (trust.read or marketplace.read), never the raw tables. Admin "view as"
-- sessions are read-only (zz_guard_admin_view_session on every new table).
--
-- Re-runnable: every statement is idempotent.

-- ---------------------------------------------------------------------------
-- 1. Tables.
-- ---------------------------------------------------------------------------
create table if not exists public.client_legal_details (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references public.companies(id) on delete cascade,
  owner_user_id uuid references auth.users(id) on delete cascade,
  legal_name text check (legal_name is null or length(legal_name) <= 200),
  entity_type text check (entity_type is null or entity_type in ('individual', 'sole_trader', 'company', 'partnership', 'non_profit', 'other')),
  registration_number text check (registration_number is null or length(registration_number) <= 80),
  tax_id text check (tax_id is null or length(tax_id) <= 80),
  registered_address text check (registered_address is null or length(registered_address) <= 500),
  country_code text check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  region text check (region is null or length(region) <= 120),
  governing_law text check (governing_law is null or length(governing_law) <= 200),
  signatory_name text check (signatory_name is null or length(signatory_name) <= 120),
  signatory_title text check (signatory_title is null or length(signatory_title) <= 120),
  notices_email text check (notices_email is null or (length(notices_email) <= 254 and notices_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  updated_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_legal_details_one_owner check ((company_id is null) <> (owner_user_id is null))
);
create unique index if not exists client_legal_details_company_idx on public.client_legal_details (company_id) where company_id is not null;
create unique index if not exists client_legal_details_owner_idx on public.client_legal_details (owner_user_id) where owner_user_id is not null;

create table if not exists public.freelancer_legal_details (
  user_id uuid primary key references auth.users(id) on delete cascade,
  legal_name text check (legal_name is null or length(legal_name) <= 200),
  business_name text check (business_name is null or length(business_name) <= 200),
  tax_id text check (tax_id is null or length(tax_id) <= 80),
  address text check (address is null or length(address) <= 500),
  country_code text check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.contract_templates (
  id uuid primary key default gen_random_uuid(),
  system_key text unique,
  company_id uuid references public.companies(id) on delete cascade,
  owner_user_id uuid references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 120),
  description text not null default '' check (length(description) <= 500),
  body text not null check (octet_length(body) between 1 and 102400),
  version integer not null default 1 check (version >= 1),
  is_default boolean not null default false,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by_user_id uuid references auth.users(id) on delete set null,
  updated_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contract_templates_owner_check check (
    (system_key is not null and company_id is null and owner_user_id is null)
    or (system_key is null and ((company_id is null) <> (owner_user_id is null)))
  ),
  constraint contract_templates_default_check check (not is_default or (system_key is null and status = 'active'))
);
create index if not exists contract_templates_company_idx on public.contract_templates (company_id) where company_id is not null;
create index if not exists contract_templates_owner_idx on public.contract_templates (owner_user_id) where owner_user_id is not null;
create unique index if not exists contract_templates_one_default_idx
  on public.contract_templates ((coalesce(company_id, owner_user_id))) where is_default;

create table if not exists public.contract_agreements (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null unique references public.proposal_offers(id) on delete restrict,
  proposal_id uuid not null references public.proposals(id) on delete restrict,
  job_id uuid not null references public.jobs(id) on delete restrict,
  contract_id uuid unique references public.contracts(id) on delete restrict,
  client_user_id uuid not null references auth.users(id) on delete restrict,
  freelancer_user_id uuid not null references auth.users(id) on delete restrict,
  company_id uuid references public.companies(id) on delete set null,
  template_id uuid references public.contract_templates(id) on delete set null,
  template_name text not null check (length(template_name) between 1 and 120),
  template_version integer not null check (template_version >= 1),
  template_is_system boolean not null default false,
  edited_for_offer boolean not null default false,
  draft_body text not null check (octet_length(draft_body) between 1 and 262144),
  draft_sha256 text not null check (draft_sha256 ~ '^[0-9a-f]{64}$'),
  body text check (body is null or octet_length(body) between 1 and 262144),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  client_party jsonb not null default '{}'::jsonb check (jsonb_typeof(client_party) = 'object'),
  freelancer_party jsonb check (freelancer_party is null or jsonb_typeof(freelancer_party) = 'object'),
  sent_by_user_id uuid not null references auth.users(id) on delete restrict,
  sent_at timestamptz not null default now(),
  accepted_by_user_id uuid references auth.users(id) on delete restrict,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint contract_agreements_acceptance_check check (
    (accepted_at is null and accepted_by_user_id is null and body is null and sha256 is null and contract_id is null)
    or (accepted_at is not null and accepted_by_user_id is not null and body is not null and sha256 is not null and contract_id is not null)
  )
);
create index if not exists contract_agreements_template_idx on public.contract_agreements (template_id) where template_id is not null;
create index if not exists contract_agreements_proposal_idx on public.contract_agreements (proposal_id, sent_at desc);

comment on table public.client_legal_details is 'Optional legal details of a client account (company or independent client). Never public; written into agreements the client sends.';
comment on table public.freelancer_legal_details is 'Optional legal details of a freelancer. Never public; a client sees them only inside an agreement the freelancer accepted.';
comment on table public.contract_templates is 'GoWorkora standard agreement (system_key standard, read-only) and client accounts'' own agreement templates.';
comment on table public.contract_agreements is 'Agreement snapshot sent with an offer and accepted with it: template id/version, text, SHA-256, acceptance record. Immutable once accepted.';

-- ---------------------------------------------------------------------------
-- 2. Access: forced RLS, reads by policy, writes only through RPCs.
-- ---------------------------------------------------------------------------
alter table public.client_legal_details enable row level security;
alter table public.client_legal_details force row level security;
alter table public.freelancer_legal_details enable row level security;
alter table public.freelancer_legal_details force row level security;
alter table public.contract_templates enable row level security;
alter table public.contract_templates force row level security;
alter table public.contract_agreements enable row level security;
alter table public.contract_agreements force row level security;

revoke all on public.client_legal_details, public.freelancer_legal_details, public.contract_templates, public.contract_agreements from public, anon, authenticated;
grant select on public.client_legal_details, public.freelancer_legal_details, public.contract_templates, public.contract_agreements to authenticated;
grant all on public.client_legal_details, public.freelancer_legal_details, public.contract_templates, public.contract_agreements to service_role;

-- A client account is a company (company_id) or an independent client
-- (owner_user_id). p_edit: owners and company administrators; otherwise also
-- hiring managers.
create or replace function public.can_use_contract_account(p_company_id uuid, p_owner_user_id uuid, p_edit boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_active_user() is not null
    and public.current_user_role() = 'client'
    and (
      (p_company_id is null and p_owner_user_id is not null and p_owner_user_id = public.current_active_user())
      or (
        p_company_id is not null
        and (
          exists (
            select 1 from public.companies as company
            where company.id = p_company_id and company.owner_user_id = public.current_active_user()
          )
          or public.is_company_member(
            p_company_id,
            case when p_edit then array['owner', 'admin']::text[] else array['owner', 'admin', 'hiring_manager']::text[] end
          )
        )
      )
    )
$$;
revoke all on function public.can_use_contract_account(uuid, uuid, boolean) from public, anon;
grant execute on function public.can_use_contract_account(uuid, uuid, boolean) to authenticated, service_role;

drop policy if exists client_legal_details_select_account on public.client_legal_details;
create policy client_legal_details_select_account on public.client_legal_details for select to authenticated
using (public.can_use_contract_account(company_id, owner_user_id, false));

drop policy if exists freelancer_legal_details_select_own on public.freelancer_legal_details;
create policy freelancer_legal_details_select_own on public.freelancer_legal_details for select to authenticated
using (user_id = (select public.current_active_user()));

drop policy if exists contract_templates_select_account on public.contract_templates;
create policy contract_templates_select_account on public.contract_templates for select to authenticated
using (
  (system_key is not null and (select public.current_user_role()) = 'client')
  or public.can_use_contract_account(company_id, owner_user_id, false)
);

drop policy if exists contract_agreements_select_parties on public.contract_agreements;
create policy contract_agreements_select_parties on public.contract_agreements for select to authenticated
using (
  not (select public.is_admin())
  and (
    freelancer_user_id = (select public.current_active_user())
    or (contract_id is not null and public.can_access_contract(contract_id))
    or (contract_id is null and public.can_manage_job(job_id))
  )
);

-- Admin "view as user" sessions are read-only.
drop trigger if exists zz_guard_admin_view_session on public.client_legal_details;
create trigger zz_guard_admin_view_session after insert or update or delete on public.client_legal_details
  for each row execute function public.guard_admin_view_session_writes();
drop trigger if exists zz_guard_admin_view_session on public.freelancer_legal_details;
create trigger zz_guard_admin_view_session after insert or update or delete on public.freelancer_legal_details
  for each row execute function public.guard_admin_view_session_writes();
drop trigger if exists zz_guard_admin_view_session on public.contract_templates;
create trigger zz_guard_admin_view_session after insert or update or delete on public.contract_templates
  for each row execute function public.guard_admin_view_session_writes();
drop trigger if exists zz_guard_admin_view_session on public.contract_agreements;
create trigger zz_guard_admin_view_session after insert or update or delete on public.contract_agreements
  for each row execute function public.guard_admin_view_session_writes();

-- A clear message for write RPCs before any row is touched.
create or replace function public.require_contract_write_session()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
begin
  if caller_id is null then raise exception 'An active verified account is required' using errcode = '42501'; end if;
  if public.is_admin_view_session() then
    raise exception 'This is a read-only view of the account. Changes are disabled while an administrator is viewing it.'
      using errcode = '42501', hint = 'workora_view_only';
  end if;
  return caller_id;
end;
$$;
revoke all on function public.require_contract_write_session() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Merge fields and rendering.
-- ---------------------------------------------------------------------------
-- Keep in step with MERGE_FIELDS in public/goworkora/features/contracts/agreements.js.
create or replace function public.agreement_merge_field_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'client.legal_name', 'client.entity_type', 'client.registration_number', 'client.tax_id', 'client.address',
    'client.country', 'client.signatory_name', 'client.signatory_title', 'client.notices_email', 'client.display_name',
    'freelancer.legal_name', 'freelancer.business_name', 'freelancer.tax_id', 'freelancer.address', 'freelancer.country',
    'freelancer.display_name',
    'contract.title', 'contract.type', 'contract.total', 'contract.currency', 'contract.start_date', 'contract.duration',
    'task.title', 'task.description', 'task.deliverables', 'task.done_means',
    'milestones.table', 'governing_law', 'auto_release_days', 'platform.fee', 'effective_date'
  ]::text[]
$$;
grant execute on function public.agreement_merge_field_keys() to authenticated, service_role;

-- Every {{...}} whose trimmed contents is not a known merge field.
create or replace function public.agreement_unknown_fields(p_body text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct token.inner_text order by token.inner_text), '{}'::text[])
  from (
    select regexp_replace(found.match[1], '^\s+|\s+$', '', 'g') as inner_text
    from regexp_matches(coalesce(p_body, ''), '\{\{([^{}]*)\}\}', 'g') as found(match)
  ) token
  where not (token.inner_text = any(public.agreement_merge_field_keys()))
$$;
grant execute on function public.agreement_unknown_fields(text) to authenticated, service_role;

-- Single pass: each {{ key }} with a value in p_values is replaced; values are
-- never scanned again, so a value cannot pull in another field.
create or replace function public.agreement_render(p_body text, p_values jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  token_pattern constant text := '\{\{\s*([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*)\s*\}\}';
  parts text[];
  tokens text[];
  keys text[];
  result text;
  index_value integer;
begin
  if p_body is null or p_body = '' then return p_body; end if;
  parts := regexp_split_to_array(p_body, token_pattern);
  select coalesce(array_agg(found.match[1] order by found.ord), '{}'::text[]),
         coalesce(array_agg(found.match[2] order by found.ord), '{}'::text[])
    into tokens, keys
  from regexp_matches(p_body, '(' || token_pattern || ')', 'g') with ordinality as found(match, ord);
  result := coalesce(parts[1], '');
  for index_value in 1 .. coalesce(array_length(keys, 1), 0) loop
    result := result || coalesce(p_values ->> keys[index_value], tokens[index_value]) || coalesce(parts[index_value + 1], '');
  end loop;
  return result;
end;
$$;
grant execute on function public.agreement_render(text, jsonb) to authenticated, service_role;

create or replace function public.agreement_sha256(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(pg_catalog.sha256(convert_to(coalesce(p_text, ''), 'UTF8')), 'hex')
$$;
grant execute on function public.agreement_sha256(text) to authenticated, service_role;

-- Values are plain text; braces are broken up so typed values never look like a field.
create or replace function public.agreement_clean(p_value text, p_fallback text default 'Not provided')
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    nullif(btrim(replace(replace(coalesce(p_value, ''), '{{', '{ {'), '}}', '} }')), ''),
    p_fallback
  )
$$;
revoke all on function public.agreement_clean(text, text) from public, anon;
grant execute on function public.agreement_clean(text, text) to authenticated, service_role;

create or replace function public.agreement_country_name(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case upper(coalesce(p_code, ''))
      when '' then null
      when 'AE' then 'United Arab Emirates' when 'AR' then 'Argentina' when 'AT' then 'Austria' when 'AU' then 'Australia'
      when 'BD' then 'Bangladesh' when 'BE' then 'Belgium' when 'BR' then 'Brazil' when 'CA' then 'Canada'
      when 'CH' then 'Switzerland' when 'CL' then 'Chile' when 'CN' then 'China' when 'CO' then 'Colombia'
      when 'CZ' then 'Czechia' when 'DE' then 'Germany' when 'DK' then 'Denmark' when 'EG' then 'Egypt'
      when 'ES' then 'Spain' when 'FI' then 'Finland' when 'FR' then 'France' when 'GB' then 'United Kingdom'
      when 'GH' then 'Ghana' when 'GR' then 'Greece' when 'HK' then 'Hong Kong' when 'HU' then 'Hungary'
      when 'ID' then 'Indonesia' when 'IE' then 'Ireland' when 'IL' then 'Israel' when 'IN' then 'India'
      when 'IT' then 'Italy' when 'JP' then 'Japan' when 'KE' then 'Kenya' when 'KR' then 'South Korea'
      when 'LK' then 'Sri Lanka' when 'MA' then 'Morocco' when 'MX' then 'Mexico' when 'MY' then 'Malaysia'
      when 'NG' then 'Nigeria' when 'NL' then 'Netherlands' when 'NO' then 'Norway' when 'NZ' then 'New Zealand'
      when 'PE' then 'Peru' when 'PH' then 'Philippines' when 'PK' then 'Pakistan' when 'PL' then 'Poland'
      when 'PT' then 'Portugal' when 'RO' then 'Romania' when 'SA' then 'Saudi Arabia' when 'SE' then 'Sweden'
      when 'SG' then 'Singapore' when 'TH' then 'Thailand' when 'TR' then 'Türkiye' when 'TW' then 'Taiwan'
      when 'UA' then 'Ukraine' when 'US' then 'United States' when 'VN' then 'Vietnam' when 'ZA' then 'South Africa'
      else upper(p_code)
    end
$$;
grant execute on function public.agreement_country_name(text) to authenticated, service_role;

create or replace function public.agreement_money(p_minor bigint, p_currency text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_currency, 'USD') || ' ' || btrim(to_char(coalesce(p_minor, 0) / 100.0, 'FM999,999,999,990.00'))
$$;
grant execute on function public.agreement_money(bigint, text) to authenticated, service_role;

create or replace function public.agreement_date(p_value timestamptz)
returns text
language sql
immutable
set search_path = ''
as $$
  select to_char(p_value at time zone 'UTC', 'FMDD FMMonth YYYY')
$$;
grant execute on function public.agreement_date(timestamptz) to authenticated, service_role;

-- Freelancer fields. p_private: the freelancer's own legal details (their own
-- view, and what is written into the agreement they accept); otherwise only
-- the display name, as the client sees an offer before it is accepted.
create or replace function public.agreement_freelancer_values(p_freelancer_user_id uuid, p_private boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  legal public.freelancer_legal_details%rowtype;
  display_name text := coalesce(public.notification_person_name(p_freelancer_user_id), 'The Freelancer');
  fallback_country text;
  hidden constant text := 'Shown when the Freelancer accepts';
begin
  if not p_private then
    return jsonb_build_object(
      'freelancer.legal_name', public.agreement_clean(display_name, 'The Freelancer'),
      'freelancer.business_name', hidden, 'freelancer.tax_id', hidden, 'freelancer.address', hidden,
      'freelancer.country', hidden, 'freelancer.display_name', public.agreement_clean(display_name, 'The Freelancer')
    );
  end if;
  select * into legal from public.freelancer_legal_details where user_id = p_freelancer_user_id;
  select coalesce(freelancer.country_code, profile.country_code) into fallback_country
  from public.profiles profile
  left join public.freelancer_profiles freelancer on freelancer.user_id = profile.id
  where profile.id = p_freelancer_user_id;
  return jsonb_build_object(
    'freelancer.legal_name', public.agreement_clean(legal.legal_name, public.agreement_clean(display_name, 'The Freelancer')),
    'freelancer.business_name', public.agreement_clean(legal.business_name),
    'freelancer.tax_id', public.agreement_clean(legal.tax_id),
    'freelancer.address', public.agreement_clean(concat_ws(', ', nullif(btrim(legal.address), ''), public.agreement_country_name(legal.country_code))),
    'freelancer.country', public.agreement_clean(public.agreement_country_name(coalesce(legal.country_code, fallback_country))),
    'freelancer.display_name', public.agreement_clean(display_name, 'The Freelancer')
  );
end;
$$;
revoke all on function public.agreement_freelancer_values(uuid, boolean) from public, anon, authenticated;

-- Client, task, price and platform fields for one offer.
create or replace function public.agreement_offer_values(
  p_proposal_id uuid,
  p_offered_rate_minor bigint,
  p_offered_budget_minor bigint,
  p_estimated_duration text,
  p_sender_user_id uuid,
  p_sent_at timestamptz
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  proposal_record public.proposals%rowtype;
  job_record public.jobs%rowtype;
  legal public.client_legal_details%rowtype;
  company_record public.companies%rowtype;
  client_name text;
  sender_name text;
  sender_title text;
  client_country_code text;
  client_display text;
  entity_label text;
  hourly boolean;
  amount bigint;
  plan jsonb;
  plan_total numeric := 0;
  plan_lines text := '';
  allocated bigint := 0;
  share bigint;
  milestone_count integer;
  index_value integer := 0;
  item jsonb;
  deliverables text;
  done_means text;
  governing text;
  days integer;
begin
  select * into proposal_record from public.proposals where id = p_proposal_id;
  select * into job_record from public.jobs where id = proposal_record.job_id;
  if job_record.company_id is not null then
    select * into legal from public.client_legal_details where company_id = job_record.company_id;
    select * into company_record from public.companies where id = job_record.company_id;
  else
    select * into legal from public.client_legal_details where owner_user_id = job_record.client_user_id;
  end if;
  client_name := public.notification_person_name(job_record.client_user_id);
  sender_name := public.notification_person_name(coalesce(p_sender_user_id, job_record.client_user_id));
  select nullif(btrim(client_profile.job_title), '') into sender_title
  from public.client_profiles client_profile where client_profile.user_id = coalesce(p_sender_user_id, job_record.client_user_id);
  select coalesce(legal.country_code, company_record.country_code, profile.country_code) into client_country_code
  from public.profiles profile where profile.id = job_record.client_user_id;
  client_display := coalesce(nullif(btrim(company_record.name), ''), client_name, 'The Client');
  entity_label := case legal.entity_type
    when 'individual' then 'Individual' when 'sole_trader' then 'Sole trader' when 'company' then 'Company'
    when 'partnership' then 'Partnership' when 'non_profit' then 'Non-profit organisation' when 'other' then 'Other'
    else null end;
  governing := coalesce(
    nullif(btrim(legal.governing_law), ''),
    nullif(concat_ws(', ', nullif(btrim(legal.region), ''), public.agreement_country_name(legal.country_code)), ''),
    public.agreement_country_name(client_country_code),
    'the place where the Client is based'
  );

  hourly := job_record.engagement_type = 'hourly';
  amount := case when hourly then p_offered_rate_minor else p_offered_budget_minor end;

  -- Milestones: the task's suggested plan split by share, else one milestone.
  plan := case when jsonb_typeof(job_record.ai_brief -> 'milestones') = 'array' then job_record.ai_brief -> 'milestones' else '[]'::jsonb end;
  milestone_count := jsonb_array_length(plan);
  if not hourly and milestone_count between 1 and 20 then
    select coalesce(sum(greatest(coalesce((entry ->> 'share_percent')::numeric, 0), 0)), 0) into plan_total
    from jsonb_array_elements(plan) entry
    where (entry ->> 'share_percent') ~ '^[0-9]+(\.[0-9]+)?$';
  end if;
  if hourly then
    plan_lines := '- Hourly work at ' || public.agreement_money(amount, job_record.currency) || ' per hour. The Client funds milestones in advance to cover the hours agreed.';
  elsif plan_total > 0 then
    for item in select value from jsonb_array_elements(plan) loop
      index_value := index_value + 1;
      share := case when index_value = milestone_count then amount - allocated
        else floor(amount * greatest(coalesce(case when (item ->> 'share_percent') ~ '^[0-9]+(\.[0-9]+)?$' then (item ->> 'share_percent')::numeric end, 0), 0) / plan_total)::bigint end;
      allocated := allocated + share;
      plan_lines := plan_lines || case when index_value > 1 then E'\n' else '' end
        || '- Milestone ' || index_value || ': ' || public.agreement_clean(left(item ->> 'title', 160), 'Milestone ' || index_value)
        || ' — ' || public.agreement_money(share, job_record.currency)
        || case when (item ->> 'due_in_days') ~ '^[0-9]{1,3}$' then ' (due about ' || (item ->> 'due_in_days') || ' days after work starts)' else '' end;
    end loop;
  else
    plan_lines := '- Milestone 1: Full scope — ' || public.agreement_money(amount, job_record.currency);
  end if;

  select string_agg('- ' || public.agreement_clean(left(case when jsonb_typeof(entry) = 'object'
      then concat_ws(': ', nullif(btrim(entry ->> 'item'), ''), nullif(btrim(entry ->> 'detail'), ''))
      else entry #>> '{}' end, 400), ''), E'\n')
    into deliverables
  from jsonb_array_elements(case when jsonb_typeof(job_record.ai_brief -> 'deliverables') = 'array' then job_record.ai_brief -> 'deliverables' else '[]'::jsonb end) entry;
  select string_agg('- ' || public.agreement_clean(left(entry #>> '{}', 400), ''), E'\n')
    into done_means
  from jsonb_array_elements(case when jsonb_typeof(job_record.ai_brief -> 'done_means') = 'array' then job_record.ai_brief -> 'done_means' else '[]'::jsonb end) entry;
  days := public.milestone_auto_release_days();

  return jsonb_build_object(
    'client.legal_name', public.agreement_clean(legal.legal_name, client_display),
    'client.entity_type', public.agreement_clean(entity_label),
    'client.registration_number', public.agreement_clean(legal.registration_number),
    'client.tax_id', public.agreement_clean(legal.tax_id),
    'client.address', public.agreement_clean(concat_ws(', ', nullif(btrim(legal.registered_address), ''), nullif(btrim(legal.region), ''), public.agreement_country_name(legal.country_code))),
    'client.country', public.agreement_clean(public.agreement_country_name(client_country_code)),
    'client.signatory_name', public.agreement_clean(legal.signatory_name, coalesce(sender_name, client_display)),
    'client.signatory_title', public.agreement_clean(legal.signatory_title, coalesce(sender_title, 'Authorised representative')),
    'client.notices_email', public.agreement_clean(legal.notices_email, 'the Client through GoWorkora messages'),
    'client.display_name', public.agreement_clean(client_display, 'The Client'),
    'contract.title', public.agreement_clean(job_record.title, 'This task'),
    'contract.type', case job_record.engagement_type when 'hourly' then 'hourly' when 'managed' then 'fixed price (managed)' else 'fixed price' end,
    'contract.total', public.agreement_money(amount, job_record.currency) || case when hourly then ' per hour' else '' end,
    'contract.currency', job_record.currency,
    'contract.start_date', coalesce(public.agreement_date(proposal_record.availability_date::timestamptz), 'the date the first milestone is funded'),
    'contract.duration', public.agreement_clean(coalesce(nullif(btrim(p_estimated_duration), ''), nullif(btrim(proposal_record.estimated_duration), ''), nullif(btrim(job_record.estimated_duration), '')), 'Not specified'),
    'task.title', public.agreement_clean(job_record.title, 'This task'),
    'task.description', public.agreement_clean(left(job_record.description, 20000), 'As described in the task on GoWorkora.'),
    'task.deliverables', coalesce(nullif(deliverables, ''), 'As described in the task description above.'),
    'task.done_means', coalesce(nullif(done_means, ''), 'As set out in the done-means checklist agreed for each milestone in the contract workspace.'),
    'milestones.table', plan_lines,
    'governing_law', public.agreement_clean(governing, 'the place where the Client is based'),
    'auto_release_days', case when days > 0 then days::text || case when days = 1 then ' day' else ' days' end else 'the review period GoWorkora sets (automatic release is currently off)' end,
    'platform.fee', '10% of each released milestone (at least ' || public.agreement_money(100, job_record.currency) || '), deducted from the amount paid to the Freelancer',
    'effective_date', public.agreement_date(coalesce(p_sent_at, now()))
  );
end;
$$;
revoke all on function public.agreement_offer_values(uuid, bigint, bigint, text, uuid, timestamptz) from public, anon, authenticated;

-- Party details as written into the agreement (keys without the prefix).
create or replace function public.agreement_party(p_values jsonb, p_prefix text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(substr(entry.key, length(p_prefix) + 2), entry.value), '{}'::jsonb)
  from jsonb_each(p_values) entry
  where entry.key like p_prefix || '.%'
$$;
revoke all on function public.agreement_party(jsonb, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The GoWorkora standard agreement (read-only system template).
-- ---------------------------------------------------------------------------
create or replace function public.guard_contract_templates()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  usage jsonb;
  in_use integer;
  account_count integer;
begin
  if tg_op = 'DELETE' then
    if old.system_key is not null and current_setting('workora.allow_system_template', true) is distinct from 'on' then
      raise exception 'The GoWorkora standard agreement cannot be deleted' using errcode = '42501';
    end if;
    usage := public.contract_template_usage(old.id);
    in_use := coalesce((usage ->> 'pending_offers')::integer, 0) + coalesce((usage ->> 'active_contracts')::integer, 0);
    if in_use > 0 then
      raise exception 'This template is in use and cannot be deleted. Archive it instead.' using errcode = '23514';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.system_key is not null and current_setting('workora.allow_system_template', true) is distinct from 'on' then
    raise exception 'The GoWorkora standard agreement is read-only. Customise it to make your own copy.' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and new.system_key is not null and current_setting('workora.allow_system_template', true) is distinct from 'on' then
    raise exception 'Only GoWorkora can add system templates' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and new.system_key is null then
    select count(*) into account_count from public.contract_templates template
    where template.company_id is not distinct from new.company_id and template.owner_user_id is not distinct from new.owner_user_id;
    if account_count >= 50 then
      raise exception 'You can keep up to 50 templates. Delete one you no longer use first.' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'UPDATE' and (old.company_id is distinct from new.company_id or old.owner_user_id is distinct from new.owner_user_id or old.system_key is distinct from new.system_key) then
    raise exception 'A template cannot move to another account' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.guard_contract_templates() from public, anon, authenticated;

-- Live agreements made from a template (see the header for the rule).
create or replace function public.contract_template_usage(p_template_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'pending_offers', count(*) filter (where offer.status = 'pending'),
    'active_contracts', count(*) filter (where offer.status = 'accepted'
      and (contract.id is null or contract.status in ('pending_funding', 'active', 'paused', 'disputed'))),
    'finished', count(*) filter (where offer.status in ('declined', 'withdrawn')
      or (offer.status = 'accepted' and contract.status in ('completed', 'cancelled')))
  )
  from public.contract_agreements agreement
  join public.proposal_offers offer on offer.id = agreement.offer_id
  left join public.contracts contract on contract.id = agreement.contract_id
  where agreement.template_id = p_template_id
$$;
revoke all on function public.contract_template_usage(uuid) from public, anon, authenticated;

drop trigger if exists guard_contract_templates on public.contract_templates;
create trigger guard_contract_templates before insert or update or delete on public.contract_templates
  for each row execute function public.guard_contract_templates();

-- Agreements never change once sent, except the acceptance being written
-- once and a deleted template's id being cleared.
create or replace function public.guard_contract_agreements()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Agreements are permanent records' using errcode = '42501';
  end if;
  if new.offer_id is distinct from old.offer_id or new.proposal_id is distinct from old.proposal_id
    or new.job_id is distinct from old.job_id or new.client_user_id is distinct from old.client_user_id
    or new.freelancer_user_id is distinct from old.freelancer_user_id or new.draft_body is distinct from old.draft_body
    or new.draft_sha256 is distinct from old.draft_sha256 or new.template_name is distinct from old.template_name
    or new.template_version is distinct from old.template_version or new.edited_for_offer is distinct from old.edited_for_offer
    or new.client_party is distinct from old.client_party or new.sent_by_user_id is distinct from old.sent_by_user_id
    or new.sent_at is distinct from old.sent_at or new.template_is_system is distinct from old.template_is_system
    or (new.template_id is distinct from old.template_id and new.template_id is not null) then
    raise exception 'A sent agreement cannot be changed' using errcode = '42501';
  end if;
  if old.accepted_at is not null and (
    new.body is distinct from old.body or new.sha256 is distinct from old.sha256 or new.accepted_at is distinct from old.accepted_at
    or new.accepted_by_user_id is distinct from old.accepted_by_user_id or new.contract_id is distinct from old.contract_id
    or new.freelancer_party is distinct from old.freelancer_party) then
    raise exception 'A signed agreement cannot be changed' using errcode = '42501';
  end if;
  if old.accepted_at is null and new.accepted_at is not null
    and current_setting('workora.allow_agreement_accept', true) is distinct from 'on' then
    raise exception 'Agreements are accepted with the offer' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_contract_agreements() from public, anon, authenticated;

drop trigger if exists guard_contract_agreements on public.contract_agreements;
create trigger guard_contract_agreements before update or delete on public.contract_agreements
  for each row execute function public.guard_contract_agreements();

select set_config('workora.allow_system_template', 'on', false);
insert into public.contract_templates as existing (id, system_key, name, description, body)
values (
  'c0a1d000-0000-4000-8000-000000000001', 'standard', 'GoWorkora standard freelance agreement',
  'A plain-English agreement between you and the freelancer, built around GoWorkora milestones, payment protection and disputes.',
  $template$# GoWorkora standard freelance agreement

This agreement is dated {{effective_date}} and takes effect when the Freelancer accepts it on GoWorkora. It sets out how the Client and the Freelancer will work together on "{{contract.title}}".

## 1. Parties

1.1 The Client

- Name: {{client.legal_name}}
- Type: {{client.entity_type}}
- Registration number: {{client.registration_number}}
- Tax ID: {{client.tax_id}}
- Address: {{client.address}}

1.2 The Freelancer

- Name: {{freelancer.legal_name}}
- Business name: {{freelancer.business_name}}
- Tax ID: {{freelancer.tax_id}}
- Address: {{freelancer.address}}

1.3 GoWorkora provides the marketplace, payment and dispute tools. GoWorkora is not a party to this agreement and is not the employer of the Freelancer.

## 2. Services and scope

2.1 The Freelancer will carry out the task "{{task.title}}", described as follows:

{{task.description}}

2.2 The work is done when it meets these conditions (the "done means"):

{{task.done_means}}

2.3 Each milestone's description and done-means checklist, once both parties agree it in the GoWorkora contract workspace, also forms part of the scope. Anything not described in this agreement, in a milestone or in an accepted change request is outside the scope.

## 3. Deliverables

3.1 The Freelancer will deliver:

{{task.deliverables}}

3.2 Deliverables are submitted through the GoWorkora contract workspace, against the milestone they belong to.

## 4. Price and payment

4.1 The price is {{contract.total}} ({{contract.type}}), in {{contract.currency}}.

4.2 Payment is made in milestones through GoWorkora:

{{milestones.table}}

The parties may add, split or change milestones in the contract workspace. A milestone's amount, due date and done-means checklist bind both parties once both have agreed them there.

4.3 Funding. The Client funds each milestone through GoWorkora before the Freelancer starts work on it. Funded money is held by GoWorkora's payment partner until it is released or refunded.

4.4 Release. The Client releases a milestone after approving the submitted work. If the Client does not approve it, request changes or open a dispute within {{auto_release_days}} after a submission that passed GoWorkora's delivery check, the milestone may be approved and released automatically under GoWorkora's rules.

4.5 Refunds. A funded milestone can be refunded to the Client before release only under GoWorkora's Refunds and Disputes policy. If work has already been delivered for a milestone, the Client requests changes or opens a dispute instead of refunding it.

4.6 Fees and taxes. GoWorkora's platform fee is {{platform.fee}}. The Client pays the agreed milestone amount and nothing on top. Each party is responsible for its own taxes.

4.7 Hourly work. Time recorded in the GoWorkora timesheet is a record only. Money moves only through funded milestones.

## 5. Timeline

5.1 Work starts on {{contract.start_date}}. The expected duration is {{contract.duration}}.

5.2 Each party will tell the other promptly, through GoWorkora, about anything likely to cause a delay.

## 6. Change requests

6.1 Either party may propose a change to the scope, price or timeline. A change binds both parties only once both accept it on GoWorkora, for example an accepted change request that adds a milestone.

6.2 The Freelancer does not have to do work outside the agreed scope until a change is accepted and, where it adds cost, funded.

## 7. Revisions and acceptance

7.1 When the Freelancer submits a milestone, the Client reviews it against that milestone's agreed done-means checklist and either approves it, requests changes with clear feedback, or opens a dispute.

7.2 Unless the milestone says otherwise, the Freelancer will make reasonable revisions to bring the work in line with the agreed done-means. A request for new work is a change request, not a revision.

7.3 Approval of a milestone, including automatic approval under clause 4.4, is acceptance of that milestone's work.

## 8. Intellectual property

8.1 When the Client has paid in full for a deliverable, the Freelancer assigns to the Client all intellectual property rights in that deliverable created under this agreement.

8.2 Until then, the Client may use the deliverable only to review it.

8.3 The Freelancer keeps ownership of their pre-existing materials, tools and know-how, and gives the Client a non-exclusive, perpetual licence to use any of them included in a deliverable, as part of that deliverable.

8.4 The Freelancer may show the work in their portfolio, unless the work is confidential or the Client asks in writing that it is not shown.

8.5 The Freelancer confirms the deliverables are their original work or properly licensed, and that, as far as they know, they do not infringe anyone else's rights.

## 9. Confidentiality

9.1 Each party will keep the other party's confidential information private and use it only for this agreement. This does not apply to information that is public, that the recipient already knew, or that must be disclosed by law.

9.2 This duty continues for two years after this agreement ends, and for trade secrets for as long as they stay secret.

## 10. Data protection

10.1 If the Freelancer handles personal information for the Client, the Freelancer will use it only to provide the services, keep it secure, share it only as the Client directs, tell the Client promptly about any data breach, and return or delete it when the work ends.

10.2 Each party will comply with the privacy and data protection laws that apply to it.

## 11. Independent contractor

11.1 The Freelancer is an independent contractor, not an employee, worker, partner or agent of the Client or of GoWorkora. The Freelancer decides how to carry out the work, provides their own equipment and is responsible for their own taxes, insurance and legal obligations.

## 12. Warranties

12.1 Each party confirms it is able to enter into this agreement.

12.2 The Freelancer will carry out the services with reasonable care and skill, consistent with the agreed description and done-means.

12.3 The Client will give the Freelancer the information, access and feedback they reasonably need, on time.

## 13. Limitation of liability

13.1 To the extent the law allows, neither party is liable to the other for indirect or consequential loss, or for loss of profit, revenue or data.

13.2 To the extent the law allows, each party's total liability under this agreement is limited to the total amount paid and payable under it.

13.3 Nothing in this agreement limits liability that cannot be limited by law, such as liability for fraud, or rights under consumer law that cannot be excluded.

## 14. Termination

14.1 Either party may end this agreement by notice through GoWorkora if the other party seriously breaches it and does not fix the breach within 7 days of being asked to.

14.2 The Client may end this agreement at any time by cancelling the contract on GoWorkora. Work approved before then is paid for. Funded milestones that are not yet approved are handled under GoWorkora's Refunds and Disputes policy.

14.3 Clauses 8, 9, 10, 13, 15 and 16 continue after this agreement ends.

## 15. Disputes

15.1 The parties will first try to resolve any disagreement by talking in the contract's messages.

15.2 If that does not work, either party may open a dispute through GoWorkora's dispute process, and both parties will take part in it in good faith. Money held for a disputed milestone moves only in line with GoWorkora's decision or a refund.

15.3 If the disagreement is still not resolved, this agreement is governed by the laws of {{governing_law}}, and the courts there have non-exclusive jurisdiction. Rights under consumer law that cannot be excluded still apply.

## 16. Working through GoWorkora

16.1 For work found through GoWorkora, neither party will ask for, make or accept payment outside GoWorkora. Payment protection and dispute review only cover money paid through GoWorkora.

16.2 The parties may exchange contact details where the work needs it, but not to move this work or its payments off GoWorkora.

## 17. Notices

17.1 Notices under this agreement are given through GoWorkora messages on this contract. Formal legal notices to the Client may also be sent to {{client.notices_email}}.

## 18. Entire agreement and precedence

18.1 This agreement, together with the offer, the milestones and done-means checklists and the accepted change requests recorded on GoWorkora, is the whole agreement between the parties about this work.

18.2 GoWorkora's Terms of Service, Fees and Payment Protection page, Refunds and Disputes policy and Acceptable Use Policy also apply. Where they cover payments, fees, refunds, disputes or use of GoWorkora, they prevail over this agreement.

18.3 Any change to this agreement must be agreed by both parties on GoWorkora.

## 19. Signatures and acceptance

19.1 The Client agrees to this agreement by sending it with the offer on GoWorkora. Signed for the Client by {{client.signatory_name}}, {{client.signatory_title}}.

19.2 The Freelancer agrees to this agreement by ticking "I have read and agree to this agreement" and accepting the offer on GoWorkora. GoWorkora records who accepted, when, and a SHA-256 fingerprint of this exact text.

19.3 Both parties agree that this electronic acceptance has the same effect as a handwritten signature.
$template$
)
on conflict (system_key) do update
set name = excluded.name,
    description = excluded.description,
    body = excluded.body,
    version = existing.version + case when existing.body is distinct from excluded.body then 1 else 0 end
where existing.body is distinct from excluded.body or existing.name is distinct from excluded.name or existing.description is distinct from excluded.description;
select set_config('workora.allow_system_template', 'off', false);

-- ---------------------------------------------------------------------------
-- 5. Client account settings: legal details and templates.
-- ---------------------------------------------------------------------------
-- The signed-in client's account: their company (as owner or active member)
-- or, without one, themselves.
create or replace function public.my_contract_account()
returns table (company_id uuid, owner_user_id uuid, can_edit boolean, can_use boolean, company_name text, member_role text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  profile_company uuid;
  company_record public.companies%rowtype;
  role_value text;
begin
  if caller_id is null or public.current_user_role() <> 'client' then
    raise exception 'A client account is required' using errcode = '42501';
  end if;
  select client_profile.company_id into profile_company from public.client_profiles client_profile where client_profile.user_id = caller_id;
  if profile_company is not null then
    select * into company_record from public.companies where id = profile_company;
    if company_record.owner_user_id = caller_id then
      role_value := 'owner';
    else
      select member.role into role_value from public.company_members member
      where member.company_id = profile_company and member.user_id = caller_id and member.status = 'active';
    end if;
    if role_value is not null then
      return query select profile_company, null::uuid, role_value in ('owner', 'admin'),
        role_value in ('owner', 'admin', 'hiring_manager'), company_record.name, role_value;
      return;
    end if;
  end if;
  return query select null::uuid, caller_id, true, true, null::text, 'owner'::text;
end;
$$;
revoke all on function public.my_contract_account() from public, anon;
grant execute on function public.my_contract_account() to authenticated;

create or replace function public.contract_template_json(p_template public.contract_templates, p_include_body boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_template.id, 'name', p_template.name, 'description', p_template.description,
    'version', p_template.version, 'is_default', p_template.is_default, 'is_system', p_template.system_key is not null,
    'status', p_template.status, 'updated_at', p_template.updated_at,
    'updated_by', public.notification_person_name(p_template.updated_by_user_id),
    'body', case when p_include_body then p_template.body end,
    'usage', case when p_template.system_key is null then public.contract_template_usage(p_template.id) end
  )
$$;
revoke all on function public.contract_template_json(public.contract_templates, boolean) from public, anon, authenticated;

create or replace function public.get_contract_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  account record;
  legal public.client_legal_details%rowtype;
begin
  select * into account from public.my_contract_account();
  if not account.can_use then
    raise exception 'Your company role cannot view contract templates' using errcode = '42501';
  end if;
  if account.company_id is not null then
    select * into legal from public.client_legal_details where company_id = account.company_id;
  else
    select * into legal from public.client_legal_details where owner_user_id = account.owner_user_id;
  end if;
  return jsonb_build_object(
    'account', jsonb_build_object('company_id', account.company_id, 'company_name', account.company_name,
      'can_edit', account.can_edit, 'role', account.member_role),
    'legal', case when legal.id is null then null else jsonb_build_object(
      'legal_name', legal.legal_name, 'entity_type', legal.entity_type, 'registration_number', legal.registration_number,
      'tax_id', legal.tax_id, 'registered_address', legal.registered_address, 'country_code', legal.country_code,
      'region', legal.region, 'governing_law', legal.governing_law, 'signatory_name', legal.signatory_name,
      'signatory_title', legal.signatory_title, 'notices_email', legal.notices_email, 'updated_at', legal.updated_at,
      'updated_by', public.notification_person_name(legal.updated_by_user_id)) end,
    'templates', coalesce((
      select jsonb_agg(public.contract_template_json(template, true)
        order by template.system_key is null, template.status, lower(template.name))
      from public.contract_templates template
      where template.system_key is not null
        or (template.company_id is not distinct from account.company_id and template.owner_user_id is not distinct from account.owner_user_id)
    ), '[]'::jsonb),
    'merge_fields', to_jsonb(public.agreement_merge_field_keys()),
    'limits', jsonb_build_object('templates', 50, 'body_bytes', 102400)
  );
end;
$$;
revoke all on function public.get_contract_settings() from public, anon;
grant execute on function public.get_contract_settings() to authenticated;

create or replace function public.save_client_legal_details(p_details jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.require_contract_write_session();
  account record;
  clean jsonb := '{}'::jsonb;
  field text;
  field_value text;
  existing_id uuid;
begin
  select * into account from public.my_contract_account();
  if not account.can_edit then
    raise exception 'Only the account owner or a company administrator can change legal details' using errcode = '42501';
  end if;
  if p_details is null or jsonb_typeof(p_details) <> 'object' then raise exception 'Legal details are required' using errcode = '22023'; end if;
  foreach field in array array['legal_name', 'entity_type', 'registration_number', 'tax_id', 'registered_address', 'country_code', 'region', 'governing_law', 'signatory_name', 'signatory_title', 'notices_email'] loop
    field_value := nullif(btrim(coalesce(p_details ->> field, '')), '');
    if field_value is not null and (position('{{' in field_value) > 0 or position('}}' in field_value) > 0) then
      raise exception 'Legal details cannot contain {{ or }}' using errcode = '23514';
    end if;
    clean := clean || jsonb_build_object(field, field_value);
  end loop;
  if clean ->> 'country_code' is not null then clean := jsonb_set(clean, '{country_code}', to_jsonb(upper(clean ->> 'country_code'))); end if;

  select id into existing_id from public.client_legal_details
  where company_id is not distinct from account.company_id and owner_user_id is not distinct from account.owner_user_id
  for update;
  if existing_id is null then
    insert into public.client_legal_details (company_id, owner_user_id) values (account.company_id, account.owner_user_id)
    returning id into existing_id;
  end if;
  update public.client_legal_details set
    legal_name = clean ->> 'legal_name', entity_type = clean ->> 'entity_type',
    registration_number = clean ->> 'registration_number', tax_id = clean ->> 'tax_id',
    registered_address = clean ->> 'registered_address', country_code = clean ->> 'country_code',
    region = clean ->> 'region', governing_law = clean ->> 'governing_law',
    signatory_name = clean ->> 'signatory_name', signatory_title = clean ->> 'signatory_title',
    notices_email = clean ->> 'notices_email', updated_by_user_id = caller_id, updated_at = now()
  where id = existing_id;
  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, new_values)
  values (caller_id, 'client_legal_details.update', 'client_legal_details', existing_id,
    jsonb_build_object('company_id', account.company_id, 'fields', (select coalesce(jsonb_agg(entry.key), '[]'::jsonb) from jsonb_each_text(clean) entry where entry.value is not null)));
  return clean;
end;
$$;
revoke all on function public.save_client_legal_details(jsonb) from public, anon;
grant execute on function public.save_client_legal_details(jsonb) to authenticated;

create or replace function public.get_my_freelancer_legal_details()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  legal public.freelancer_legal_details%rowtype;
begin
  if caller_id is null or public.current_user_role() <> 'freelancer' then
    raise exception 'A freelancer account is required' using errcode = '42501';
  end if;
  select * into legal from public.freelancer_legal_details where user_id = caller_id;
  return jsonb_build_object('legal_name', legal.legal_name, 'business_name', legal.business_name, 'tax_id', legal.tax_id,
    'address', legal.address, 'country_code', legal.country_code, 'updated_at', legal.updated_at);
end;
$$;
revoke all on function public.get_my_freelancer_legal_details() from public, anon;
grant execute on function public.get_my_freelancer_legal_details() to authenticated;

create or replace function public.save_freelancer_legal_details(p_details jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.require_contract_write_session();
  clean jsonb := '{}'::jsonb;
  field text;
  field_value text;
begin
  if public.current_user_role() <> 'freelancer' then raise exception 'A freelancer account is required' using errcode = '42501'; end if;
  if p_details is null or jsonb_typeof(p_details) <> 'object' then raise exception 'Legal details are required' using errcode = '22023'; end if;
  foreach field in array array['legal_name', 'business_name', 'tax_id', 'address', 'country_code'] loop
    field_value := nullif(btrim(coalesce(p_details ->> field, '')), '');
    if field_value is not null and (position('{{' in field_value) > 0 or position('}}' in field_value) > 0) then
      raise exception 'Legal details cannot contain {{ or }}' using errcode = '23514';
    end if;
    clean := clean || jsonb_build_object(field, field_value);
  end loop;
  if clean ->> 'country_code' is not null then clean := jsonb_set(clean, '{country_code}', to_jsonb(upper(clean ->> 'country_code'))); end if;
  insert into public.freelancer_legal_details as existing (user_id, legal_name, business_name, tax_id, address, country_code)
  values (caller_id, clean ->> 'legal_name', clean ->> 'business_name', clean ->> 'tax_id', clean ->> 'address', clean ->> 'country_code')
  on conflict (user_id) do update set
    legal_name = excluded.legal_name, business_name = excluded.business_name, tax_id = excluded.tax_id,
    address = excluded.address, country_code = excluded.country_code, updated_at = now();
  return clean;
end;
$$;
revoke all on function public.save_freelancer_legal_details(jsonb) from public, anon;
grant execute on function public.save_freelancer_legal_details(jsonb) to authenticated;

-- Shared checks for a template body.
create or replace function public.validate_agreement_body(p_body text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  unknown text[];
begin
  if p_body is null or length(btrim(p_body)) = 0 then raise exception 'The agreement text is empty' using errcode = '23514'; end if;
  if octet_length(p_body) > 102400 then raise exception 'The agreement text is longer than 100 KB' using errcode = '23514'; end if;
  unknown := public.agreement_unknown_fields(p_body);
  if cardinality(unknown) > 0 then
    raise exception 'Unknown merge fields: %', array_to_string(array(select '{{' || item || '}}' from unnest(unknown) item), ', ')
      using errcode = '23514', hint = 'workora_unknown_merge_fields';
  end if;
end;
$$;
grant execute on function public.validate_agreement_body(text) to authenticated, service_role;

-- Create (p_template_id null) or edit one of the account's templates.
create or replace function public.save_contract_template(
  p_template_id uuid,
  p_name text,
  p_description text,
  p_body text,
  p_expected_version integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.require_contract_write_session();
  account record;
  template_record public.contract_templates%rowtype;
  clean_name text := btrim(coalesce(p_name, ''));
  clean_description text := btrim(coalesce(p_description, ''));
begin
  if length(clean_name) not between 2 and 120 then raise exception 'Give the template a name (2 to 120 characters)' using errcode = '23514'; end if;
  if length(clean_description) > 500 then raise exception 'Keep the description under 500 characters' using errcode = '23514'; end if;
  perform public.validate_agreement_body(p_body);
  if p_template_id is null then
    select * into account from public.my_contract_account();
    if not account.can_edit then raise exception 'Only the account owner or a company administrator can change templates' using errcode = '42501'; end if;
    insert into public.contract_templates (company_id, owner_user_id, name, description, body, created_by_user_id, updated_by_user_id)
    values (account.company_id, account.owner_user_id, clean_name, clean_description, p_body, caller_id, caller_id)
    returning * into template_record;
    insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, new_values)
    values (caller_id, 'contract_template.create', 'contract_templates', template_record.id, jsonb_build_object('name', clean_name));
    return public.contract_template_json(template_record, true);
  end if;
  select * into template_record from public.contract_templates where id = p_template_id for update;
  if not found or (template_record.system_key is null and not public.can_use_contract_account(template_record.company_id, template_record.owner_user_id, false)) then
    raise exception 'Template not found' using errcode = 'P0002';
  end if;
  if template_record.system_key is not null then
    raise exception 'The GoWorkora standard agreement is read-only. Customise it to make your own copy.' using errcode = '42501';
  end if;
  if not public.can_use_contract_account(template_record.company_id, template_record.owner_user_id, true) then
    raise exception 'Only the account owner or a company administrator can change templates' using errcode = '42501';
  end if;
  if p_expected_version is not null and p_expected_version <> template_record.version then
    raise exception 'Someone else changed this template. Reload to see version %.', template_record.version using errcode = '40001';
  end if;
  if template_record.name = clean_name and template_record.description = clean_description and template_record.body = p_body then
    return public.contract_template_json(template_record, true);
  end if;
  update public.contract_templates
  set name = clean_name, description = clean_description, body = p_body, version = version + 1, updated_by_user_id = caller_id
  where id = p_template_id
  returning * into template_record;
  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, new_values)
  values (caller_id, 'contract_template.update', 'contract_templates', template_record.id,
    jsonb_build_object('name', clean_name, 'version', template_record.version));
  return public.contract_template_json(template_record, true);
end;
$$;
revoke all on function public.save_contract_template(uuid, text, text, text, integer) from public, anon;
grant execute on function public.save_contract_template(uuid, text, text, text, integer) to authenticated;

-- "Customise" (copy of the standard agreement) and "Duplicate" (copy of one of the account's own).
create or replace function public.duplicate_contract_template(p_source_id uuid, p_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.require_contract_write_session();
  account record;
  source public.contract_templates%rowtype;
  created public.contract_templates%rowtype;
  new_name text;
begin
  select * into account from public.my_contract_account();
  if not account.can_edit then raise exception 'Only the account owner or a company administrator can change templates' using errcode = '42501'; end if;
  select * into source from public.contract_templates where id = p_source_id;
  if not found or (source.system_key is null and not (
    source.company_id is not distinct from account.company_id and source.owner_user_id is not distinct from account.owner_user_id)) then
    raise exception 'Template not found' using errcode = 'P0002';
  end if;
  new_name := left(coalesce(nullif(btrim(p_name), ''),
    case when source.system_key is not null then 'My freelance agreement' else 'Copy of ' || source.name end), 120);
  insert into public.contract_templates (company_id, owner_user_id, name, description, body, created_by_user_id, updated_by_user_id)
  values (account.company_id, account.owner_user_id, new_name, source.description, source.body, caller_id, caller_id)
  returning * into created;
  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, new_values)
  values (caller_id, 'contract_template.create', 'contract_templates', created.id,
    jsonb_build_object('name', new_name, 'copied_from', source.id, 'copied_version', source.version));
  return public.contract_template_json(created, true);
end;
$$;
revoke all on function public.duplicate_contract_template(uuid, text) from public, anon;
grant execute on function public.duplicate_contract_template(uuid, text) to authenticated;

-- p_template_id null: back to the GoWorkora standard agreement as the default.
create or replace function public.set_default_contract_template(p_template_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.require_contract_write_session();
  account record;
  template_record public.contract_templates%rowtype;
begin
  select * into account from public.my_contract_account();
  if not account.can_edit then raise exception 'Only the account owner or a company administrator can change templates' using errcode = '42501'; end if;
  if p_template_id is not null then
    select * into template_record from public.contract_templates where id = p_template_id for update;
    if not found then raise exception 'Template not found' using errcode = 'P0002'; end if;
    if template_record.system_key is null and not (
      template_record.company_id is not distinct from account.company_id and template_record.owner_user_id is not distinct from account.owner_user_id) then
      raise exception 'Template not found' using errcode = 'P0002';
    end if;
    if template_record.status <> 'active' then raise exception 'Restore an archived template before making it the default' using errcode = '23514'; end if;
  end if;
  update public.contract_templates set is_default = false
  where is_default and company_id is not distinct from account.company_id and owner_user_id is not distinct from account.owner_user_id
    and id is distinct from p_template_id;
  if p_template_id is not null and template_record.system_key is null then
    update public.contract_templates set is_default = true where id = p_template_id and not is_default;
  end if;
  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, new_values)
  values (caller_id, 'contract_template.set_default', 'contract_templates', p_template_id, jsonb_build_object('company_id', account.company_id));
end;
$$;
revoke all on function public.set_default_contract_template(uuid) from public, anon;
grant execute on function public.set_default_contract_template(uuid) to authenticated;

create or replace function public.set_contract_template_archived(p_template_id uuid, p_archived boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.require_contract_write_session();
  template_record public.contract_templates%rowtype;
begin
  select * into template_record from public.contract_templates where id = p_template_id for update;
  if not found or template_record.system_key is not null
    or not public.can_use_contract_account(template_record.company_id, template_record.owner_user_id, false) then
    raise exception 'Template not found' using errcode = 'P0002';
  end if;
  if not public.can_use_contract_account(template_record.company_id, template_record.owner_user_id, true) then
    raise exception 'Only the account owner or a company administrator can change templates' using errcode = '42501';
  end if;
  update public.contract_templates
  set status = case when p_archived then 'archived' else 'active' end,
      is_default = case when p_archived then false else is_default end,
      updated_by_user_id = caller_id
  where id = p_template_id and status <> case when p_archived then 'archived' else 'active' end
  returning * into template_record;
  if found then
    insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, new_values)
    values (caller_id, case when p_archived then 'contract_template.archive' else 'contract_template.restore' end,
      'contract_templates', p_template_id, '{}'::jsonb);
  else
    select * into template_record from public.contract_templates where id = p_template_id;
  end if;
  return public.contract_template_json(template_record, false);
end;
$$;
revoke all on function public.set_contract_template_archived(uuid, boolean) from public, anon;
grant execute on function public.set_contract_template_archived(uuid, boolean) to authenticated;

create or replace function public.delete_contract_template(p_template_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.require_contract_write_session();
  template_record public.contract_templates%rowtype;
  usage jsonb;
  pending_count integer;
  active_count integer;
begin
  select * into template_record from public.contract_templates where id = p_template_id for update;
  if not found or template_record.system_key is not null
    or not public.can_use_contract_account(template_record.company_id, template_record.owner_user_id, false) then
    raise exception 'Template not found' using errcode = 'P0002';
  end if;
  if not public.can_use_contract_account(template_record.company_id, template_record.owner_user_id, true) then
    raise exception 'Only the account owner or a company administrator can delete templates' using errcode = '42501';
  end if;
  usage := public.contract_template_usage(p_template_id);
  pending_count := (usage ->> 'pending_offers')::integer;
  active_count := (usage ->> 'active_contracts')::integer;
  if pending_count + active_count > 0 then
    raise exception 'Used by %. Archive it instead to hide it from new offers.',
      concat_ws(' and ',
        case when active_count > 0 then active_count || ' active contract' || case when active_count = 1 then '' else 's' end end,
        case when pending_count > 0 then pending_count || ' pending offer' || case when pending_count = 1 then '' else 's' end end)
      using errcode = '23514', hint = 'workora_template_in_use';
  end if;
  delete from public.contract_templates where id = p_template_id;
  insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, old_values)
  values (caller_id, 'contract_template.delete', 'contract_templates', p_template_id,
    jsonb_build_object('name', template_record.name, 'version', template_record.version));
end;
$$;
revoke all on function public.delete_contract_template(uuid) from public, anon;
grant execute on function public.delete_contract_template(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Offers with a written agreement.
-- ---------------------------------------------------------------------------
-- Templates the client side can attach to an offer on this proposal: the
-- standard agreement and the task account's active templates.
create or replace function public.list_offer_templates(p_proposal_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  job_record public.jobs%rowtype;
  account_company uuid;
  account_owner uuid;
  default_id uuid;
begin
  select job.* into job_record from public.proposals proposal join public.jobs job on job.id = proposal.job_id where proposal.id = p_proposal_id;
  if job_record.id is null or public.is_admin() or not public.can_manage_job(job_record.id) then
    raise exception 'Not authorized to send an offer' using errcode = '42501';
  end if;
  account_company := job_record.company_id;
  account_owner := case when job_record.company_id is null then job_record.client_user_id end;
  select id into default_id from public.contract_templates
  where is_default and status = 'active' and company_id is not distinct from account_company and owner_user_id is not distinct from account_owner;
  return jsonb_build_object(
    'default_template_id', coalesce(default_id, (select id from public.contract_templates where system_key = 'standard')),
    'can_edit_templates', public.can_use_contract_account(account_company, account_owner, true),
    'templates', coalesce((
      select jsonb_agg(public.contract_template_json(template, true) order by template.system_key is null, lower(template.name))
      from public.contract_templates template
      where template.status = 'active'
        and (template.system_key is not null
          or (template.company_id is not distinct from account_company and template.owner_user_id is not distinct from account_owner))
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.list_offer_templates(uuid) from public, anon;
grant execute on function public.list_offer_templates(uuid) to authenticated;

-- The template an offer may use: the standard one or an active template of the task's account.
create or replace function public.offer_template_for_job(p_template_id uuid, p_job_id uuid)
returns public.contract_templates
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  job_record public.jobs%rowtype;
  template_record public.contract_templates%rowtype;
begin
  select * into job_record from public.jobs where id = p_job_id;
  select * into template_record from public.contract_templates where id = p_template_id;
  if template_record.id is null or template_record.status <> 'active' or not (
    template_record.system_key is not null
    or (template_record.company_id is not distinct from job_record.company_id
      and template_record.owner_user_id is not distinct from case when job_record.company_id is null then job_record.client_user_id end)
  ) then
    raise exception 'Choose one of your active templates or the GoWorkora standard agreement' using errcode = '23514';
  end if;
  return template_record;
end;
$$;
revoke all on function public.offer_template_for_job(uuid, uuid) from public, anon, authenticated;

-- What the freelancer would receive, before the offer is sent (client side).
create or replace function public.preview_offer_agreement(
  p_proposal_id uuid,
  p_template_id uuid,
  p_body text default null,
  p_offered_rate_minor bigint default null,
  p_offered_budget_minor bigint default null,
  p_estimated_duration text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  proposal_record public.proposals%rowtype;
  template_record public.contract_templates%rowtype;
  source_body text;
  values_map jsonb;
begin
  select * into proposal_record from public.proposals where id = p_proposal_id;
  if proposal_record.id is null or public.is_admin() or not public.can_manage_job(proposal_record.job_id) then
    raise exception 'Not authorized to send an offer' using errcode = '42501';
  end if;
  template_record := public.offer_template_for_job(p_template_id, proposal_record.job_id);
  source_body := coalesce(p_body, template_record.body);
  if octet_length(source_body) > 102400 then raise exception 'The agreement text is longer than 100 KB' using errcode = '23514'; end if;
  values_map := public.agreement_offer_values(p_proposal_id, p_offered_rate_minor, p_offered_budget_minor, p_estimated_duration, public.current_active_user(), now())
    || public.agreement_freelancer_values(proposal_record.freelancer_user_id, false);
  return jsonb_build_object(
    'body', public.agreement_render(source_body, values_map),
    'unknown_fields', to_jsonb(public.agreement_unknown_fields(source_body)),
    'template_name', template_record.name, 'template_version', template_record.version
  );
end;
$$;
revoke all on function public.preview_offer_agreement(uuid, uuid, text, bigint, bigint, text) from public, anon;
grant execute on function public.preview_offer_agreement(uuid, uuid, text, bigint, bigint, text) to authenticated;

drop function if exists public.send_proposal_offer(uuid, bigint, bigint, text, text);
create or replace function public.send_proposal_offer(
  p_proposal_id uuid,
  p_offered_rate_minor bigint default null,
  p_offered_budget_minor bigint default null,
  p_estimated_duration text default null,
  p_terms text default null,
  p_template_id uuid default null,
  p_agreement_body text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  proposal_record public.proposals%rowtype;
  job_record public.jobs%rowtype;
  template_record public.contract_templates%rowtype;
  offer_id uuid;
  source_body text;
  values_map jsonb;
  draft text;
  sent_at timestamptz := now();
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select * into proposal_record from public.proposals where id = p_proposal_id for update;
  if not found then raise exception 'Proposal not found' using errcode = 'P0002'; end if;
  select * into job_record from public.jobs where id = proposal_record.job_id for update;
  if not public.can_manage_job(job_record.id) then raise exception 'Not authorized to send an offer' using errcode = '42501'; end if;
  if job_record.status <> 'published' or proposal_record.status not in ('submitted', 'viewed', 'shortlisted', 'interview') then
    raise exception 'This application is no longer eligible for an offer' using errcode = '23514';
  end if;
  if job_record.engagement_type = 'hourly' then
    if coalesce(p_offered_rate_minor, 0) <= 0 or p_offered_budget_minor is not null then
      raise exception 'Enter a positive hourly offer' using errcode = '23514';
    end if;
  elsif coalesce(p_offered_budget_minor, 0) <= 0 or p_offered_rate_minor is not null then
    raise exception 'Enter a positive fixed-price offer' using errcode = '23514';
  end if;
  if p_estimated_duration is not null and length(p_estimated_duration) > 120 then
    raise exception 'Offer duration is too long' using errcode = '23514';
  end if;
  if p_terms is not null and length(p_terms) > 10000 then
    raise exception 'Offer terms are too long' using errcode = '23514';
  end if;
  -- Written agreement (optional): a template, possibly edited for this offer.
  if p_agreement_body is not null and p_template_id is null then
    raise exception 'Choose the template this agreement starts from' using errcode = '23514';
  end if;
  if p_template_id is not null then
    template_record := public.offer_template_for_job(p_template_id, job_record.id);
    source_body := coalesce(p_agreement_body, template_record.body);
    perform public.validate_agreement_body(source_body);
  end if;

  update public.proposal_offers set status = 'withdrawn', updated_at = now()
  where proposal_id = p_proposal_id and status = 'pending';
  insert into public.proposal_offers (
    proposal_id, sender_user_id, offered_rate_minor, offered_budget_minor,
    currency, estimated_duration, terms
  ) values (
    p_proposal_id, caller_id, p_offered_rate_minor, p_offered_budget_minor,
    job_record.currency, nullif(trim(p_estimated_duration), ''), coalesce(p_terms, '')
  ) returning id into offer_id;

  if template_record.id is not null then
    values_map := public.agreement_offer_values(p_proposal_id, p_offered_rate_minor, p_offered_budget_minor, p_estimated_duration, caller_id, sent_at);
    draft := public.agreement_render(source_body, values_map);
    insert into public.contract_agreements (
      offer_id, proposal_id, job_id, client_user_id, freelancer_user_id, company_id,
      template_id, template_name, template_version, template_is_system, edited_for_offer,
      draft_body, draft_sha256, client_party, sent_by_user_id, sent_at
    ) values (
      offer_id, p_proposal_id, job_record.id, job_record.client_user_id, proposal_record.freelancer_user_id, job_record.company_id,
      template_record.id, template_record.name, template_record.version, template_record.system_key is not null,
      source_body is distinct from template_record.body,
      draft, public.agreement_sha256(draft), public.agreement_party(values_map, 'client'), caller_id, sent_at
    );
  end if;

  insert into public.notifications (user_id, notification_type, title, body, action_url, data)
  values (
    proposal_record.freelancer_user_id, 'proposal_offer_received', 'You received a job offer',
    job_record.title, '#proposals/' || p_proposal_id::text,
    jsonb_build_object('proposal_id', p_proposal_id, 'offer_id', offer_id, 'job_id', job_record.id,
      'has_agreement', template_record.id is not null)
  );
  return offer_id;
end;
$$;
revoke all on function public.send_proposal_offer(uuid, bigint, bigint, text, text, uuid, text) from public, anon;
grant execute on function public.send_proposal_offer(uuid, bigint, bigint, text, text, uuid, text) to authenticated;

-- One agreement as a party (or an administrator) sees it.
create or replace function public.contract_agreement_json(p_agreement public.contract_agreements, p_viewer text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  offer_status text;
  shown_body text;
  shown_hash text;
begin
  select status into offer_status from public.proposal_offers where id = p_agreement.offer_id;
  if p_agreement.accepted_at is not null then
    shown_body := p_agreement.body;
    shown_hash := p_agreement.sha256;
  elsif p_viewer = 'freelancer' then
    -- The exact text the freelancer accepts: their own details filled in.
    shown_body := public.agreement_render(p_agreement.draft_body, public.agreement_freelancer_values(p_agreement.freelancer_user_id, true));
    shown_hash := public.agreement_sha256(shown_body);
  else
    shown_body := public.agreement_render(p_agreement.draft_body, public.agreement_freelancer_values(p_agreement.freelancer_user_id, false));
    shown_hash := null;
  end if;
  return jsonb_build_object(
    'id', p_agreement.id, 'offer_id', p_agreement.offer_id, 'offer_status', offer_status,
    'proposal_id', p_agreement.proposal_id, 'contract_id', p_agreement.contract_id,
    'template_id', p_agreement.template_id, 'template_name', p_agreement.template_name,
    'template_version', p_agreement.template_version, 'template_is_system', p_agreement.template_is_system,
    'edited_for_offer', p_agreement.edited_for_offer,
    'body', shown_body, 'sha256', shown_hash, 'viewer', p_viewer,
    'sent_at', p_agreement.sent_at, 'sent_by', public.notification_person_name(p_agreement.sent_by_user_id),
    'accepted_at', p_agreement.accepted_at, 'accepted_by', public.notification_person_name(p_agreement.accepted_by_user_id),
    'client_party', p_agreement.client_party,
    'freelancer_party', case when p_agreement.accepted_at is not null then p_agreement.freelancer_party end
  );
end;
$$;
revoke all on function public.contract_agreement_json(public.contract_agreements, text) from public, anon, authenticated;

create or replace function public.get_offer_agreement(p_offer_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  agreement public.contract_agreements%rowtype;
begin
  if caller_id is null or public.is_admin() then raise exception 'Not authorized for this offer' using errcode = '42501'; end if;
  select * into agreement from public.contract_agreements where offer_id = p_offer_id;
  if agreement.id is null then
    -- No agreement: still only a party may ask.
    if not exists (
      select 1 from public.proposal_offers offer join public.proposals proposal on proposal.id = offer.proposal_id
      where offer.id = p_offer_id and (proposal.freelancer_user_id = caller_id or public.can_manage_job(proposal.job_id))
    ) then
      raise exception 'Not authorized for this offer' using errcode = '42501';
    end if;
    return null;
  end if;
  if agreement.freelancer_user_id = caller_id then
    return public.contract_agreement_json(agreement, 'freelancer');
  end if;
  if (agreement.contract_id is not null and public.can_access_contract(agreement.contract_id)) or public.can_manage_job(agreement.job_id) then
    return public.contract_agreement_json(agreement, 'client');
  end if;
  raise exception 'Not authorized for this offer' using errcode = '42501';
end;
$$;
revoke all on function public.get_offer_agreement(uuid) from public, anon;
grant execute on function public.get_offer_agreement(uuid) to authenticated;

create or replace function public.get_contract_agreement(p_contract_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public.current_active_user();
  agreement public.contract_agreements%rowtype;
begin
  if caller_id is null or public.is_admin() or not public.can_access_contract(p_contract_id) then
    raise exception 'Not authorized for this contract' using errcode = '42501';
  end if;
  select * into agreement from public.contract_agreements where contract_id = p_contract_id;
  if agreement.id is null then return null; end if;
  return public.contract_agreement_json(agreement, case when agreement.freelancer_user_id = caller_id then 'freelancer' else 'client' end);
end;
$$;
revoke all on function public.get_contract_agreement(uuid) from public, anon;
grant execute on function public.get_contract_agreement(uuid) to authenticated;

-- Read-only, for administrators who can already read contracts or disputes.
create or replace function public.admin_contract_agreement(p_contract_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  agreement public.contract_agreements%rowtype;
begin
  if not (public.admin_has_permission('trust.read') or public.admin_has_permission('marketplace.read')) then
    raise exception 'Administrator permission is required' using errcode = '42501';
  end if;
  select * into agreement from public.contract_agreements where contract_id = p_contract_id;
  if agreement.id is null then return null; end if;
  return public.contract_agreement_json(agreement, 'admin');
end;
$$;
revoke all on function public.admin_contract_agreement(uuid) from public, anon;
grant execute on function public.admin_contract_agreement(uuid) to authenticated;

-- Accepting an offer with an agreement needs the SHA-256 of the text the
-- freelancer read (get_offer_agreement). The agreement is signed, the offer
-- accepted and the contract created in this one transaction.
drop function if exists public.respond_to_proposal_offer(uuid, text);
create or replace function public.respond_to_proposal_offer(p_offer_id uuid, p_decision text, p_agreement_sha256 text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  offer_record public.proposal_offers%rowtype;
  proposal_record public.proposals%rowtype;
  job_record public.jobs%rowtype;
  agreement public.contract_agreements%rowtype;
  freelancer_values jsonb;
  final_body text;
  final_hash text;
  new_contract_id uuid;
begin
  if caller_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if p_decision not in ('accepted', 'declined') then raise exception 'Choose accept or decline' using errcode = '23514'; end if;
  select * into offer_record from public.proposal_offers where id = p_offer_id for update;
  if not found then raise exception 'Offer not found' using errcode = 'P0002'; end if;
  select * into proposal_record from public.proposals where id = offer_record.proposal_id for update;
  if proposal_record.freelancer_user_id <> caller_id then raise exception 'Only the applicant can respond to this offer' using errcode = '42501'; end if;
  if offer_record.status <> 'pending' then raise exception 'This offer is no longer awaiting a response' using errcode = '23514'; end if;
  select * into job_record from public.jobs where id = proposal_record.job_id;
  if p_decision = 'declined' then
    update public.proposal_offers set status = 'declined', responded_at = now(), updated_at = now()
    where id = p_offer_id returning * into offer_record;
    insert into public.notifications (user_id, notification_type, title, body, action_url, data)
    values (job_record.client_user_id, 'proposal_offer_declined', 'Offer declined', job_record.title,
      '#proposals/' || proposal_record.id::text,
      jsonb_build_object('proposal_id', proposal_record.id, 'offer_id', p_offer_id));
    return jsonb_build_object('decision', p_decision, 'contract_id', null);
  end if;

  select * into agreement from public.contract_agreements where offer_id = p_offer_id for update;
  if agreement.id is not null then
    freelancer_values := public.agreement_freelancer_values(caller_id, true);
    final_body := public.agreement_render(agreement.draft_body, freelancer_values);
    final_hash := public.agreement_sha256(final_body);
    if p_agreement_sha256 is null then
      raise exception 'Read the agreement and tick "I have read and agree to this agreement" before accepting' using errcode = '23514', hint = 'workora_agreement_required';
    end if;
    if lower(p_agreement_sha256) <> final_hash then
      raise exception 'The agreement changed since you opened it. Read the latest version before accepting.' using errcode = '40001', hint = 'workora_agreement_changed';
    end if;
  end if;

  update public.proposal_offers set status = 'accepted', responded_at = now(), updated_at = now()
  where id = p_offer_id returning * into offer_record;
  new_contract_id := public.create_contract_atomically(proposal_record.id, job_record.title, 1000);

  if agreement.id is not null then
    perform set_config('workora.allow_agreement_accept', 'on', true);
    update public.contract_agreements
    set body = final_body, sha256 = final_hash, freelancer_party = public.agreement_party(freelancer_values, 'freelancer'),
        accepted_by_user_id = caller_id, accepted_at = now(), contract_id = new_contract_id
    where id = agreement.id;
    perform set_config('workora.allow_agreement_accept', 'off', true);
    insert into public.contract_events (contract_id, actor_user_id, event_type, to_status, metadata)
    values (new_contract_id, caller_id, 'agreement_signed', null,
      jsonb_build_object('agreement_id', agreement.id, 'sha256', final_hash, 'template_name', agreement.template_name,
        'template_version', agreement.template_version));
    insert into public.audit_logs (actor_user_id, action, entity_table, entity_id, new_values)
    values (caller_id, 'contract_agreement.accept', 'contract_agreements', agreement.id,
      jsonb_build_object('contract_id', new_contract_id, 'offer_id', p_offer_id, 'sha256', final_hash));
  end if;
  return jsonb_build_object('decision', p_decision, 'contract_id', new_contract_id, 'agreement_id', agreement.id);
end;
$$;
revoke all on function public.respond_to_proposal_offer(uuid, text, text) from public, anon;
grant execute on function public.respond_to_proposal_offer(uuid, text, text) to authenticated;
