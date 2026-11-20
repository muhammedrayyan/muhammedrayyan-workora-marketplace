// Shared motion helpers for public pages. Everything here is progressive:
// content is fully visible in the markup, and only this script adds the
// pre-reveal state, so nothing stays hidden if JavaScript fails. Reduced-motion
// visitors (and browsers without IntersectionObserver) get no motion at all.

export function prefersReducedMotion() {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

let activeObserver = null;

/** Reveal `.nx-reveal` elements as they scroll into view. Returns a cleanup function. */
export function bindReveals(root) {
  activeObserver?.disconnect();
  activeObserver = null;
  const items = [...root.querySelectorAll(".nx-reveal")];
  if (!items.length || prefersReducedMotion() || !("IntersectionObserver" in window)) return () => {};
  // Siblings inside a stagger group cascade in.
  root.querySelectorAll("[data-nx-stagger]").forEach((group) => {
    [...group.children].forEach((child, index) => child.style.setProperty("--nx-i", String(Math.min(index, 8))));
  });
  const viewport = window.innerHeight || document.documentElement.clientHeight;
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      // Reveal when visible, and also when the visitor has already scrolled past
      // (fast scrolling, anchor jumps or End key must never leave gaps).
      if (entry.isIntersecting || entry.boundingClientRect.bottom < 0) {
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      }
    }
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.12 });
  for (const item of items) {
    // Content already on screen stays put; only below-the-fold content animates.
    if (item.getBoundingClientRect().top < viewport * 0.92) continue;
    item.classList.add("nx-reveal--armed");
    observer.observe(item);
  }
  activeObserver = observer;
  return () => observer.disconnect();
}

/** Re-run the page-entry animation on a freshly rendered public page. */
export function playPageEnter(root) {
  if (prefersReducedMotion()) return;
  root.classList.remove("nx-page-enter");
  // Force a reflow so the animation restarts on every navigation.
  void root.offsetWidth;
  root.classList.add("nx-page-enter");
}

/** Smoothly tween the number shown in `element` to `value`, formatted by `format`. */
export function tweenNumber(element, value, format, duration = 420) {
  const from = Number(element.dataset.nxValue ?? value);
  element.dataset.nxValue = String(value);
  if (prefersReducedMotion() || from === value) {
    element.textContent = format(value);
    return;
  }
  cancelAnimationFrame(Number(element.dataset.nxFrame || 0));
  const start = performance.now();
  const step = (now) => {
    const progress = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - progress) ** 3;
    element.textContent = format(from + (value - from) * eased);
    if (progress < 1) element.dataset.nxFrame = String(requestAnimationFrame(step));
  };
  element.dataset.nxFrame = String(requestAnimationFrame(step));
}
