// Signed-in workspace environment for clients and freelancers.
//
// Logged-out visitors get the marketing site (shared/site-chrome.js). Once a
// client or freelancer has finished onboarding, every page they open renders
// inside this workspace instead: the role sidebar, the compact top bar below,
// and a small help/legal footer. The marketing header, menu and footer are
// never shown to them.

const WORKSPACE_MARK_URL = new URL(
  "../assets/brand/goworkora-mark-transparent.png",
  import.meta.url,
).href;

// Pages that keep their own focused layout even for signed-in members.
const NON_WORKSPACE_PATHS = new Set([
  "/app/onboarding",
  "/app/restricted",
  "/app/access-denied",
  "/login",
  "/signup",
  "/signup/client",
  "/signup/freelancer",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  "/auth/callback",
]);

const SEARCH_TARGETS = Object.freeze({
  client: Object.freeze({ path: "/find-talent", label: "Search freelancers", placeholder: "Search freelancers by skill or name" }),
  freelancer: Object.freeze({ path: "/find-work", label: "Search tasks", placeholder: "Search tasks by title or skill" }),
});

export const WORKSPACE_APP_FOOTER_LINKS = Object.freeze([
  Object.freeze(["Help", "/help"]),
  Object.freeze(["Guides", "/blog"]),
  Object.freeze(["Terms", "/terms"]),
  Object.freeze(["Privacy", "/privacy"]),
]);

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function normalizedPathname(value) {
  const pathname = String(value || "/").split("?")[0].replace(/\/+$/, "");
  return pathname || "/";
}

export function workspaceInitials(fullName, fallback = "GW") {
  return String(fullName || "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || fallback;
}

/** True for every page a signed-in client or freelancer sees inside the workspace. */
export function isWorkspaceShellRoute(pathname) {
  const normalized = normalizedPathname(pathname);
  if (NON_WORKSPACE_PATHS.has(normalized)) return false;
  if (normalized === "/app/admin" || normalized.startsWith("/app/admin/")) return false;
  return true;
}

/**
 * Where a signed-in, onboarded client or freelancer goes instead of a
 * marketing-only page. Returns "" when the page renders as requested.
 * (Freelancers are also kept away from client-only pages by
 * isFreelancerHiddenPublicDestination in shared/site-chrome.js.)
 */
export function workspaceRedirectFor(value, role) {
  const raw = String(value || "/");
  const pathname = normalizedPathname(raw);
  if (role !== "client" && role !== "freelancer") return "";
  if (pathname === "/" || pathname === "/homepage-preview") return role === "client" ? "/app/client" : "/app/freelancer";
  // Old #payments links do not say whose page they mean.
  if (role === "freelancer" && pathname === "/app/payments") return "/app/earnings";
  if (role === "client" && pathname === "/app/earnings") return "/app/payments";
  // Clients search for people, not jobs; keep any search words they typed.
  if (role === "client" && pathname === "/find-work") {
    const query = new URLSearchParams(raw.includes("?") ? raw.slice(raw.indexOf("?")) : "").get("q");
    return workspaceSearchDestination("client", query);
  }
  return "";
}

/** Destination for the top-bar search form, or "" when the role has none. */
export function workspaceSearchDestination(role, query) {
  const target = SEARCH_TARGETS[role];
  if (!target) return "";
  const value = String(query || "").trim();
  return value ? `${target.path}?q=${encodeURIComponent(value)}` : target.path;
}

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  notifications: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
  messages: '<path d="M21 15a3 3 0 0 1-3 3H8l-5 3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9Z"/><path d="M8 8h8M8 12h5"/>',
  gosparks: '<path d="m12 2 1.7 5.2L19 9l-5.3 1.8L12 16l-1.7-5.2L5 9l5.3-1.8L12 2Z"/><path d="m18.5 15 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
};

function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
}

function isActive(pathname, destination) {
  const current = normalizedPathname(pathname);
  return current === destination || current.startsWith(`${destination}/`);
}

/**
 * Compact top bar: search (where the role has one), approval badge slot,
 * Sparks balance for freelancers, notifications, messages and the account
 * menu (profile, settings, help, theme, sign out).
 * @param {{ role: "client" | "freelancer", pathname: string, fullName: string,
 *   headline: string, email?: string }} options
 */
