// Page-to-page motion. Going to a different page lets the old content blur and
// fade out for a moment, then the new content settles in. The sidebar, header
// and sky stay where they are; only the page itself moves.
//
// This is for moving to another page only. A page that redraws itself (save,
// filter, approve) never calls it, so shared/view-swap.js keeps those redraws
// calm. Visitors who ask for reduced motion get the plain, instant change.

// Every page container on screen: the three route containers and the <main> that feature pages (jobs, contracts, workspaces...) draw for themselves.
const ROUTES = "main";
const LEAVE_MS = 130;
const ENTER_MS = 420;
// Feature pages draw their own <main> a moment after the route starts (they fetch first), so keep watching briefly.
const WATCH_MS = 2500;

let stopWatching = null;

function canAnimate() {
  return typeof document !== "undefined" && !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function visibleRoutes() {
  return [...document.querySelectorAll(ROUTES)].filter((el) => !el.hidden && el.getAttribute("aria-hidden") !== "true");
}

function bringIn(el) {
  el.classList.remove("gw-leaving", "gw-entering");
  void el.offsetWidth; // restart the animation if the same container is reused
  el.classList.add("gw-entering");
  setTimeout(() => el.classList.remove("gw-entering"), ENTER_MS);
}

/** Fades the page that is showing. Resolves when it is time to draw the next page. */
export function pageLeave() {
  if (!canAnimate()) return Promise.resolve();
  visibleRoutes().forEach((el) => el.classList.add("gw-leaving"));
  return new Promise((resolve) => setTimeout(resolve, LEAVE_MS));
}

/** Brings the newly drawn page in. Call right after the next page has started drawing. */
export function pageEnter() {
  stopWatching?.();
  stopWatching = null;
  document.querySelectorAll(ROUTES).forEach((el) => el.classList.remove("gw-leaving", "gw-entering"));
  if (!canAnimate()) return;

  const seen = new WeakSet();
  const bringInNew = () => {
    for (const el of visibleRoutes()) {
      if (seen.has(el)) continue;
      seen.add(el);
      bringIn(el);
    }
  };
  bringInNew();

  // A page container that appears (or is un-hidden) shortly afterwards gets the same entrance.
  const observer = new MutationObserver(bringInNew);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "aria-hidden"] });
  const timer = setTimeout(() => stopWatching?.(), WATCH_MS);
  stopWatching = () => {
    observer.disconnect();
    clearTimeout(timer);
    stopWatching = null;
  };
}
