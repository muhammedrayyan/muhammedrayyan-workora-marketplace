// Mobile workspace navigation: a five-item bottom tab bar plus a "More"
// sheet that reuses the full workspace sidebar. Desktop keeps the sidebar.
// Also renders the shared sidebar footer: theme switch and account menu.

import { createThemeToggle } from "./theme.js";

const MORE_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg>';

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

const CHEVRON_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>';

/**
 * Sidebar footer shared by the client and freelancer workspaces: a theme
 * switch (filled in by bindWorkspaceTabBars with createThemeToggle()) and an
 * account menu that holds the profile shortcut, settings, help and sign out.
 * @param {{ role: "client" | "freelancer", initials: string, fullName: string,
 *   headline: string, profileHref: string, profileLabel: string,
 *   profileAttributes?: string, initialsAttributes?: string, nameAttributes?: string,
 *   headlineAttributes?: string, signoutAttribute: string }} options
 */
export function workspaceAccountFooter({
  role,
  initials,
  fullName,
  headline,
  profileHref,
  profileLabel,
  profileAttributes = "",
  initialsAttributes = "",
  nameAttributes = "",
  headlineAttributes = "",
  signoutAttribute,
}) {
  const menuId = `${role}-workspace-account-menu`;
  return `
    <div class="workspace-footer">
      <div class="workspace-theme-row">
        <span class="workspace-footer-label">Theme</span>
        <span class="workspace-theme-slot" data-workspace-theme-slot></span>
      </div>
      <details class="workspace-account" data-workspace-account>
        <summary class="workspace-account-trigger" aria-controls="${menuId}" title="Account menu">
          <span class="workspace-avatar" ${initialsAttributes} aria-hidden="true">${escapeHtml(initials)}</span>
          <span class="workspace-account-text"><strong ${nameAttributes}>${escapeHtml(fullName)}</strong><small ${headlineAttributes}>${escapeHtml(headline)}</small></span>
          <span class="workspace-account-chevron">${CHEVRON_ICON}</span>
          <span class="workspace-visually-hidden">Account menu</span>
        </summary>
        <div class="workspace-account-menu" id="${menuId}">
          <a href="${escapeHtml(profileHref)}" data-route="${escapeHtml(profileHref)}" ${profileAttributes}>${escapeHtml(profileLabel)}</a>
          <a href="/app/settings" data-route="/app/settings">Settings</a>
          <a href="/app/support" data-route="/app/support">Help &amp; support</a>
          <button class="${role}-workspace-signout workspace-signout" type="button" ${signoutAttribute} aria-label="Sign out" title="Sign out">
            <span class="${role}-workspace-signout-icon" aria-hidden="true">↪</span>
            <span class="${role}-workspace-signout-label">Sign out</span>
          </button>
        </div>
      </details>
    </div>`;
}

function mountThemeToggles(root) {
  root?.querySelectorAll?.("[data-workspace-theme-slot]:empty").forEach((slot) => {
    slot.append(createThemeToggle());
  });
}

/**
 * @param {{ items: Array<[string, string, string]>, pathname: string,
 *   isActive: (pathname: string, destination: string) => boolean,
 *   iconFor: (name: string) => string, sheetId: string, label: string }} options
 */
export function workspaceTabBar({ items, pathname, isActive, iconFor, sheetId, label }) {
  const anyActive = items.some(([, destination]) => isActive(pathname, destination));
  const links = items.map(([text, destination, iconName]) => {
    const active = isActive(pathname, destination);
    return `<a class="workspace-tabbar-item" href="${escapeHtml(destination)}" data-route="${escapeHtml(destination)}"${active ? ' aria-current="page"' : ""}>${iconFor(iconName)}<span>${escapeHtml(text)}</span></a>`;
  }).join("");
  return `<nav class="workspace-tabbar" aria-label="${escapeHtml(label)}">${links}<button class="workspace-tabbar-item" type="button" data-workspace-more aria-controls="${escapeHtml(sheetId)}" aria-expanded="false"${anyActive ? "" : ' data-more-active="true"'}>${MORE_ICON}<span>More</span></button></nav>`;
}

/** Keeps tab-bar highlighting in sync when a chrome updates in place. */
export function updateWorkspaceTabBar(root, pathname, isActive) {
  const tabs = [...(root?.querySelectorAll(".workspace-tabbar a[data-route]") || [])];
  let anyActive = false;
  for (const tab of tabs) {
    const active = isActive(pathname, tab.dataset.route);
    anyActive ||= active;
    if (active) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  const more = root?.querySelector("[data-workspace-more]");
  if (more) {
    if (anyActive) more.removeAttribute("data-more-active");
    else more.setAttribute("data-more-active", "true");
  }
}

let bound = false;

/** Installs one delegated handler set for every workspace sidebar. */
export function bindWorkspaceTabBars(doc = document) {
  if (bound) return;
  bound = true;
  let openSheet = null;
  let opener = null;
  const close = (restoreFocus = true) => {
    if (!openSheet) return;
    openSheet.classList.remove("is-sheet-open");
    openSheet.querySelector("[data-workspace-more]")?.setAttribute("aria-expanded", "false");
    doc.body.classList.remove("workspace-sheet-open");
    const target = opener;
    openSheet = null;
    opener = null;
    if (restoreFocus) target?.focus?.();
  };
  // Sidebars are re-rendered with innerHTML, so fill theme slots whenever they change.
  const sidebars = [...doc.querySelectorAll(".client-workspace-sidebar, .freelancer-workspace-sidebar")];
  sidebars.forEach(mountThemeToggles);
  if (typeof MutationObserver === "function") {
    const observer = new MutationObserver((records) => {
      records.forEach((record) => mountThemeToggles(record.target));
    });
    sidebars.forEach((sidebar) => observer.observe(sidebar, { childList: true }));
  }
  const closeAccountMenus = (except) => {
    doc.querySelectorAll("details[data-workspace-account][open]").forEach((menu) => {
      if (menu !== except) menu.open = false;
    });
  };
  doc.addEventListener("click", (event) => {
    const account = event.target.closest?.("details[data-workspace-account]");
    closeAccountMenus(account);
    if (account && event.target.closest("a,button")) account.open = false;
  });
  doc.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const open = doc.querySelector("details[data-workspace-account][open]");
    if (!open) return;
    open.open = false;
    open.querySelector("summary")?.focus();
  });
  doc.addEventListener("click", (event) => {
    const trigger = event.target.closest?.("[data-workspace-more]");
    if (trigger) {
      const sheet = trigger.closest("aside");
      if (openSheet === sheet) {
        close();
        return;
      }
      close(false);
      openSheet = sheet;
      opener = trigger;
      sheet.classList.add("is-sheet-open");
      trigger.setAttribute("aria-expanded", "true");
      doc.body.classList.add("workspace-sheet-open");
      sheet.querySelector("nav:not(.workspace-tabbar) a")?.focus({ preventScroll: true });
      return;
    }
    if (!openSheet) return;
    if (event.target === doc.body || event.target === doc.documentElement) close();
    else if (openSheet.contains(event.target) && event.target.closest("a,[data-client-signout],[data-freelancer-signout]")) close(false);
  });
  doc.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && openSheet) close();
  });
  // Leaving the mobile layout (rotation, resize) must not strand an open sheet.
  globalThis.matchMedia?.("(min-width: 901px)").addEventListener?.("change", (query) => {
    if (query.matches) close(false);
  });
}
