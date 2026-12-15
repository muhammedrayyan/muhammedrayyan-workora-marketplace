import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { greetingFor, placeFor, skyClock, skyPalette, usesFahrenheit, weatherKind, weatherLine } from "../public/goworkora/features/ambient/sky.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const at = (hours, minutes = 0) => { const date = new Date(2026, 11, 8, hours, minutes); return date; };

test("the greeting follows the computer's local clock", () => {
  assert.equal(greetingFor(at(5)).text, "Good morning");
  assert.equal(greetingFor(at(11, 59)).text, "Good morning");
  assert.equal(greetingFor(at(12)).text, "Good afternoon");
  assert.equal(greetingFor(at(17)).text, "Good evening");
  assert.equal(greetingFor(at(22, 30)).key, "night");
  assert.equal(greetingFor(at(2)).text, "Working late");
});

test("the sun rises, peaks and sets with the real sunrise and sunset; the moon takes the night", () => {
  const weather = { sunrise: "2026-12-08T06:00", sunset: "2026-12-08T20:00", utcOffset: -at(13).getTimezoneOffset() * 60 };
  assert.equal(skyClock(at(13), weather).up, true);
  assert.ok(Math.abs(skyClock(at(13), weather).sun - 0.5) < 0.01, "noon between 6:00 and 20:00 is halfway");
  assert.ok(skyClock(at(13), weather).light > 0.95);
  assert.equal(skyClock(at(22), weather).up, false);
  assert.ok(skyClock(at(22), weather).moon > 0 && skyClock(at(22), weather).moon < 0.3);
  // A place on another clock (say Auckland seen from Toronto) doesn't move this computer's sun.
  assert.equal(skyClock(at(19), { ...weather, utcOffset: 13 * 3600 + 1 }).up, false);
  // Without weather it falls back to 6:30 / 18:30.
  assert.equal(skyClock(at(6)).up, false);
  assert.equal(skyClock(at(7)).up, true);
});

test("sky colours change through the day and differ between light and dark pages", () => {
  const night = skyPalette(at(1), null, "dark")[0];
  const noon = skyPalette(at(12, 30), null, "dark")[0];
  const lightNoon = skyPalette(at(12, 30), null, "light")[0];
  assert.notDeepEqual(night, noon);
  assert.ok(lightNoon.reduce((a, b) => a + b) > noon.reduce((a, b) => a + b) * 2, "light pages get a pale sky");
  for (const rgb of [night, noon, lightNoon]) assert.ok(rgb.every((channel) => channel >= 0 && channel <= 255));
});

test("weather codes become plain words and a scene", () => {
  assert.deepEqual(weatherKind(0), { label: "Clear", scene: "clear" });
  assert.deepEqual(weatherKind(63), { label: "Rain", scene: "rain" });
  assert.deepEqual(weatherKind(75), { label: "Heavy snow", scene: "snow" });
  assert.deepEqual(weatherKind(95), { label: "Thunderstorm", scene: "storm" });
  assert.equal(weatherLine({ place: "Auckland", temperature: 18.4, code: 2 }), "Auckland · 18° · Partly cloudy");
  assert.equal(weatherLine(null), "");
});

test("the place is the profile's city, else the city in the time zone; Fahrenheit for the US", () => {
  assert.deepEqual(placeFor({ city: "Wellington", country_code: "nz" }, "Pacific/Auckland"), { name: "Wellington", country: "NZ" });
  assert.deepEqual(placeFor({}, "America/New_York"), { name: "New York", country: "" });
  assert.equal(placeFor({}, "UTC"), null);
  assert.equal(usesFahrenheit({ country_code: "US" }, "en-GB"), true);
  assert.equal(usesFahrenheit({}, "en-US"), true);
  assert.equal(usesFahrenheit({ country_code: "NZ" }, "en-NZ"), false);
  assert.equal(usesFahrenheit({ country_code: "NZ" }, "en-US"), false, "the profile's country wins over the browser language");
});

test("the sky is wired for signed-in members only, never in a view-as session, and stays quiet", async () => {
  const [main, ambient, css, index] = await Promise.all([
    read("public/goworkora/main.js"), read("public/goworkora/features/ambient/ambient.js"),
    read("public/goworkora/styles/features/ambient.css"), read("public/goworkora/index.html"),
  ]);
  assert.match(main, /syncAmbient\(\{role:isViewingAs\(\)\?'':member\?currentRole\(\):adminConsole\?'admin':'',supabase,userId:currentUser\?\.id\|\|'',name:currentProfile\?\.first_name\|\|currentProfile\?\.full_name\|\|currentProfile\?\.display_name\|\|'',getPath:\(\)=>locationRoute\(\)\}\)/, "the name comes straight from the signed-in profile");
  assert.match(ambient, /matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)/);
  assert.match(ambient, /document\.addEventListener\('visibilitychange', \(\) => \(document\.hidden \? stop\(\) : start\(\)\)\)/);
  assert.match(ambient, /const FRAME_MS = 1000 \/ 30;/);
  assert.match(ambient, /canvas\.setAttribute\('aria-hidden', 'true'\)/);
  assert.match(css, /\.gw-ambient \{[^}]*pointer-events: none;/, "never blocks clicks");
  // Weather comes only from Open-Meteo, allowed by the page's security policy.
  assert.match(index, /connect-src[^;]*https:\/\/api\.open-meteo\.com https:\/\/geocoding-api\.open-meteo\.com;/);
  assert.deepEqual([...ambient.matchAll(/https:\/\/[a-z.-]+/g)].map((match) => match[0]).sort(), ["https://api.open-meteo.com", "https://geocoding-api.open-meteo.com"]);
});

