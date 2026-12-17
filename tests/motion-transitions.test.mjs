import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../public/goworkora/", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("index.html loads the motion stylesheet and a main.js version that carries the motion modules", () => {
  const html = read("index.html");
  assert.match(html, /styles\/motion-transitions\.css\?v=motion-/);
  assert.match(html, /main\.js\?v=motion-/);
  const main = read("main.js");
  assert.match(main, /shared\/theme-reveal\.js\?v=motion-/);
  assert.match(main, /shared\/page-motion\.js\?v=motion-/);
});

test("the theme reveal only takes over the click when view transitions are available and motion is allowed", () => {
  const source = read("shared/theme-reveal.js");
  assert.match(source, /typeof document\.startViewTransition === "function"/);
  assert.match(source, /prefers-reduced-motion: reduce/);
  // The plain handlers in theme.js / theme-switch.js stay the fallback, so they must not be edited to depend on it.
  assert.doesNotMatch(read("shared/theme.js"), /startViewTransition/);
});

test("page motion runs for a new page only, never for redirects or same-page redraws", () => {
  const main = read("main.js");
  assert.match(main, /if\(!replace&&!samePage\)\{void pageLeave\(\)/);
  const motion = read("shared/page-motion.js");
  assert.match(motion, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(read("shared/view-swap.js"), /page-motion/);
});

test("motion styles are switched off for reduced motion and leave public-page entrances alone", () => {
  const css = read("styles/motion-transitions.css");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /\.gw-entering:not\(\.nx-page-enter\) > \*/);
});
