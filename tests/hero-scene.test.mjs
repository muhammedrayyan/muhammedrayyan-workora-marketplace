import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const page = readFileSync(new URL("../public/goworkora/pages/homepage-preview.js", import.meta.url), "utf8");
const scene = readFileSync(new URL("../public/goworkora/pages/hero-scene.js", import.meta.url), "utf8");

test("the homepage hero has its moving network, bound and cleaned up with the page", () => {
  assert.match(page, /<canvas class="ke-hero-scene" data-ke-hero-scene aria-hidden="true"><\/canvas>/);
  assert.match(page, /const cleanupHeroScene = bindHeroScene\(root\);/);
  assert.match(page, /cleanupHeroScene\(\);/);
});

test("the hero animation respects reduced motion and pauses off screen", () => {
  assert.match(scene, /prefers-reduced-motion: reduce/);
  assert.match(scene, /IntersectionObserver/);
  assert.match(scene, /visibilitychange/);
  assert.match(scene, /MAX_PIXEL_RATIO = 2/);
});
