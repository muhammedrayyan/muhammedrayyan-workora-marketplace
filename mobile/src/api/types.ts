// Row and RPC shapes used by the app. Keep these aligned with the database
// (supabase/migrations) and the website's queries; prefer narrow types that
// describe what the app reads over generated "everything" types.

export type TrustedRole = "client" | "freelancer" | "admin";
export type AccountStatus = "pending" | "active" | "suspended" | "deactivated";
export type ProfileReviewStatus = "draft" | "pending" | "changes_requested" | "approved" | "rejected";

/** profiles row as loaded by the website's loadProfileForUser (+ optional fields). */
export type AccountProfile = {
  role: TrustedRole;
  full_name: string | null;
  location: string | null;
  headline: string | null;
  organization: string | null;
  email_verified_at: string | null;
  account_status: AccountStatus | string | null;
  onboarding_completed: boolean | null;
  onboarding_step: string | number | null;
  // Optional columns, read separately so an older database never blocks sign-in.
  is_demo?: boolean;
  profile_review_status?: ProfileReviewStatus | string | null;
  profile_review_reasons?: string[] | null;
  profile_review_note?: string | null;
  profile_review_submitted_at?: string | null;
  // From my_account_access(): a login lock or full restriction.
  access_locked?: boolean;
  lock_ends_at?: string | null;
};

/** my_account_access() */
export type AccountAccess = { locked?: boolean; lock_ends_at?: string | null } & Record<string, unknown>;

/** preview_my_company_invitations() rows */
export type CompanyInvitationPreview = {
  id: string;
  company_name: string;
  role: string;
  invited_by_name: string;
};

/** get_unread_counts() */
export type UnreadCounts = { messages: number; notifications: number };

/** get_gospark_wallet() */
export type GoSparkWallet = { balance: number } & Record<string, unknown>;
