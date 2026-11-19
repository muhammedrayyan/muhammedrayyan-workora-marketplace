// Dark/light theme preference. Dark is the default; the choice is a per-browser
// convenience, so storage failures (private windows, blocked storage) are ignored.

const STORAGE_KEY = "goworkora.theme";
const THEMES = new Set(["dark", "light"]);

export function currentTheme() {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

export function setTheme(theme) {
  const next = THEMES.has(theme) ? theme : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Storage unavailable: the theme still applies for this page view.
  }
  document.querySelectorAll("[data-nx-theme-toggle]").forEach(syncToggle);
  return next;
}

function syncToggle(button) {
  const theme = currentTheme();
  const label = theme === "dark" ? "Light mode" : "Dark mode";
  button.setAttribute("aria-label", `Switch to ${label.toLowerCase()}`);
  button.setAttribute("aria-pressed", String(theme === "light"));
  const text = button.querySelector("[data-nx-theme-label]");
  if (text) text.textContent = label;
}

/** Creates a toggle button; place it anywhere and it stays in sync. */
export function createThemeToggle({ compact = false } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "nx-theme-toggle";
  button.dataset.nxThemeToggle = "";
  const dot = document.createElement("span");
  dot.className = "nx-theme-toggle__dot";
  dot.setAttribute("aria-hidden", "true");
  button.append(dot);
  if (!compact) {
    const text = document.createElement("span");
    text.dataset.nxThemeLabel = "";
    button.append(text);
  }
  button.addEventListener("click", () => setTheme(currentTheme() === "dark" ? "light" : "dark"));
  syncToggle(button);
  return button;
}
