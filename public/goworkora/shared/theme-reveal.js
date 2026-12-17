// Light/dark switch as a circular reveal: the new theme grows out of the toggle
// that was clicked and sweeps across the whole screen, using the browser's View
// Transitions API. Browsers without it, and visitors who ask for reduced motion,
// keep the instant switch from shared/theme.js (this file then does nothing).
//
// shared/theme.js and shared/theme-switch.js are left as they are; this runs
// first (capture phase), takes over the click, and calls setTheme() itself
// inside the transition.

import { currentTheme, setTheme } from "./theme.js";

const TOGGLE = "[data-nx-theme-toggle], [data-nx-theme-switch]";
const DURATION_MS = 700;
const EASING = "cubic-bezier(0.7, 0, 0.2, 1)";

function canAnimate() {
  return (
    typeof document !== "undefined" &&
    typeof document.startViewTransition === "function" &&
    !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

/** Radius that reaches the farthest corner from the click, so the circle covers the screen. */
function coverRadius(x, y) {
  const w = globalThis.innerWidth;
  const h = globalThis.innerHeight;
  return Math.hypot(Math.max(x, w - x), Math.max(y, h - y));
}

let running = false;

function reveal(button) {
  const box = button.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const next = currentTheme() === "dark" ? "light" : "dark";
  running = true;
  const transition = document.startViewTransition(() => {
    setTheme(next);
  });
  transition.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${coverRadius(x, y)}px at ${x}px ${y}px)`] },
        { duration: DURATION_MS, easing: EASING, pseudoElement: "::view-transition-new(root)" },
      );
    })
    .catch(() => {});
  transition.finished.finally(() => {
    running = false;
  });
}

if (typeof document !== "undefined" && !globalThis.__gwThemeReveal) {
  globalThis.__gwThemeReveal = true;
  document.addEventListener(
    "click",
    (event) => {
      const button = event.target.closest?.(TOGGLE);
      if (!button || !canAnimate()) return;
      // Take the click over so the plain handlers do not flip the theme a second time.
      event.stopImmediatePropagation();
      event.preventDefault();
      if (!running) reveal(button);
    },
    true,
  );
}
