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

  // Messaging (features/messaging/workflow.js)
  messaging: (userId: string) => ["messaging", userId] as const,
  conversations: (userId: string) => ["messaging", userId, "conversations"] as const,
  conversation: (userId: string, conversationId: string) => ["messaging", userId, "conversation", conversationId] as const,
  conversationMessages: (userId: string, conversationId: string) => ["messaging", userId, "messages", conversationId] as const,

  // Notifications list + push token registration
  notifications: (userId: string) => ["notifications", userId, "list"] as const,
  pushRegistration: (userId: string) => ["push", userId, "registration"] as const,

  // Profile and onboarding (features/profile/*)
  profileDomain: (userId: string) => ["profile", userId] as const,
  ownProfile: (userId: string) => ["profile", userId, "own"] as const,
  /** Under the profile domain, so member-live profile updates and profile saves refresh it. */
  myAvatar: (userId: string) => ["profile", userId, "avatar"] as const,
  onboarding: (userId: string) => ["profile", userId, "onboarding"] as const,
  company: (userId: string) => ["profile", userId, "company"] as const,

  // Settings and account
  settings: (userId: string) => ["settings", userId] as const,
  notificationPreferences: (userId: string) => ["settings", userId, "notification-preferences"] as const,
  privacy: (userId: string) => ["settings", userId, "privacy"] as const,
  accountRequests: (userId: string) => ["settings", userId, "account-requests"] as const,

  // Help & support
  support: (userId: string) => ["support", userId] as const,
  supportRequests: (userId: string) => ["support", userId, "requests"] as const,
};
