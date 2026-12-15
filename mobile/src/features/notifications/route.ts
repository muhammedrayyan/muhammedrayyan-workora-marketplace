// Where a notification opens. Notification rows (and the pushes queued from
// them) carry the website's legacy hash link in action_url ("#messages/<id>",
// "#contracts/<id>", "#support"…) plus routing ids in data. notificationRoute()
// is the ONE place that maps them to an app screen; anything without a native
// screen yet opens the matching website page (pathFromLegacyHash, a port of
// routing/site-routes.js).
//
// Adding a native screen later is a one-line entry in NATIVE_ROUTES, e.g.
//   { hash: /^contracts\/([^/?]+)$/, client: (m) => `/client/contracts/${m[1]}` },

export type NotificationRole = "client" | "freelancer";

export type NotificationTarget = { kind: "native"; href: string } | { kind: "website"; path: string } | { kind: "none" };

export type NotificationLinkInput = {
  action_url?: unknown;
  notification_type?: unknown;
  data?: Record<string, unknown> | null;
};

type Resolver = string | ((match: RegExpMatchArray, ids: Record<string, string>) => string | null);
type NativeRoute = { hash: RegExp; both?: Resolver; freelancer?: Resolver; client?: Resolver };

const ID = /^[A-Za-z0-9_-]{1,64}$/;

// Ordered: the first matching entry with a resolver for the role wins.
const NATIVE_ROUTES: NativeRoute[] = [
  { hash: /^messages\/([^/?]+)$/, both: (m) => `/messages/${m[1]}` },
  { hash: /^messages$/, freelancer: "/freelancer/messages", client: "/client/messages" },
  { hash: /^notifications/, both: "/notifications" },
  { hash: /^dashboard(\/|$)/, freelancer: "/freelancer", client: "/client" },
  { hash: /^onboarding(\/|$)/, both: "/profile/edit" },
  { hash: /^profile$/, both: "/profile" },
  { hash: /^settings(\/|$)/, both: "/settings" },
  { hash: /^support(\/|$)/, both: (_m, ids) => (ids.support_request_id ? `/support/${ids.support_request_id}` : "/support") },
  // Freelancer workspace (app/freelancer/**).
  { hash: /^proposals\/([^/?]+)$/, freelancer: (m) => `/freelancer/proposals/${m[1]}` },
  // Proposal and contract notifications often link to the list and carry the id in data.
  { hash: /^proposals$/, freelancer: (_m, ids) => (ids.proposal_id ? `/freelancer/proposals/${ids.proposal_id}` : "/freelancer/proposals") },
  { hash: /^interviews\//, freelancer: "/freelancer/proposals" },
  { hash: /^contracts\/([^/?]+)$/, freelancer: (m) => `/freelancer/contracts/${m[1]}` },
  { hash: /^contracts$/, freelancer: (_m, ids) => (ids.contract_id ? `/freelancer/contracts/${ids.contract_id}` : "/freelancer/contracts") },
  { hash: /^invitations(\/|$)/, freelancer: "/freelancer/invitations" },
  { hash: /^payments(\/|$)/, freelancer: "/freelancer/earnings" },
  { hash: /^gosparks(\/|$)/, freelancer: "/freelancer/gosparks" },
  { hash: /^jobs$/, freelancer: "/freelancer/find-work", client: "/client/jobs" },
  { hash: /^jobs\/(?!manage$|new$)([^/?]+)$/, freelancer: (m) => `/freelancer/find-work/${m[1]}` },
  // Client workspace (app/client/**; contracts, payments and company live under manage/).
  { hash: /^contracts\/([^/?]+)$/, client: (m) => `/client/manage/contracts/${m[1]}` },
  { hash: /^contracts$/, client: (_m, ids) => (ids.contract_id ? `/client/manage/contracts/${ids.contract_id}` : "/client/manage/contracts") },
  { hash: /^payments(\/|$)/, client: "/client/manage/payments" },
  { hash: /^company\/members$/, client: "/client/manage/company/members" },
  { hash: /^company$/, client: "/client/manage/company" },
  { hash: /^proposals\/([^/?]+)$/, client: (m) => `/client/jobs/proposals/${m[1]}` },
  { hash: /^proposals$/, client: (_m, ids) => (ids.proposal_id ? `/client/jobs/proposals/${ids.proposal_id}` : "/client/jobs/proposals") },
  { hash: /^jobs\/manage$/, client: "/client/jobs" },
  { hash: /^jobs\/([^/?]+)\/proposals$/, client: (m) => `/client/jobs/${m[1]}/proposals` },
  { hash: /^jobs\/([^/?]+)\/edit$/, client: (m) => `/client/jobs/${m[1]}/edit` },
  { hash: /^jobs\/([^/?]+)\/preview$/, client: "/client/jobs" },
  { hash: /^talent(\/|$)/, client: "/client/talent" },
];

function safeIds(data: Record<string, unknown> | null | undefined): Record<string, string> {
  const ids: Record<string, string> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    if (key.endsWith("_id") && typeof value === "string" && ID.test(value)) ids[key] = value;
  }
  return ids;
}

