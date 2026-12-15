const PUBLIC_ROUTE_DEFINITIONS = [
  ["/", "GoWorkora — Hire freelancers with a plan. Pay only for work you approve.", true],
  ["/homepage-preview", "Kinetic Ember Homepage Preview | GoWorkora", false],
  ["/find-talent", "Find Talent | GoWorkora", true],
  ["/find-talent/:profileSlug", "Freelancer Profile | GoWorkora", true],
  ["/find-work", "Find Work | GoWorkora", true],
  ["/jobs/:jobSlug", "Task Details | GoWorkora", true],
  ["/how-it-works", "How GoWorkora Works", true],
  ["/how-it-works/clients", "How It Works for Clients | GoWorkora", false],
  ["/how-it-works/freelancers", "How It Works for Freelancers | GoWorkora", false],
  ["/pricing", "Pricing | GoWorkora", false],
  ["/merchandise", "Merchandise | GoWorkora", true],
  ["/managed-services", "Managed Services | GoWorkora", true],
  ["/categories", "Categories | GoWorkora", true],
  ["/categories/:categorySlug", "Category | GoWorkora", true],
  ["/industries", "Industries | GoWorkora", false],
  ["/industries/:industrySlug", "Industry | GoWorkora", false],
  ["/about", "About GoWorkora", true],
  ["/contact", "Contact GoWorkora", true],
  ["/tell-us-what-you-need", "Tell Us What You Need | GoWorkora", false],
  ["/careers", "Careers | GoWorkora", false],
  ["/blog", "Guides | GoWorkora", true],
  ["/blog/:articleSlug", "Article | GoWorkora", true],
  ["/help", "Help Centre | GoWorkora", true],
  ["/help/:articleSlug", "Help Article | GoWorkora", true],
  ["/trust-and-safety", "Trust and Safety | GoWorkora", true],
  ["/terms", "Terms of Service | GoWorkora", true],
  ["/privacy", "Privacy Policy | GoWorkora", true],
  ["/cookies", "Cookie Policy | GoWorkora", true],
  ["/fees", "Fees and Payment Protection | GoWorkora", true],
  ["/refunds", "Refunds and Disputes | GoWorkora", true],
  ["/acceptable-use", "Acceptable Use Policy | GoWorkora", true],
  ["/accessibility", "Accessibility | GoWorkora", true],
  ["/login", "Log In | GoWorkora", false],
  ["/signup", "Sign Up | GoWorkora", false],
  ["/signup/client", "Client Sign Up | GoWorkora", false],
  ["/signup/freelancer", "Freelancer Sign Up | GoWorkora", false],
  ["/verify-email", "Verify Email | GoWorkora", false],
  ["/forgot-password", "Account Access | GoWorkora", false],
  ["/reset-password", "Reset Password | GoWorkora", false],
  ["/auth/callback", "Authentication Callback | GoWorkora", false],
];

