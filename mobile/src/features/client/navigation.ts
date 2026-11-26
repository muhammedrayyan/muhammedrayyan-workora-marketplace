import type { Href } from "expo-router";

/**
 * Push options for client routes: keep the tab's first screen (My jobs, Find
 * talent, Workspace) under a screen opened from another tab, so Back returns
 * through the tab and leaving a screen always "removes" it (the job editor's
 * unsaved-changes guard relies on that).
 */
export const ANCHOR = { withAnchor: true } as const;

// Client route builders, so screens never hand-write paths.
export const clientRoutes = {
  home: "/client" as Href,
  jobs: "/client/jobs" as Href,
  newJob: "/client/jobs/new" as Href,
  editJob: (slug: string) => `/client/jobs/${encodeURIComponent(slug)}/edit` as Href,
  jobProposals: (slug: string) => `/client/jobs/${encodeURIComponent(slug)}/proposals` as Href,
  proposals: (status?: string) => (status ? `/client/jobs/proposals?status=${encodeURIComponent(status)}` : "/client/jobs/proposals") as Href,
  proposal: (id: string, action?: "offer") => `/client/jobs/proposals/${encodeURIComponent(id)}${action ? `?action=${action}` : ""}` as Href,
  talent: "/client/talent" as Href,
  talentProfile: (slug: string) => `/client/talent/${encodeURIComponent(slug)}` as Href,
  manage: "/client/manage" as Href,
  contracts: "/client/manage/contracts" as Href,
  contract: (id: string) => `/client/manage/contracts/${encodeURIComponent(id)}` as Href,
  payments: "/client/manage/payments" as Href,
  company: "/client/manage/company" as Href,
  team: "/client/manage/company/members" as Href,
};

/**
 * Opens a conversation. The Messages tab (shared screens) reads the
 * `conversation` parameter; until it does, this still lands in the inbox.
 */
export function openConversation(router: { navigate(href: Href): void }, conversationId: string | null) {
  router.navigate((conversationId ? `/client/messages?conversation=${encodeURIComponent(conversationId)}` : "/client/messages") as Href);
}
