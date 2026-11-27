import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("signed-out visitors can switch between light and dark", () => {
  const home = read("../public/goworkora/pages/homepage-preview.js");
  const main = read("../public/goworkora/main.js");
  const index = read("../public/goworkora/index.html");
  const switchModule = read("../public/goworkora/shared/theme-switch.js");
  assert.match(home, /themeSwitchMarkup\(\{ compact: true, className: "ke-theme-switch" \}\)/, "homepage header");
  assert.match(home, /themeSwitchMarkup\(\{ className: "ke-menu-theme" \}\)/, "homepage phone menu");
  assert.match(index, /class="nx-theme-toggle is-compact header-theme-switch" data-nx-theme-toggle data-nx-theme-switch/, "public page header");
  assert.match(main, /themeSwitchMarkup\(\{className:'mobile-theme-switch'\}\)/, "public page phone menu");
  assert.match(switchModule, /data-nx-theme-switch/);
  assert.match(switchModule, /setTheme\(currentTheme\(\) === "dark" \? "light" : "dark"\)/);
});