const PROTECTED_ROUTE_DEFINITIONS = [
  ["/app", "Dashboard", ["client", "freelancer", "admin"]],
  ["/app/client", "Client Dashboard", ["client"]],
  ["/app/freelancer", "Freelancer Dashboard", ["freelancer"]],
  ["/app/admin", "Administration", ["admin"]],
  ["/app/admin/overview", "Administrator Overview", ["admin"]],
  ["/app/admin/security", "Administrator Security", ["admin"]],
  ["/app/admin/search", "Administrator Search", ["admin"]],
  ["/app/admin/users", "User Administration", ["admin"]],
  ["/app/admin/users/:userId", "Administrator User Detail", ["admin"]],
  ["/app/admin/clients", "Client Administration", ["admin"]],
  ["/app/admin/freelancers", "Freelancer Administration", ["admin"]],
  ["/app/admin/approvals", "Profile Approvals", ["admin"]],
  ["/app/admin/approvals/:userId", "Profile Approval Review", ["admin"]],
  ["/app/admin/view-as", "View as User", ["admin"]],
  ["/app/admin/companies", "Company Administration", ["admin"]],
  ["/app/admin/account-requests", "Account Requests", ["admin"]],
  ["/app/admin/enquiries", "Enquiries", ["admin"]],
  ["/app/admin/talent-requests", "Talent Requests", ["admin"]],
  ["/app/admin/waitlist", "Waitlist", ["admin"]],
  ["/app/admin/beta-invites", "Beta Invites", ["admin"]],
  ["/app/admin/jobs", "Task Administration", ["admin"]],
  ["/app/admin/proposals", "Proposal Administration", ["admin"]],
  ["/app/admin/invitations", "Invitation Administration", ["admin"]],
  ["/app/admin/contracts", "Contract Administration", ["admin"]],
  ["/app/admin/milestones", "Milestone Administration", ["admin"]],
  ["/app/admin/deliverables", "Deliverable Administration", ["admin"]],
  ["/app/admin/work-diaries", "Timesheet Administration", ["admin"]],
  ["/app/admin/messages", "Message Report Administration", ["admin"]],
  ["/app/admin/financials", "Financials", ["admin"]],
  ["/app/admin/financials/:accountId", "Financial Account Detail", ["admin"]],
  ["/app/admin/payments", "Payment Administration", ["admin"]],
  ["/app/admin/transactions", "Transaction Administration", ["admin"]],
  ["/app/admin/invoices", "Invoice Administration", ["admin"]],
  ["/app/admin/credits", "Credit Administration", ["admin"]],
  ["/app/admin/disputes", "Dispute Administration", ["admin"]],
  ["/app/admin/disputes/:disputeId", "Administrator Dispute Detail", ["admin"]],
  ["/app/admin/reports", "Safety Report Administration", ["admin"]],
  ["/app/admin/support", "Support Administration", ["admin"]],
  ["/app/admin/content", "Content Administration", ["admin"]],
  ["/app/admin/settings", "Platform Administration", ["admin"]],
  ["/app/admin/feature-flags", "Feature Flag Administration", ["admin"]],
  ["/app/admin/audit", "Administrator Audit History", ["admin"]],
  ["/app/admin/system", "System Health", ["admin"]],
  ["/app/admin/ai-assistant", "AI Hiring Assistant", ["admin"]],
  ["/app/admin/ai-plans", "AI Plans and Cost", ["admin"]],
  ["/app/admin/admin-team", "Administrator Team", ["admin"]],
  ["/app/admin/roles", "Roles and Access", ["admin"]],
  ["/app/onboarding", "Account Onboarding", ["client", "freelancer"]],
  ["/app/profile", "Profile", ["client", "freelancer", "admin"]],
  ["/app/profile/edit", "Edit Profile", ["client", "freelancer"]],
  ["/app/company", "Company Profile", ["client"]],
  ["/app/company/members", "Company Members", ["client"]],
  ["/app/settings", "Settings", ["client", "freelancer", "admin"]],
  ["/app/settings/account", "Account Settings", ["client", "freelancer", "admin"]],
  ["/app/settings/security", "Security Settings", ["client", "freelancer", "admin"]],
  ["/app/settings/notifications", "Notification Settings", ["client", "freelancer", "admin"]],
  ["/app/settings/privacy", "Privacy Settings", ["client", "freelancer", "admin"]],
  ["/app/settings/billing", "Billing Settings", ["client", "freelancer", "admin"]],
  ["/app/settings/payouts", "Payout Settings", ["client", "freelancer", "admin"]],
  ["/app/settings/contracts", "Contract Templates", ["client"]],
  ["/app/settings/legal", "Legal Details", ["freelancer"]],
  ["/app/jobs", "Tasks", ["client", "freelancer", "admin"]],
  ["/app/jobs/new", "Post a Task", ["client"]],
  ["/app/assistant", "Hire with AI", ["client"]],
  ["/app/jobs/:jobId", "Task Workspace", ["client", "freelancer", "admin"]],
  ["/app/jobs/:jobId/edit", "Edit Task", ["client"]],
  ["/app/jobs/:jobId/preview", "Preview Task", ["client"]],
  ["/app/jobs/:jobId/proposals", "Task Proposals", ["client"]],
  ["/app/jobs/:jobId/applications", "Task Applications", ["client"]],
  ["/app/proposals", "Proposals", ["client", "freelancer", "admin"]],
  ["/app/proposals/:proposalId", "Proposal Details", ["client", "freelancer", "admin"]],
  ["/app/interviews/:interviewId", "Interview Room", ["client", "freelancer"]],
  ["/app/invitations", "Invitations", ["client", "freelancer", "admin"]],
  ["/app/contracts", "Contracts", ["client", "freelancer", "admin"]],
  ["/app/contracts/:contractId", "Contract Workspace", ["client", "freelancer", "admin"]],
  ["/app/reviews", "Reviews", ["client", "freelancer", "admin"]],
  ["/app/disputes", "Disputes", ["client", "freelancer", "admin"]],
  ["/app/disputes/:disputeId", "Dispute Details", ["client", "freelancer", "admin"]],
  ["/app/messages", "Messages", ["client", "freelancer", "admin"]],
  ["/app/messages/:conversationId", "Conversation", ["client", "freelancer", "admin"]],
  ["/app/notifications", "Notifications", ["client", "freelancer", "admin"]],
  ["/app/saved-jobs", "Saved Tasks", ["freelancer"]],
  ["/app/saved-talent", "Saved Talent", ["client"]],
  ["/app/payments", "Payments", ["client", "admin"]],
  ["/app/earnings", "Earnings", ["freelancer", "admin"]],
  ["/app/sparks", "Sparks", ["freelancer"]],
  ["/app/briefing", "Monday Briefing", ["client"]],
  ["/app/reports", "Reports", ["client", "freelancer"]],
  ["/app/reports/transactions", "Transactions", ["client", "freelancer"]],
  ["/app/reports/invoices", "Receipts and Statements", ["client", "freelancer"]],
  ["/app/timesheet", "Timesheet", ["freelancer"]],
  // Retired addresses kept so they can redirect (see PUBLIC_REDIRECTS).
  ["/app/work-diary", "Timesheet", ["freelancer"]],
  ["/app/gosparks", "Sparks", ["freelancer"]],
  ["/app/support", "Account Support", ["client", "freelancer", "admin"]],
  ["/app/restricted", "Restricted Account", ["client", "freelancer", "admin"]],
  ["/app/access-denied", "Access Denied", ["client", "freelancer", "admin"]],
];