test("people can turn the weather off below Theme; off means no weather request", async () => {
  const [shell, tabbar, account, ambient, pref] = await Promise.all([
    read("public/goworkora/shared/workspace-shell.js"), read("public/goworkora/shared/workspace-tabbar.js"),
    read("public/goworkora/pages/account-pages.js"), read("public/goworkora/features/ambient/ambient.js"), read("public/goworkora/shared/weather-pref.js"),
  ]);
  assert.match(shell, /<span class="workspace-footer-label">Theme<\/span>[\s\S]{0,200}<span class="workspace-footer-label">Weather<\/span>\s*<span class="workspace-theme-slot" data-workspace-weather-slot><\/span>/, "Weather sits right below Theme in the account menu");
  assert.match(tabbar, /\[data-workspace-weather-slot\]:empty"\)\.forEach\(\(slot\) => \{\s*slot\.append\(createWeatherToggle\(\)\);/);
  assert.match(account, /id="workspace-appearance-title">Theme<\/h2>[\s\S]{0,400}id="workspace-weather-title">Weather<\/h2>/, "and below Theme in Settings");
  assert.match(ambient, /ambient\.weather = weatherEnabled\(\) \? await loadWeather\(ambient\.profile \|\| \{\}\) : null;/);
  assert.match(pref, /return localStorage\.getItem\(storageKey\(\)\) !== "off";/, "on by default");
  assert.match(pref, /const storageKey = \(\) => `goworkora\.weather\.\$\{owner \|\| "signed-out"\}`;/, "saved per account, so one account's choice doesn't switch it off for another");
  // The greeting's name never depends on the weather.
  assert.match(ambient, /const name = String\(profile\?\.first_name \|\| profile\?\.full_name \|\| profile\?\.display_name \|\| ambient\.name \|\| ''\)\.trim\(\);/);
  assert.doesNotMatch(ambient.match(/function greetingMarkup[\s\S]*?\n}\n/)[0].split("const weather =")[0], /weather/i, "the hello line is built before, and without, the weather");
  // One copy of the setting: every import uses the same versioned path.
  const specifiers = [...[shell, tabbar, account, ambient].join("\n").matchAll(/weather-pref\.js(\?v=[\w-]+)?/g)].map((match) => match[1]);
  assert.equal(new Set(specifiers).size, 1, `weather-pref.js imported under different URLs: ${[...new Set(specifiers)]}`);
});

test("the sky shows on each account's home page only; every other page gets its own scene", async () => {
  const [ambient, scenes, css] = await Promise.all([
    read("public/goworkora/features/ambient/ambient.js"), read("public/goworkora/features/ambient/scenes.js"),
    read("public/goworkora/styles/features/ambient.css"),
  ]);
  assert.match(ambient, /const HOMES = \{ '\/app\/client': [^}]+'\/app\/freelancer': [^}]+'\/app\/admin': [^}]+\};/);
  assert.match(ambient, /const mode = ambient\.role && ambient\.canvas \? \(HOMES\[homePath\(\)\] \? 'sky' : motionEnabled\(\) \? 'grid' : ''\) : '';/, "animation off leaves inner pages plain");
  assert.match(ambient, /const scene = mode === 'grid' \? sceneFor\(homePath\(\), ambient\.role\) : '';/);
  assert.match(ambient, /ambient\.still = ambient\.reduced \|\| !motionEnabled\(\);/, "animation off (or reduced motion) stills the home sky");
  assert.match(css, /html\.gw-ambient-on\[data-ambient-mode="grid"\] \{\s*background-image: none;/, "no sky glow on inner pages");
  assert.doesNotMatch(scenes, /https?:\/\//, "draws locally, fetches nothing");
});

