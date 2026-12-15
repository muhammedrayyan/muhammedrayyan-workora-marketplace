// Company profile and team wording, ported from
// public/goworkora/pages/account-pages.js (companyPage, companyMembersPage).

import { randomUUID } from "expo-crypto";

export const COMPANY_SIZE_LABELS: [string, string][] = [
  ["solo", "Just me"],
  ["2-10", "2–10 people"],
  ["11-50", "11–50 people"],
  ["51-200", "51–200 people"],
  ["201-500", "201–500 people"],
  ["501-1000", "501–1,000 people"],
  ["1001+", "More than 1,000 people"],
];
export const COMPANY_VERIFICATION_LABELS: Record<string, string> = {
  unverified: "Not verified yet",
  pending: "Verification in review",
  verified: "Verified",
  rejected: "Verification declined",
};
export const COMPANY_ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Company administrator",
  hiring_manager: "Hiring manager",
  recruiter: "Recruiter",
  viewer: "Viewer",
  billing: "Billing",
  member: "Member",
};
export const MEMBER_STATUS_LABELS: Record<string, string> = { active: "Active", suspended: "Suspended", removed: "Removed" };
export const INVITATION_STATUS_LABELS: Record<string, string> = {
  pending: "Waiting for a reply",
  accepted: "Accepted",
  declined: "Declined",
  revoked: "Cancelled",
  expired: "Expired",
};
export const MEMBER_ROLE_OPTIONS: [string, string][] = [
  ["admin", "Company administrator"],
  ["hiring_manager", "Hiring manager"],
  ["recruiter", "Recruiter"],
  ["viewer", "Viewer"],
  ["billing", "Billing"],
  ["member", "Member"],
];

/** Only the owner may invite another administrator. */
export function inviteRoleOptions(myRole: string | null | undefined): [string, string][] {
  return MEMBER_ROLE_OPTIONS.filter(([value]) => value !== "admin" || myRole === "owner");
}

export const COMPANY_LOGO_TYPES = new Map([
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
]);
export const COMPANY_LOGO_MAX_BYTES = 5 * 1024 * 1024;

export function companyLogoProblem(file: { name: string; mimeType: string; size: number }): string | null {
  const extension = String(file.name || "").split(".").pop()?.toLowerCase() ?? "";
  if (!COMPANY_LOGO_TYPES.has(extension) || COMPANY_LOGO_TYPES.get(extension) !== file.mimeType || file.size > COMPANY_LOGO_MAX_BYTES) {
    return "Choose a JPG, PNG or WebP company logo no larger than 5 MB.";
  }
  return null;
}

export function companySlug(name: string, suffix: string = randomUUID().slice(0, 8)): string {
  const base =
    String(name || "company")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "company";
  return `${base}-${suffix}`;
}

/** account-pages friendlyError. */
export function companyFriendlyError(error: unknown, fallback = "Something went wrong. Please try again."): string {
  const message = String((error as { message?: unknown })?.message || "").toLowerCase();
  if (message.includes("recent authentication")) return "Confirm it’s you to submit this request.";
  if (message.includes("active contract")) return "Active contract obligations must be resolved before this request can be completed.";
  if (message.includes("row-level security") || message.includes("permission")) return "Your account is not permitted to perform that action.";
  if (message.includes("network") || message.includes("fetch")) return "Check your connection and try again.";
  return fallback;
}

/** invite_company_member errors: show the database's own wording for a few known cases. */
export function inviteErrorMessage(error: unknown): string {
  const message = String((error as { message?: unknown })?.message || "");
  return /valid email|too many invitations/i.test(message) ? message : companyFriendlyError(error, "The invitation could not be sent. Please try again.");
}

export const COMPANY_COPY = {
  introBody: "Freelancers see your company name, industry, size and description on your task posts. Keep them accurate so the right people apply.",
  noCompany: "Add your company so freelancers know who they will be working with.",
  readOnly: "Only the company owner or an administrator can change these details.",
  saved: "Company profile saved.",
  saveFailed: "The company profile could not be saved.",
  loadFailed: "Company information could not be loaded.",
  teamTitle: "Team members and what they can do",
  teamBody: "Hiring managers post tasks and decide on proposals. Recruiters find and invite talent. Viewers can see company activity but cannot change it.",
  inviteTitle: "Invite someone to your company",
  inviteBody:
    "They join only after they accept from their own GoWorkora client account. If they don’t have an account yet, the invitation waits for them when they sign up as a client with this email. Invitations expire after 14 days.",
  inviteSent: (email: string) => `Invitation sent to ${email}. They’ll join once they accept it.`,
  revokeConfirm: {
    title: "Cancel this invitation?",
    message: "The person will no longer be able to join with it. You can invite them again later.",
    confirmLabel: "Cancel invitation",
    cancelLabel: "Keep it",
  },
  revoked: "Invitation cancelled.",
  revokeFailed: "The invitation could not be cancelled.",
  accessUpdated: "Company access updated.",
  accessFailed: "Company access could not be updated.",
  noCompanyTeam: "Create your company profile to invite teammates, or accept an invitation from a company that has invited you.",
};
