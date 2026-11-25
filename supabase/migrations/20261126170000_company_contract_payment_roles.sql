-- N-1: company contracts, milestones and payment summaries are visible only to
-- company roles that manage hiring or billing (owner, company administrator,
-- hiring manager, billing). Recruiters, viewers and members keep access to
-- contracts they are personally a party to, but not to the company's
-- contracts or milestone payments.
--
-- can_access_contract() backs the contracts and milestones SELECT policies,
-- payment_contract_summary(), contract_workspace_summary(), disputes and
-- contract conversations, so narrowing it enforces the rule everywhere.
-- Milestone funding itself was already limited to the contract client.

create or replace function public.can_access_contract(p_contract_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_active_user() is not null
    and (
      public.is_admin()
      or exists (
        select 1
        from public.contracts as contract
        where contract.id = p_contract_id
          and (
            contract.client_user_id = public.current_active_user()
            or contract.freelancer_user_id = public.current_active_user()
            or (
              contract.company_id is not null
              and (
                exists (
                  select 1 from public.companies as company
                  where company.id = contract.company_id
                    and company.owner_user_id = public.current_active_user()
                )
                or public.is_company_member(
                  contract.company_id,
                  array['owner', 'admin', 'hiring_manager', 'billing']::text[]
                )
              )
            )
          )
      )
    )
$$;

-- create or replace keeps the existing grants; storage and table policies call it.
