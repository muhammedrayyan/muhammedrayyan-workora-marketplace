// Weather on/off for the signed-in sky (features/ambient/ambient.js). On by
// default and saved per account on this browser, so a client who turns it off
// doesn't turn it off for a freelancer signing in on the same computer.
// Storage failures (private windows, blocked storage) are ignored. Off hides
// the weather card and the clouds, rain and snow, and stops asking for
// weather; the greeting and the time-of-day sky stay.

export const WEATHER_EVENT = "goworkora:weather";
let owner = "";
const storageKey = () => `goworkora.weather.${owner || "signed-out"}`;

/** Whose choice the switches read and write (ambient.js sets it on sign-in). */
export function setWeatherOwner(userId) {
  owner = String(userId || "");
  document.querySelectorAll("[data-nx-weather-toggle]").forEach(syncToggle);
}

export function weatherEnabled() {
  try {
    return localStorage.getItem(storageKey()) !== "off";
  } catch {
    return true;
  }
}

export function setWeatherEnabled(on) {
  try {
    localStorage.setItem(storageKey(), on ? "on" : "off");
  } catch {
    // Storage unavailable: the choice still applies for this page view.
  }
  document.querySelectorAll("[data-nx-weather-toggle]").forEach(syncToggle);
  globalThis.dispatchEvent(new CustomEvent(WEATHER_EVENT, { detail: { on: Boolean(on) } }));
  return Boolean(on);
}

function syncToggle(button) {
  const on = weatherEnabled();
  button.setAttribute("aria-pressed", String(on));
  button.setAttribute("aria-label", on ? "Weather is on. Turn it off" : "Weather is off. Turn it on");
  const text = button.querySelector("[data-nx-weather-label]");
  if (text) text.textContent = on ? "Weather on" : "Weather off";
}

/** Creates an on/off switch styled like the theme toggle; every copy stays in sync. */
export function createWeatherToggle() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "nx-theme-toggle nx-weather-toggle";
  button.dataset.nxWeatherToggle = "";
  const dot = document.createElement("span");
  dot.className = "nx-weather-toggle__dot";
  dot.setAttribute("aria-hidden", "true");
  const text = document.createElement("span");
  text.dataset.nxWeatherLabel = "";
  button.append(dot, text);
  button.addEventListener("click", () => setWeatherEnabled(!weatherEnabled()));
  syncToggle(button);
  return button;
}