// Retired public URLs that now live on one canonical page. Each entry keeps the
// old address working: the router replaces it with the canonical destination.
const PUBLIC_REDIRECTS = [
  // Pricing is hidden for now; its address opens How it works.
  ["/pricing", () => "/how-it-works"],
  ["/how-it-works/clients", () => "/how-it-works?for=clients"],
  ["/how-it-works/freelancers", () => "/how-it-works?for=freelancers"],
  ["/careers", () => "/about?section=careers"],
  ["/industries", () => "/categories"],
  ["/industries/:industrySlug", () => "/categories"],
  ["/blog/how-milestone-escrow-protects-you", () => "/help/contracts-and-milestones"],
  ["/blog/deliver-remote-work-with-milestones", () => "/blog/review-an-ai-plan"],
  // "Work diary" was renamed Timesheet.
  ["/app/work-diary", (search) => `/app/timesheet${search}`],
  // GoSparks were renamed Sparks.
  ["/app/gosparks", (search) => `/app/sparks${search}`],
  ["/forgot-password", (search) => `/login${search}`],
  ["/reset-password", (search) => `/login${search}`],
];

export const PUBLIC_ROUTES = PUBLIC_ROUTE_DEFINITIONS.map(([path, title, indexable]) => ({
  path,
  title,
  access: "public",
  roles: [],
  indexable,
}));

export const AUTHENTICATED_ROUTES = PROTECTED_ROUTE_DEFINITIONS.map(([path, title, roles]) => ({
  path,
  title: `${title} | GoWorkora`,
  access: "protected",
  roles,
  indexable: false,
}));

export const ROUTES = [...PUBLIC_ROUTES, ...AUTHENTICATED_ROUTES];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function routeRegExp(pattern) {
  const source = pattern
    .split("/")
    .map((part) => (part.startsWith(":") ? "([^/]+)" : escapeRegExp(part)))
    .join("/");
  return new RegExp(`^${source}/?$`);
}

export function normalizePath(value) {
  if (!value) return "/";
  try {
    const url = new URL(value, "https://goworkora.invalid");
    if (url.origin !== "https://goworkora.invalid") return "/";
    const pathname = url.pathname.replace(/\/{2,}/g, "/").replace(/\/$/, "") || "/";
    return `${pathname}${url.search}`;
  } catch {
    return "/";
  }
}

export function safeReturnTo(value, fallback = "/app") {
  if (typeof value !== "string") return fallback;
  try {
    const candidate = new URL(value, "https://goworkora.invalid");
    if (candidate.origin !== "https://goworkora.invalid") return fallback;
  } catch {
    return fallback;
  }
  const normalized = normalizePath(value);
  return matchRoute(normalized) ? normalized : fallback;
}

