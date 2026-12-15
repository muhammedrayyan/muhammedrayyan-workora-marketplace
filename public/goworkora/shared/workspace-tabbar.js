// Mobile workspace navigation: a five-item bottom tab bar plus a "More"
// sheet that reuses the full workspace sidebar. Desktop keeps the sidebar.
// Also owns the delegated handlers for the top-bar account menu and fills
// its theme switch (see shared/workspace-shell.js).

import { createThemeToggle } from "./theme.js";
import { createWeatherToggle } from "./weather-pref.js?v=sky-20261208b";
import { createMotionToggle } from "./motion-pref.js?v=motion-20261209";

const MORE_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg>';

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function mountThemeToggles(root) {
  root?.querySelectorAll?.("[data-workspace-theme-slot]:empty").forEach((slot) => {
    slot.append(createThemeToggle());
  });
  root?.querySelectorAll?.("[data-workspace-weather-slot]:empty").forEach((slot) => {
    slot.append(createWeatherToggle());
  });
  root?.querySelectorAll?.("[data-workspace-motion-slot]:empty").forEach((slot) => {
    slot.append(createMotionToggle());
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
  // The top bar is re-rendered with innerHTML, so fill its theme slot whenever it changes.
  const hosts = [...doc.querySelectorAll(".workspace-topbar")];
  hosts.forEach(mountThemeToggles);
  if (typeof MutationObserver === "function") {
    const observer = new MutationObserver((records) => {
      records.forEach((record) => mountThemeToggles(record.target));
    });
    hosts.forEach((host) => observer.observe(host, { childList: true }));
  }
  const closeAccountMenus = (except) => {
    doc.querySelectorAll("details[data-workspace-account][open]").forEach((menu) => {
      if (menu !== except) menu.open = false;
    });
  };
  doc.addEventListener("click", (event) => {
    const account = event.target.closest?.("details[data-workspace-account]");
    closeAccountMenus(account);
    if (account && event.target.closest("a,button") && !event.target.closest("[data-nx-theme-toggle]")) account.open = false;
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
    else if (openSheet.contains(event.target) && event.target.closest("a")) close(false);
  });
  doc.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && openSheet) close();
  });
  // Leaving the mobile layout (rotation, resize) must not strand an open sheet.
  globalThis.matchMedia?.("(min-width: 901px)").addEventListener?.("change", (query) => {
    if (query.matches) close(false);
  });
}
