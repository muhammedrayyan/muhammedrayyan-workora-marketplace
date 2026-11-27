// Light/dark switches for the public site, written as HTML strings so they
// survive headers and menus that are re-rendered. One click handler serves
// them all; shared/theme.js stores the choice and keeps every switch's label
// in sync.

import { currentTheme, setTheme } from "./theme.js";

if (typeof document !== "undefined" && !globalThis.__gwThemeSwitch) {
  globalThis.__gwThemeSwitch = true;
  document.addEventListener("click", (event) => {
    if (!event.target.closest?.("[data-nx-theme-switch]")) return;
    setTheme(currentTheme() === "dark" ? "light" : "dark");
  });
}

/** A theme switch as HTML. Compact shows only the icon. */
export function themeSwitchMarkup({ compact = false, className = "" } = {}) {
  const label = currentTheme() === "dark" ? "Light mode" : "Dark mode";
  const action = `Switch to ${label.toLowerCase()}`;
  return `<button type="button" class="nx-theme-toggle${compact ? " is-compact" : ""}${className ? ` ${className}` : ""}" data-nx-theme-toggle data-nx-theme-switch aria-label="${action}" title="${action}" aria-pressed="${currentTheme() === "light"}"><span class="nx-theme-toggle__dot" aria-hidden="true"></span>${compact ? "" : `<span data-nx-theme-label>${label}</span>`}</button>`;
}