export function matchRoute(value) {
  const normalized = normalizePath(value);
  const pathname = normalized.split("?")[0];
  for (const route of ROUTES) {
    const match = pathname.match(routeRegExp(route.path));
    if (!match) continue;
    const names = route.path.split("/").filter((part) => part.startsWith(":"));
    return {
      ...route,
      pathname,
      search: normalized.includes("?") ? `?${normalized.split("?").slice(1).join("?")}` : "",
      params: Object.fromEntries(names.map((name, index) => [name.slice(1), decodeURIComponent(match[index + 1] || "")])),
    };
  }
  return null;
}

export function dashboardPath(role) {
  if (role === "admin") return "/app/admin";
  if (role === "freelancer") return "/app/freelancer";
  if (role === "client") return "/app/client";
  return "/app/access-denied";
}

export function postAuthenticationPath(role, onboardingCompleted = false) {
  if (role === "admin") return dashboardPath(role);
  if (role === "client" || role === "freelancer") {
    return onboardingCompleted ? dashboardPath(role) : "/app/onboarding";
  }
  return "/app/access-denied";
}

export function legacyHashFromPath(value, role = "client") {
  const normalized = normalizePath(value);
  const [path, query = ""] = normalized.split("?");
  const suffix = query ? `?${query}` : "";
  let match;
  if (path === "/") return "#top";
  if (path === "/find-talent") return `#talent${suffix}`;
  if ((match = path.match(/^\/find-talent\/([^/]+)$/))) return `#freelancers/${match[1]}`;
  if (path === "/find-work") return `#jobs${suffix}`;
  if ((match = path.match(/^\/jobs\/([^/]+)$/))) return `#jobs/${match[1]}`;
  if (path === "/app") return `#dashboard/${role}`;
  if (path === "/app/client") return "#dashboard/client";
  if (path === "/app/freelancer") return "#dashboard/freelancer";
  if (path === "/app/admin") {
    const section = new URLSearchParams(query).get("section");
    return section ? `#admin/${section}` : "#admin";
  }
  if (path === "/app/admin/security") return `#admin/security${suffix}`;
  if ((match = path.match(/^\/app\/admin\/([a-z-]+)\/([0-9a-f-]{36})$/i))) return `#admin/${match[1]}/${match[2]}${suffix}`;
  if ((match = path.match(/^\/app\/admin\/([a-z-]+)$/))) return `#admin/${match[1]}${suffix}`;
  if (path === "/app/onboarding") return `#onboarding/${role}`;
  if (path === "/app/profile") return "#profile";
  if (path === "/app/profile/edit") return `#onboarding/${role}`;
  if (path === "/app/settings/privacy") return "#settings/privacy";
  // A client's task list keeps its filter (?status=open) both ways.
  if (path === "/app/jobs") return role === "client" ? `#jobs/manage${suffix}` : `#jobs${suffix}`;
  if (path === "/app/jobs/new") return "#jobs/new";
  if ((match = path.match(/^\/app\/jobs\/([^/]+)\/(edit|preview|proposals|applications)$/))) return `#jobs/${match[1]}/${match[2] === "applications" ? "proposals" : match[2]}`;
  if ((match = path.match(/^\/app\/jobs\/([^/]+)$/))) return `#jobs/${match[1]}`;
  if (path === "/app/proposals") return "#proposals";
  if ((match = path.match(/^\/app\/proposals\/([^/]+)$/))) return `#proposals/${match[1]}`;
  if ((match = path.match(/^\/app\/interviews\/([^/]+)$/))) return `#interviews/${match[1]}`;
  if (path === "/app/invitations") {
    return role === "client" ? `#talent/pipeline${suffix}` : `#invitations${suffix}`;
  }
  if (path === "/app/contracts") return "#contracts";
  if ((match = path.match(/^\/app\/contracts\/([^/]+)$/))) return `#contracts/${match[1]}`;
  if (path === "/app/reviews") return `#reviews${suffix}`;
  if (path === "/app/disputes") return `#disputes${suffix}`;
  if ((match = path.match(/^\/app\/disputes\/([^/]+)$/))) return `#disputes/${match[1]}`;
  if (path === "/app/messages") return "#messages";
  if ((match = path.match(/^\/app\/messages\/([^/]+)$/))) return `#messages/${match[1]}`;
  if (path === "/app/notifications") return "#notifications";
  if (path === "/app/saved-jobs") return "#jobs?saved=1";
  if (path === "/app/saved-talent") return "#talent/saved";
  if (path === "/app/payments" || path === "/app/earnings") return "#payments";
  if (path === "/app/sparks") return `#gosparks${suffix}`;
  if (path === "/app/briefing") return `#briefing${suffix}`;
  if (path === "/app/reports") return "#reports";
  if (path === "/app/reports/transactions") return `#reports/transactions${suffix}`;
  if (path === "/app/reports/invoices") return `#reports/invoices${suffix}`;
  if (path === "/app/timesheet") return `#timesheet${suffix}`;
  return "";
}

