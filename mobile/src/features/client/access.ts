// Company roles and what each may do, ported from the website:
//   shared/client-access.js            job managers, recruiters, loadClientCompanyAccess
//   features/payments/experience.js    COMPANY_PAYMENT_ROLES
//   pages/account-pages.js             canManageCompany (owner/admin)
// The database enforces every rule (RLS + RPC checks); these helpers only
// decide which buttons to show.

export const CLIENT_JOB_MANAGER_ROLES = Object.freeze(["owner", "admin", "hiring_manager"]);
export const CLIENT_RECRUITING_ROLES = Object.freeze([...CLIENT_JOB_MANAGER_ROLES, "recruiter"]);
/** Company roles that may see company contracts and milestone payments (matches can_access_contract). */
export const COMPANY_PAYMENT_ROLES = Object.freeze(["owner", "admin", "hiring_manager", "billing"]);
export const COMPANY_MANAGER_ROLES = Object.freeze(["owner", "admin"]);

export type AccessInput = { companyId: string | null; companyRole: string | null } | null | undefined;

export type ClientAccess = {
  companyId: string | null;
  companyRole: string | null;
  membershipStatus: string | null;
  canViewCompanyJobs: boolean;
  canManageJobs: boolean;
  canRecruit: boolean;
  canViewPayments: boolean;
  canManageCompany: boolean;
};

export function clientCanManageJobs(access: AccessInput): boolean {
  return Boolean(access && (!access.companyId || CLIENT_JOB_MANAGER_ROLES.includes(access.companyRole ?? "")));
}

export function clientCanRecruit(access: AccessInput): boolean {
  return Boolean(access && (!access.companyId || CLIENT_RECRUITING_ROLES.includes(access.companyRole ?? "")));
}

/** Payments are visible to independent clients and to owner/admin/hiring_manager/billing. */
export function clientCanViewPayments(access: AccessInput): boolean {
  return Boolean(access && (!access.companyId || COMPANY_PAYMENT_ROLES.includes(access.companyRole ?? "")));
}

/** Company profile and team management: owner and company administrators (or no company yet). */
export function clientCanManageCompany(access: AccessInput): boolean {
  return Boolean(access && (!access.companyId || COMPANY_MANAGER_ROLES.includes(access.companyRole ?? "")));
}

/**
 * Pure part of loadClientCompanyAccess: the owner is always "owner"; other
 * members only get their role while their membership is active.
 */
export function resolveClientAccess({
  userId,
  companyId,
  ownerUserId,
  membership,
}: {
  userId: string;
  companyId: string | null;
  ownerUserId?: string | null;
  membership?: { role?: string | null; status?: string | null } | null;
}): ClientAccess {
  if (!companyId) {
    return {
      companyId: null,
      companyRole: "owner",
      membershipStatus: "active",
      canViewCompanyJobs: true,
      canManageJobs: true,
      canRecruit: true,
      canViewPayments: true,
      canManageCompany: true,
    };
  }
  const isOwner = ownerUserId === userId;
  const membershipStatus = isOwner ? "active" : membership?.status || null;
  const companyRole = isOwner ? "owner" : membershipStatus === "active" ? membership?.role || null : null;
  const access = { companyId, companyRole };
  return {
    companyId,
    companyRole,
    membershipStatus,
    canViewCompanyJobs: Boolean(companyRole),
    canManageJobs: clientCanManageJobs(access),
    canRecruit: clientCanRecruit(access),
    canViewPayments: clientCanViewPayments(access),
    canManageCompany: clientCanManageCompany(access),
  };
}

/** PostgREST `or` filter used by scopeClientJobs / managedResourceFilter. */
export function clientScopeFilter(userId: string, access: Pick<ClientAccess, "companyId" | "canViewCompanyJobs"> | null): string | null {
  if (access?.companyId && access.canViewCompanyJobs) return `client_user_id.eq.${userId},company_id.eq.${access.companyId}`;
  return null;
}