test("every page has its own animation, and each one is a scene that exists", async () => {
  const { PAGE_SCENES, sceneFor } = await import("../public/goworkora/features/ambient/scenes.js");
  const { GLYPHS, MOVEMENTS } = await import("../public/goworkora/features/ambient/motifs.js");
  const bespoke = ["circuit", "effort", "work", "money", "signal", "match", "insight", "ai", "radar"];
  // The two /app/jobs entries are one address but different pages (find work and a client's tasks);
  // /find-work and freelancer:/app/jobs are the same page.
  const pages = Object.entries(PAGE_SCENES).filter(([path]) => path !== "freelancer:/app/jobs");
  const seen = new Map();
  for (const [path, scene] of pages) {
    assert.ok(!seen.has(scene), `${path} shares "${scene}" with ${seen.get(scene)}`);
    seen.set(scene, path);
    const [movement, glyph] = scene.split(":");
    assert.ok(bespoke.includes(scene) || (MOVEMENTS.includes(movement) && GLYPHS[glyph]), `${path}: unknown scene ${scene}`);
  }
  assert.ok(pages.length >= 70, "member, settings and admin pages are all covered");
  const expected = {
    "/app/proposals": "effort", "/app/contracts": "work", "/app/contracts/abc?tab=board": "work", "/app/payments": "money",
    "/app/messages": "signal", "/app/reports": "insight", "/app/assistant": "ai", "/app/admin/overview": "radar",
    "/app/settings": "circuit", "/app/earnings": "stack:coin", "/app/saved-talent": "fall:bookmark", "/app/settings/security": "scan:lock",
    "/app/admin/roles": "tree:key", "/app/jobs/some-task": "fall:card", "/pricing": "circuit",
  };
  for (const [path, scene] of Object.entries(expected)) assert.equal(sceneFor(path, "client"), scene, path);
  assert.equal(sceneFor("/app/jobs", "freelancer"), "match");
  assert.equal(sceneFor("/app/jobs", "client"), "fall:card");
  assert.equal(sceneFor("/app/profile", "admin"), "pulse:crown");
  assert.equal(sceneFor("/app/profile", "freelancer"), "drift:idcard");
});

test("every account can turn the background animation on and off", async () => {
  const [pref, account, shell, tabbar, admin] = await Promise.all([
    read("public/goworkora/shared/motion-pref.js"), read("public/goworkora/pages/account-pages.js"),
    read("public/goworkora/shared/workspace-shell.js"), read("public/goworkora/shared/workspace-tabbar.js"),
    read("public/goworkora/features/trust-admin/experience.js"),
  ]);
  assert.match(pref, /const storageKey = \(\) => `goworkora\.motion\.\$\{owner \|\| "signed-out"\}`;/, "saved per account");
  assert.match(account, /<h2 id="workspace-motion-title">Background animation<\/h2>/, "Account settings, for every role");
  assert.match(account, /motion\.append\(createMotionToggle\(\)\)/);
  assert.match(shell, /<span class="workspace-footer-label">Animation<\/span>\s*<span class="workspace-theme-slot" data-workspace-motion-slot><\/span>/, "account menu");
  assert.match(tabbar, /\[data-workspace-motion-slot\]:empty/);
  assert.match(admin, /data-trust-motion-slot/, "admin console header");
});

test("pages keep their place: cached for the visit, restored after a refresh, never reloaded under you", async () => {
  const [swap, main, admin, css] = await Promise.all([
    read("public/goworkora/shared/view-swap.js"), read("public/goworkora/main.js"),
    read("public/goworkora/features/trust-admin/experience.js"), read("public/goworkora/styles/features/view-swap.css"),
  ]);
  assert.match(swap, /const LOADING = \/\^\(Loading\|Opening\|Checking\|Preparing\|Retrieving\)\\b\/;/, "loading screens of every page are recognised");
  assert.match(swap, /if \(placeholder && cache\.has\(key\)\) \{/, "a page seen this visit shows its last copy at once");
  assert.match(css, /\[data-view\]\[data-cached\] \{\s*pointer-events: none;/, "the cached copy can't be clicked until the fresh one arrives");
  assert.match(swap, /performance\.getEntriesByType\('navigation'\)\[0\]\?\.type === 'reload'/, "after a refresh");
  assert.match(swap, /globalThis\.addEventListener\('popstate', \(\) => \{ restoreKey = viewKey\(\); \}\);/, "after Back and Forward");
  assert.match(swap, /field\.value !== field\.defaultValue/, "only unsaved typing is kept");
  assert.doesNotMatch(swap, /localStorage/, "kept for the tab only (sessionStorage), never across sessions");
  assert.match(main, /if\(event==='SIGNED_OUT'\)\{forgetAllForms\(\);forgetViews\(\);/, "sign-out forgets cached pages and saved places");
  assert.match(main, /setViewScope\(`\$\{currentUser\?\.id\|\|''\}\|\$\{isViewingAs\(\)\?'view-as':''\}`\)/, "another account or view-as never sees cached pages");
  assert.match(main, /if\(currentUser&&event==='SIGNED_IN'&&previousUserId===currentUser\.id&&currentProfile\)\{[^}]*updateAccountHeader\(\)\),0\);return\}/, "coming back to the tab does not reload the page");
  assert.match(admin, /if \(!force\) \{\s*livePending = true;/, "admin pages offer the refresh instead of refreshing");
  assert.match(admin, /if \(area !== 'visible'\) scheduleLiveRefresh\(area\);/);
});