export function pathFromLegacyHash(value, role = "client") {
  const hash = String(value || "").replace(/^#/, "");
  const [hashPath, query = ""] = hash.split("?");
  const suffix = query ? `?${query}` : "";
  let match;
  if (!hashPath || hashPath === "top") return "/";
  if (hashPath === "account") return "/login";
  if (hashPath === "talent") return `/find-talent${suffix}`;
  if ((match = hashPath.match(/^freelancers\/([^/?#]+)/))) return `/find-talent/${match[1]}`;
  // A client's "jobs" are the ones they manage (e.g. "job hidden" notices); everyone else browses.
  if (hashPath === "jobs") return role === "client" ? "/app/jobs" : `/find-work${suffix}`;
  if (hashPath === "jobs/manage") return `/app/jobs${suffix}`;
  if (hashPath === "jobs/new") return "/app/jobs/new";
  if ((match = hashPath.match(/^jobs\/([^/?#]+)\/(edit|preview|proposals)$/))) return `/app/jobs/${match[1]}/${match[2]}`;
  if ((match = hashPath.match(/^jobs\/([^/?#]+)/))) return `/jobs/${match[1]}`;
  if ((match = hashPath.match(/^proposals\/([^/]+)$/))) return `/app/proposals/${match[1]}${suffix}`;
  if ((match = hashPath.match(/^interviews\/([^/]+)$/))) return `/app/interviews/${match[1]}${suffix}`;
  if (hashPath === "proposals") return `/app/proposals${suffix}`;
  if (hash === "profile") return "/app/profile";
  // Older notifications link to #dashboard, #support and #settings.
  if (hashPath === "dashboard") return dashboardPath(role);
  if (hashPath === "support") return `/app/support${suffix}`;
  if (hashPath === "settings") return `/app/settings${suffix}`;
  if (hash.startsWith("dashboard/")) return dashboardPath(hash.split("/")[1]);
  if (hash.startsWith("onboarding/")) return "/app/onboarding";
  if (hash === "settings/privacy") return "/app/settings/privacy";
  if (hash.startsWith("company/members")) return "/app/company/members";
  if (hash === "company") return "/app/company";
  if (hash.startsWith("invitations")) return `/app/invitations${suffix}`;
  if ((match = hashPath.match(/^contracts\/([^/]+)/))) return `/app/contracts/${match[1]}`;
  if (hash === "contracts") return "/app/contracts";
  if (hashPath === "reviews") return `/app/reviews${suffix}`;
  if ((match = hashPath.match(/^disputes\/([^/]+)/))) return `/app/disputes/${match[1]}`;
  if (hashPath === "disputes") return `/app/disputes${suffix}`;
  if ((match = hashPath.match(/^messages\/([^/]+)/))) return `/app/messages/${match[1]}`;
  if (hash === "messages") return "/app/messages";
  if (hash.startsWith("notifications")) return "/app/notifications";
  if (hash.startsWith("payments")) return role === "freelancer" ? "/app/earnings" : "/app/payments";
  if (hash.startsWith("gosparks") || hash.startsWith("sparks")) return `/app/sparks${suffix}`;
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

/** Canonical destination for a retired public URL, or "" when the URL is canonical. */
export function publicRedirectFor(value) {
  const normalized = normalizePath(value);
  const [pathname] = normalized.split("?");
  const search = normalized.includes("?") ? `?${normalized.split("?").slice(1).join("?")}` : "";
  for (const [pattern, destination] of PUBLIC_REDIRECTS) {
    if (routeRegExp(pattern).test(pathname)) return destination(search);
  }
  return "";
}
