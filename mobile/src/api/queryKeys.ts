// Every React Query key lives here so invalidation is predictable. Keys start
// with the domain, then the user id for per-member data, then parameters.
export const queryKeys = {
  profile: (userId: string) => ["account", userId, "profile"] as const,
  companyInvitations: (userId: string) => ["account", userId, "company-invitations"] as const,
  unreadCounts: (userId: string) => ["notifications", userId, "unread-counts"] as const,
  goSparkWallet: (userId: string) => ["gosparks", userId, "wallet"] as const,
};
