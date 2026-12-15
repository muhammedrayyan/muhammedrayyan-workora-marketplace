import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  PROCESS_STEPS,
  PROCESS_STEP_MS,
  formatReelTime,
  processDialogMarkup,
  processStripMarkup,
  stepTag,
} from "../public/goworkora/pages/process-reel.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("the reel walks the whole GoWorkora process in nine steps, including the AI plan and live tracking", () => {
  assert.deepEqual(PROCESS_STEPS.map((step) => step.key), ["post", "proposals", "interview", "contract", "plan", "escrow", "track", "approve", "paid"]);
  assert.equal(stepTag(0), "01 · POST A TASK");
  assert.equal(stepTag(8), "09 · PAID & REVIEWED");
  assert.equal(stepTag(6), "07 · LIVE TRACKING");
  assert.equal(formatReelTime(PROCESS_STEP_MS * PROCESS_STEPS.length), "00:54");
  assert.equal(formatReelTime(12_400), "00:12");
});

test("the hero strip is a button that opens the dialog", () => {
  const strip = processStripMarkup();
  assert.match(strip, /<button class="ke-hero-strip" type="button" data-ke-process-open aria-haspopup="dialog" aria-controls="ke-process-dialog">/);
  assert.match(strip, /How it works/);
  assert.doesNotMatch(strip, /<video|<img/);
});

test("the media panel is an accessible dialog with step markers and transport controls", () => {
  const dialog = processDialogMarkup();
  assert.match(dialog, /<dialog class="ke-process" id="ke-process-dialog" aria-labelledby="ke-process-title"/);
  assert.match(dialog, /data-kp-live aria-live="off" aria-atomic="true"/);
  assert.equal((dialog.match(/data-kp-dot="\d"/g) || []).length, 9);
  assert.equal((dialog.match(/data-kp-scene="/g) || []).length, 9);
  for (const control of ["data-kp-prev", "data-kp-toggle", "data-kp-next", "data-kp-close"]) assert.match(dialog, new RegExp(control));
  assert.match(dialog, /\/ 00:54 SEC/);
  assert.doesNotMatch(dialog, /<video|<script|https?:\/\/(?!www\.w3)/);
  assert.doesNotMatch(dialog, /\son[a-z]+=/i);
});

test("the homepage uses the reel and its styles respect reduced motion", async () => {
  const homepage = await read("../public/goworkora/pages/homepage-preview.js");
  const styles = await read("../public/goworkora/styles/pages/process-reel.css");
  const pageStyles = await read("../public/goworkora/styles/pages/homepage-preview.css");
  assert.match(homepage, /processStripMarkup\(\)/);
  assert.match(homepage, /processDialogMarkup\(\)/);
  assert.match(homepage, /bindProcessReel\(root\)/);
  assert.match(pageStyles, /@import url\("\.\/process-reel\.css/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(styles, /\.ke-process\.is-reduced \[data-kp-toggle\]/);
  assert.match(styles, /min-height: 44px|height: 44px/);
});