export function workspaceTopBar({ role, pathname, fullName, headline, email = "" }) {
  const isClient = role === "client";
  const dashboard = isClient ? "/app/client" : "/app/freelancer";
  const profileHref = isClient ? "/app/company" : "/app/profile";
  const profileLabel = isClient ? "Company profile" : "View profile";
  const search = SEARCH_TARGETS[role];
  const menuId = "workspace-account-menu";
  const iconLink = (destination, label, iconName, extraClass = "") =>
    `<a class="workspace-icon-link${extraClass}" href="${destination}" data-route="${destination}" aria-label="${label}" title="${label}"${isActive(pathname, destination) ? ' aria-current="page"' : ""}>${icon(iconName)}</a>`;

  return `
    <div class="workspace-topbar-inner">
      <a class="workspace-topbar-brand" href="${dashboard}" data-route="${dashboard}" aria-label="GoWorkora dashboard">
        <img src="${escapeHtml(WORKSPACE_MARK_URL)}" width="1254" height="1254" alt="" decoding="async">
      </a>
      ${search ? `<form class="workspace-search" role="search" data-workspace-search="${role}" action="${search.path}">
        <label class="workspace-visually-hidden" for="workspace-search-input">${search.label}</label>
        ${icon("search")}
        <input id="workspace-search-input" name="q" type="search" placeholder="${search.placeholder}" autocomplete="off" enterkeyhint="search">
      </form>` : ""}
      <div class="workspace-topbar-actions">
        <span class="workspace-topbar-review" data-workspace-review-slot></span>
        ${isClient ? "" : `<a class="workspace-sparks" href="/app/sparks" data-route="/app/sparks" title="Sparks balance"${isActive(pathname, "/app/sparks") ? ' aria-current="page"' : ""}>${icon("gosparks")}<strong data-gosparks-balance aria-live="polite">—</strong><span class="workspace-sparks-label">Sparks</span></a>`}
        ${iconLink("/app/notifications", "Notifications", "notifications")}
        ${iconLink("/app/messages", "Messages", "messages", " workspace-icon-link-messages")}
        <details class="workspace-account" data-workspace-account>
          <summary class="workspace-account-trigger" aria-controls="${menuId}" title="Account menu">
            <span class="workspace-avatar" aria-hidden="true">${escapeHtml(workspaceInitials(fullName, isClient ? "CL" : "FL"))}</span>
            <span class="workspace-account-chevron">${icon("chevron")}</span>
            <span class="workspace-visually-hidden">Account menu</span>
          </summary>
          <div class="workspace-account-menu" id="${menuId}">
            <div class="workspace-account-head">
              <strong data-workspace-account-name>${escapeHtml(fullName)}</strong>
              <small>${escapeHtml(headline || email)}</small>
            </div>
            <a href="${profileHref}" data-route="${profileHref}" data-workspace-profile-link>${profileLabel}</a>
            <a href="/app/settings" data-route="/app/settings">Settings</a>
            <a href="/app/support" data-route="/app/support">Help &amp; support</a>
            <div class="workspace-theme-row">
              <span class="workspace-footer-label">Theme</span>
              <span class="workspace-theme-slot" data-workspace-theme-slot></span>
            </div>
            <div class="workspace-theme-row">
              <span class="workspace-footer-label">Weather</span>
              <span class="workspace-theme-slot" data-workspace-weather-slot></span>
            </div>
            <div class="workspace-theme-row">
              <span class="workspace-footer-label">Animation</span>
              <span class="workspace-theme-slot" data-workspace-motion-slot></span>
            </div>
            <button class="workspace-signout" type="button" data-workspace-signout>Sign out</button>
          </div>
        </details>
      </div>
    </div>`;
}

/** Small help and legal links at the foot of the workspace sidebar. */
export function workspaceAppFooter() {
  return `<nav class="workspace-app-footer" aria-label="Help and legal">${WORKSPACE_APP_FOOTER_LINKS.map(([label, destination]) =>
    `<a href="${destination}" data-route="${destination}">${label}</a>`).join("")}</nav>`;
}
