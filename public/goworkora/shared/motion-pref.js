// Background animation on/off for the signed-in workspace
// (features/ambient/ambient.js). On by default and saved per account on this
// browser, like the weather switch, so every account (client, team member,
// freelancer or admin) makes its own choice. Off shows the plain theme
// background on inner pages and a still sky on the home page. Storage failures
// (private windows, blocked storage) are ignored.

export const MOTION_EVENT = "goworkora:motion";
let owner = "";
const storageKey = () => `goworkora.motion.${owner || "signed-out"}`;

/** Whose choice the switches read and write (ambient.js sets it on sign-in). */
export function setMotionOwner(userId) {
  owner = String(userId || "");
  document.querySelectorAll("[data-nx-motion-toggle]").forEach(syncToggle);
}

export function motionEnabled() {
  try {
    return localStorage.getItem(storageKey()) !== "off";
  } catch {
    return true;
  }
}

export function setMotionEnabled(on) {
  try {
    localStorage.setItem(storageKey(), on ? "on" : "off");
  } catch {
    // Storage unavailable: the choice still applies for this page view.
  }
  document.querySelectorAll("[data-nx-motion-toggle]").forEach(syncToggle);
  globalThis.dispatchEvent(new CustomEvent(MOTION_EVENT, { detail: { on: Boolean(on) } }));
  return Boolean(on);
}

function syncToggle(button) {
  const on = motionEnabled();
  button.setAttribute("aria-pressed", String(on));
  button.setAttribute("aria-label", on ? "Background animation is on. Turn it off" : "Background animation is off. Turn it on");
  const text = button.querySelector("[data-nx-motion-label]");
  if (text) text.textContent = on ? "Animation on" : "Animation off";
}

/** Creates an on/off switch styled like the weather switch; every copy stays in sync. */
export function createMotionToggle() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "nx-theme-toggle nx-weather-toggle nx-motion-toggle";
  button.dataset.nxMotionToggle = "";
  const dot = document.createElement("span");
  dot.className = "nx-weather-toggle__dot";
  dot.setAttribute("aria-hidden", "true");
  const text = document.createElement("span");
  text.dataset.nxMotionLabel = "";
  button.append(dot, text);
  button.addEventListener("click", () => setMotionEnabled(!motionEnabled()));
  syncToggle(button);
  return button;
}
