// Every React Query key lives here so invalidation is predictable. Keys start
// with the domain, then the user id for per-member data, then parameters.
export const queryKeys = {
  profile: (userId: string) => ["account", userId, "profile"] as const,
  companyInvitations: (userId: string) => ["account", userId, "company-invitations"] as const,
  unreadCounts: (userId: string) => ["notifications", userId, "unread-counts"] as const,
  goSparkWallet: (userId: string) => ["gosparks", userId, "wallet"] as const,
  // Freelancer workspace
  freelancerDashboard: (userId: string) => ["dashboard", userId, "freelancer"] as const,
  jobs: (userId: string) => ["jobs", userId] as const,
  findWork: (userId: string, savedOnly: boolean) => ["jobs", userId, "find-work", savedOnly ? "saved" : "all"] as const,
  jobDetail: (userId: string, key: string) => ["jobs", userId, "detail", key] as const,
  proposals: (userId: string) => ["proposals", userId] as const,
  myProposals: (userId: string) => ["proposals", userId, "mine"] as const,
  proposalDetail: (userId: string, proposalId: string) => ["proposals", userId, "detail", proposalId] as const,
  invitations: (userId: string) => ["proposals", userId, "invitations"] as const,
  contracts: (userId: string) => ["contracts", userId] as const,
  contractList: (userId: string) => ["contracts", userId, "list"] as const,
  contractDetail: (userId: string, contractId: string) => ["contracts", userId, "detail", contractId] as const,
  earnings: (userId: string) => ["earnings", userId] as const,
  earningsOverview: (userId: string) => ["earnings", userId, "overview"] as const,
  transactions: (userId: string, type: string) => ["earnings", userId, "transactions", type] as const,
  paymentMode: () => ["gosparks", "payment-mode"] as const,
};
