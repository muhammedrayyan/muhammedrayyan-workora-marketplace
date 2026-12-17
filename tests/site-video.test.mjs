import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import test from "node:test";

const root = new URL("../public/goworkora/", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

test("site videos are muted, inline, lazy and pausable", async () => {
  const source = await read("shared/ambient-video.js");
  assert.match(source, /<video class="gw-video-media" muted loop playsinline preload="none"/);
  // Sources carry data-src so nothing downloads until the clip nears the viewport.
  assert.match(source, /<source data-src=/);
  assert.match(source, /IntersectionObserver/);
  assert.match(source, /prefers-reduced-motion: reduce/);
  assert.match(source, /saveData/);
  assert.match(source, /data-gw-video-toggle aria-pressed="false"/);
});

test("every video ships webm, mp4 and posters within the size budget", async () => {
  const dir = new URL("assets/video/", root);
  const files = await readdir(dir);
  const names = [...new Set(files.filter((file) => file.endsWith(".mp4")).map((file) => file.slice(0, -4)))];
  assert.ok(names.length >= 5);
  for (const name of names) {
    for (const suffix of [".mp4", ".webm", "-poster.webp", "-poster.jpg"]) {
      assert.ok(files.includes(`${name}${suffix}`), `${name}${suffix} is missing`);
    }
    const mp4 = (await stat(new URL(`${name}.mp4`, dir))).size;
    const webm = (await stat(new URL(`${name}.webm`, dir))).size;
    assert.ok(mp4 <= 4 * 1024 * 1024, `${name}.mp4 is ${mp4} bytes`);
    assert.ok(webm <= 4 * 1024 * 1024, `${name}.webm is ${webm} bytes`);
  }
});

test("stock footage is credited and media is served only from the site", async () => {
  const source = await read("shared/ambient-video.js");
  for (const name of ["team-collaboration", "remote-video-call", "team-overhead", "team-brainstorm", "freelancer-at-work"]) {
    assert.match(source, new RegExp(`"${name}": \\{ credit: "[^"]+ / Pexels", source: "https://www\\.pexels\\.com/video/\\d+/" \\}`));
  }
  const shell = await read("index.html");
  assert.match(shell, /media-src 'self' blob: https:\/\/zjkoravrmiieclneepiy\.supabase\.co;/);
  assert.doesNotMatch(await read("pages/legal-content.js"), /Pexels/);
});

test("recordings of the product are labelled as sample data", async () => {
  const source = await read("shared/ambient-video.js");
  assert.match(source, /Recorded in GoWorkora with sample data/);
});

test("product recordings appear on the homepage, How it works and Pricing", async () => {
  const home = await read("pages/homepage-preview.js");
  assert.match(home, /productShowcaseMarkup\(\["post-a-job", "find-talent", "compare-proposals", "milestones", "messages", "send-proposal"\]/);
  // The product recordings are parked with the other long sections: the short homepage does not draw them.
  assert.match(home, /PARKED_HOMEPAGE_SECTIONS = \{[\s\S]*showcaseSection[\s\S]*\}/);
  assert.doesNotMatch(home.match(/<main>[^`]*<\/main>/)?.[0] || "", /showcaseSection/);
  const content = await read("pages/public-content.js");
  assert.match(content, /clients: \["post-a-job", "compare-proposals"\], freelancers: \["send-proposal", "messages"\]/);
  // The milestones clip lives on How it works only; Pricing keeps the proposal clip.
  assert.equal((content.match(/productClip\("milestones"\)/g) || []).length, 1);
  assert.match(content, /productClip\("send-proposal"\)/);
  const helper = await read("shared/ambient-video.js");
  assert.match(helper, /role="tablist"/);
  assert.match(helper, /"messages": \{[^}]*mobile: "mobile-messages"/);
});

test("the job editor highlights checked skills and profiles show initials", async () => {
  assert.match(await read("styles/features/jobs.css"), /\.editor-skill-picker label:has\(input:checked\)/);
  const profile = await read("features/profile/experience.js");
  assert.match(profile, /publicInitials\(safePublicDisplayName\(data\.display_name\)\)/);
  assert.doesNotMatch(profile, /profile">`:'W'\}/);
});