/** The legacy hash path without "#" and query, or "" when the link is unusable (web: safeLegacyAppHash shape). */
export function legacyHashPath(actionUrl: unknown): { path: string; query: string } | null {
  if (typeof actionUrl !== "string" || actionUrl.length > 2048) return null;
  if (!/^#[A-Za-z0-9][A-Za-z0-9_/?=&.%+-]*$/.test(actionUrl)) return null;
  const [path = "", query = ""] = actionUrl.slice(1).split("?");
  if (path.split("/").some((part) => part === "." || part === "..")) return null;
  return { path: path.replace(/\/+$/, ""), query };
}

/** Port of routing/site-routes.js pathFromLegacyHash (website fallback). */
export function pathFromLegacyHash(value: unknown, role: string = "client"): string {
  const hash = String(value || "").replace(/^#/, "");
  const [hashPath = "", query = ""] = hash.split("?");
  const suffix = query ? `?${query}` : "";
  let match: RegExpMatchArray | null;
  const dashboardPath = (r: string | undefined) =>
    r === "admin" ? "/app/admin" : r === "freelancer" ? "/app/freelancer" : r === "client" ? "/app/client" : "/app/access-denied";
  if (!hashPath || hashPath === "top") return "/";
  if (hashPath === "account") return "/login";
  if (hashPath === "talent") return `/find-talent${suffix}`;
  if ((match = hashPath.match(/^freelancers\/([^/?#]+)/))) return `/find-talent/${match[1]}`;
  if (hashPath === "jobs") return role === "client" ? "/app/jobs" : `/find-work${suffix}`;
  if (hashPath === "jobs/manage") return "/app/jobs";
  if (hashPath === "jobs/new") return "/app/jobs/new";
  if ((match = hashPath.match(/^jobs\/([^/?#]+)\/(edit|preview|proposals)$/))) return `/app/jobs/${match[1]}/${match[2]}`;
  if ((match = hashPath.match(/^jobs\/([^/?#]+)/))) return `/jobs/${match[1]}`;
  if ((match = hashPath.match(/^proposals\/([^/]+)$/))) return `/app/proposals/${match[1]}${suffix}`;
  if ((match = hashPath.match(/^interviews\/([^/]+)$/))) return `/app/interviews/${match[1]}${suffix}`;
  if (hashPath === "proposals") return `/app/proposals${suffix}`;
  if (hash === "profile") return "/app/profile";
  if (hashPath === "dashboard") return dashboardPath(role);
  if (hashPath === "support") return `/app/support${suffix}`;
  if (hashPath === "settings") return `/app/settings${suffix}`;
  if (hash.startsWith("dashboard/")) return dashboardPath(hash.split("/")[1]);
  if (hash.startsWith("onboarding/")) return "/app/onboarding";
  if (hash === "settings/privacy") return "/app/settings/privacy";
  if (hash.startsWith("company/members")) return "/app/company/members";
  if (hash === "company") return "/app/company";
  if (hash.startsWith("invitations")) return "/app/invitations";
  if (hash.startsWith("contracts/")) return `/app/contracts/${hash.split("/")[1]}`;
  if (hash === "contracts") return "/app/contracts";
  if (hashPath === "reviews") return `/app/reviews${suffix}`;
  if (hash.startsWith("disputes/")) return `/app/disputes/${hash.split("/")[1]}`;
  if (hashPath === "disputes") return `/app/disputes${suffix}`;
  if (hash.startsWith("messages/")) return `/app/messages/${hash.split("/")[1]}`;
  if (hash === "messages") return "/app/messages";
  if (hash.startsWith("notifications")) return "/app/notifications";
  if (hash.startsWith("payments")) return role === "freelancer" ? "/app/earnings" : "/app/payments";
  if (hash.startsWith("gosparks")) return `/app/sparks${suffix}`;
  if (hashPath === "briefing") return `/app/briefing${suffix}`;
  if (hash === "reports") return "/app/reports";
  if (hash.startsWith("reports/transactions")) return `/app/reports/transactions${suffix}`;
  if (hash.startsWith("reports/invoices")) return `/app/reports/invoices${suffix}`;
  if (hash.startsWith("work-diary") || hash.startsWith("timesheet")) return `/app/timesheet${suffix}`;
  if (hash === "talent/saved") return "/app/saved-talent";
  if (hash === "talent/pipeline") return `/app/invitations${suffix || "?scope=sent"}`;
  if (hash === "admin") return "/app/admin";
  if (hash.startsWith("admin/security")) return `/app/admin/security${suffix}`;
  if ((match = hashPath.match(/^admin\/([a-z-]+)\/([0-9a-f-]{36})$/i))) return `/app/admin/${match[1]}/${match[2]}${suffix}`;
  if ((match = hashPath.match(/^admin\/([a-z-]+)$/))) return `/app/admin/${match[1]}${suffix}`;
  return "/";
}

/**
 * The screen a notification opens for this member. Native when the app has
 * the screen, otherwise the website page; "none" when the link is unusable
 * (the list just marks it read, like the website).
 */
export function notificationRoute(input: NotificationLinkInput, role: NotificationRole): NotificationTarget {
  const ids = safeIds(input.data);
  const parsed = legacyHashPath(input.action_url);
  // A message notification without a usable link still opens its conversation.
  if (!parsed && input.notification_type === "new_message" && ids.conversation_id) {
    return { kind: "native", href: `/messages/${ids.conversation_id}` };
  }
  if (!parsed || !parsed.path) return { kind: "none" };
  if (parsed.path === "admin" || parsed.path.startsWith("admin/")) return { kind: "none" };

  for (const route of NATIVE_ROUTES) {
    const match = parsed.path.match(route.hash);
    if (!match) continue;
    const resolver = route[role] ?? route.both;
    if (resolver === undefined) continue;
    if (match.slice(1).some((part) => part !== undefined && part !== "/" && part !== "" && !ID.test(part) && !/^(proposals|edit|preview)$/.test(part))) {
      continue;
    }
    const href = typeof resolver === "string" ? resolver : resolver(match, ids);
    if (href) return { kind: "native", href };
  }

  const path = pathFromLegacyHash(`#${parsed.path}${parsed.query ? `?${parsed.query}` : ""}`, role);
  return path === "/" ? { kind: "none" } : { kind: "website", path };
}
