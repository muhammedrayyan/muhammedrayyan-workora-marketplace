// The signed-in sky: the workspace's background follows the time of day on
// the person's own computer, and the weather where they're based.
//   morning    the sun climbs from the left out of a warm dawn
//   afternoon  it rides high in a clear blue sky, then turns golden
//   evening    it sets into a violet dusk
//   night      stars and a moon
// Clouds, rain, snow, fog and storms come from the live weather (Open-Meteo,
// asked for the profile's city, else the city in the computer's time zone).
// The sky shows on the home page of each account only (client, freelancer,
// admin, whatever the person's permissions). Every other workspace page gets
// a scene from scenes.js that fits what the page is for (proposals show effort,
// contracts show work moving, payments show money flowing…). On the home pages a greeting ("Good morning, Priya") with the date, the
// local time and the weather sits above the dashboard.
//
// main.js calls syncAmbient() on every route render. The sky pauses when the
// tab is hidden, caps itself at 30 frames a second, follows the light and
// dark themes, and draws one still frame for people who prefer reduced motion.
// Cards also catch a soft light under the pointer (.gw-lit).

import { greetingFor, placeFor, skyClock, skyPalette, usesFahrenheit, weatherKind, weatherLine } from './sky.js?v=sky-20261208b';
import { createStage, sceneFor } from './scenes.js?v=scenes-20261209c';
import { motionEnabled, MOTION_EVENT, setMotionOwner } from '../../shared/motion-pref.js?v=motion-20261209';
import { setWeatherOwner, WEATHER_EVENT, weatherEnabled } from '../../shared/weather-pref.js?v=sky-20261208b';

const FRAME_MS = 1000 / 30;
const MAX_PIXEL_RATIO = 1.5;
const WEATHER_TTL = 30 * 60_000;
// Feature pages (contracts, jobs, messages, payments, admin…) open in their own
// full-screen layer; the sky moves into whichever one is showing.
const LAYERS = '.workora-profile-root, .workora-jobs-root, .workora-contracts-root, .workora-talent-root, .workora-payments-root, .workora-messaging-root, .workora-trust-root';
const LIT_SELECTOR = '.pages-account-panel, .admin-panel, .admin-triage-card, .admin-overview-card, .admin-today-summary, .client-dashboard-panel, .client-money-card, .cw-card, .freelancer-rail-card, .freelancer-profile-card';
// The home page of each account, and the heading the greeting sits above.
const HOMES = { '/app/client': '.pages-account-container > .pages-account-heading', '/app/freelancer': '.pages-account-container > .pages-account-heading', '/app/admin': '.admin-main > .admin-page-heading' };

const ambient = {
  role: '', supabase: null, userId: '', getPath: () => globalThis.location?.pathname || '/',
  canvas: null, ctx: null, frame: 0, last: 0, placed: 0, width: 0, height: 0, ratio: 1,
  still: false, reduced: false, listening: false, lit: null, theme: 'dark', shown: false, mode: '', scene: '', accent: '', background: '', pointer: null,
  profile: null, weather: null, name: '', stars: [], clouds: [], drops: [], flash: 0,
};

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const rgba = ([r, g, b], alpha) => `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
const esc = (value) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const readStore = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const writeStore = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private window */ } };

/* Where they are and what the weather is --------------------------------- */
async function loadProfile() {
  if (!ambient.supabase || !ambient.userId) return null;
  try {
    const { data } = await ambient.supabase.from('profiles').select('first_name, full_name, display_name, city, country_code').eq('id', ambient.userId).maybeSingle();
    return data || {};
  } catch { return {}; }
}

async function loadWeather(profile) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const place = placeFor(profile, timeZone);
  if (!place) return null;
  const fahrenheit = usesFahrenheit(profile, globalThis.navigator?.language || '');
  const key = `gw-weather2:${place.name}|${place.country}|${fahrenheit ? 'f' : 'c'}`;
  const cached = readStore(key);
  if (cached && Date.now() - cached.at < WEATHER_TTL) return cached.weather;
  try {
    const search = new URL('https://geocoding-api.open-meteo.com/v1/search');
    search.searchParams.set('name', place.name);
    search.searchParams.set('count', '1');
    if (place.country) search.searchParams.set('countryCode', place.country);
    const found = (await fetch(search, { signal: AbortSignal.timeout(8000) }).then((response) => response.json()))?.results?.[0];
    if (!found) return null;
    const forecast = new URL('https://api.open-meteo.com/v1/forecast');
    forecast.searchParams.set('latitude', String(found.latitude));
    forecast.searchParams.set('longitude', String(found.longitude));
    forecast.searchParams.set('current', 'temperature_2m,weather_code,cloud_cover,is_day');
    forecast.searchParams.set('daily', 'sunrise,sunset,temperature_2m_max,temperature_2m_min');
    forecast.searchParams.set('timezone', 'auto');
    forecast.searchParams.set('forecast_days', '1');
    if (fahrenheit) forecast.searchParams.set('temperature_unit', 'fahrenheit');
    const data = await fetch(forecast, { signal: AbortSignal.timeout(8000) }).then((response) => response.json());
    const weather = {
      place: found.name, temperature: data?.current?.temperature_2m, code: data?.current?.weather_code, cloud: Number(data?.current?.cloud_cover) || 0,
      high: data?.daily?.temperature_2m_max?.[0], low: data?.daily?.temperature_2m_min?.[0], sunrise: data?.daily?.sunrise?.[0], sunset: data?.daily?.sunset?.[0], utcOffset: data?.utc_offset_seconds,
    };
    writeStore(key, { at: Date.now(), weather });
    return weather;
  } catch { return null; }
}

async function refreshWeather() {
  ambient.profile = ambient.profile || await loadProfile();
  // Weather off (account menu or Settings): no request, no card, a clear sky.
  ambient.weather = weatherEnabled() ? await loadWeather(ambient.profile || {}) : null;
  seedWeather();
  renderGreeting(true);
}

/* The sky ------------------------------------------------------------------ */
function seedSky() {
  const random = seeded(20261208);
  const { width, height } = ambient;
  ambient.stars = Array.from({ length: Math.round(Math.min(160, (width * height) / 9000)) }, () => ({ x: random() * width, y: random() * height * 0.72, r: 0.4 + random() * 1.1, phase: random() * Math.PI * 2 }));
  seedWeather();
}

function seedWeather() {
  const random = seeded(7);
  const { width, height } = ambient;
  const kind = weatherKind(ambient.weather?.code).scene;
  const cover = ambient.weather ? Math.max(ambient.weather.cloud / 100, kind === 'overcast' || kind === 'rain' || kind === 'storm' || kind === 'snow' ? 0.8 : 0) : 0.15;
  ambient.clouds = Array.from({ length: weatherEnabled() ? Math.round(2 + cover * 9) : 0 }, () => ({ x: random() * width, y: height * (0.06 + random() * 0.4), scale: 0.7 + random() * 1.1, speed: 4 + random() * 7, puffs: Array.from({ length: 6 }, () => [random() * 2 - 1, random() * 0.6 - 0.3, 0.5 + random() * 0.6]) }));
  const falling = kind === 'rain' || kind === 'storm' ? 140 : kind === 'snow' ? 110 : 0;
  ambient.drops = Array.from({ length: falling }, () => ({ x: random() * width, y: random() * height, speed: kind === 'snow' ? 18 + random() * 22 : 520 + random() * 260, size: kind === 'snow' ? 1 + random() * 2.2 : 10 + random() * 10, sway: random() * Math.PI * 2 }));
}

const stage = createStage();

function readAccent() {
  const style = getComputedStyle(document.documentElement);
  ambient.accent = style.getPropertyValue('--nx-accent').trim();
  ambient.background = style.getPropertyValue('--nx-bg').trim();
}

/** Draws the current background: the sky on a home page, the page's scene elsewhere. */
function draw(now) {
  if (!ambient.ctx) return;
  if (ambient.mode === 'grid') stage.draw(ambient.ctx, now, { scene: ambient.scene, theme: ambient.theme, accent: ambient.accent, background: ambient.background, pointer: ambient.pointer, still: ambient.still });
  else drawSky(now);
}

function drawSky(now) {
  const { ctx, width, height, theme } = ambient;
  if (!ctx) return;
  const date = new Date();
  const t = now / 1000;
  const light = theme === 'light';
  const clock = skyClock(date, ambient.weather);
  const [top, middle, horizon] = skyPalette(date, ambient.weather, theme);
  const kind = weatherKind(ambient.weather?.code).scene;
  const gloom = kind === 'overcast' || kind === 'rain' || kind === 'storm' ? 0.55 : kind === 'fog' || kind === 'snow' ? 0.4 : 0;

  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, rgba(top, 1));
  sky.addColorStop(0.55, rgba(middle, 1));
  sky.addColorStop(1, rgba(horizon, 1));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  // Stars come out after sunset (over about 40 minutes) and fade before sunrise; fewer behind clouds.
  const sinceDark = clock.minutesFromSunrise < 0 ? -clock.minutesFromSunrise : -clock.minutesToSunset;
  const dark = clock.up ? 0 : Math.max(0, Math.min(1, sinceDark / 40));
  const starry = dark * (1 - gloom) * (light ? 0.35 : 1);
  if (starry > 0.02) {
    for (const star of ambient.stars) {
      const twinkle = 0.55 + Math.sin(t * 1.3 + star.phase) * 0.45;
      ctx.beginPath();
      ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
      ctx.fillStyle = rgba(light ? [70, 80, 120] : [235, 238, 255], starry * twinkle * 0.85);
      ctx.fill();
    }
  }

  // The sun's path: low in the side margins at sunrise and sunset, high over the greeting at noon.
  const arc = (progress) => ({ x: width * (0.03 + progress * 0.94), y: height * 0.6 - Math.sin(Math.PI * progress) * height * 0.46 });
  if (clock.up) {
    // The sun: a soft bloom with a bright disc, warmer and bigger near the horizon.
    const { x, y } = arc(clock.sun);
    const low = 1 - Math.min(1, Math.sin(Math.PI * clock.sun) * 2.2);
    const warm = [255, Math.round(214 - low * 70), Math.round(140 - low * 90)];
    const strength = (1 - gloom * 0.75) * (light ? 0.9 : 1);
    const pulse = 1 + Math.sin(t * 0.6) * 0.03;
    const bloom = ctx.createRadialGradient(x, y, 0, x, y, 320 * pulse);
    bloom.addColorStop(0, rgba(warm, 0.5 * strength));
    bloom.addColorStop(0.25, rgba(warm, 0.18 * strength));
    bloom.addColorStop(1, rgba(warm, 0));
    ctx.fillStyle = bloom;
    ctx.fillRect(0, 0, width, height);
    // Slow, faint rays.
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(t * 0.02);
    for (let ray = 0; ray < 12; ray += 1) {
      ctx.rotate((Math.PI * 2) / 12);
      const beam = ctx.createLinearGradient(0, 0, 260, 0);
      beam.addColorStop(0, rgba(warm, 0.08 * strength));
      beam.addColorStop(1, rgba(warm, 0));
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(260, -14);
      ctx.lineTo(260, 14);
      ctx.fill();
    }
    ctx.restore();
    // The disc: a bright core that warms toward its edge, with a tight halo.
    const radius = 26 + low * 10;
    const halo = ctx.createRadialGradient(x, y, radius * 0.8, x, y, radius * 2.4);
    halo.addColorStop(0, rgba(warm, 0.35 * strength));
    halo.addColorStop(1, rgba(warm, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, radius * 2.4, 0, Math.PI * 2);
    ctx.fill();
    const disc = ctx.createRadialGradient(x - radius * 0.25, y - radius * 0.25, 0, x, y, radius);
    disc.addColorStop(0, rgba([255, 253, 244], 1 - gloom * 0.5));
    disc.addColorStop(0.7, rgba([255, 236 - low * 40, 190 - low * 90], (0.95 - gloom * 0.5)));
    disc.addColorStop(1, rgba(warm, (0.8 - gloom * 0.5)));
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    // Glow along the horizon at sunrise and sunset.
    if (low > 0.2) {
      const glow = ctx.createRadialGradient(x, height, 0, x, height, width * 0.6);
      glow.addColorStop(0, rgba([255, 150, 80], 0.22 * low * strength));
      glow.addColorStop(1, rgba([255, 150, 80], 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);
    }
  } else {
    // The moon, crossing the night sky.
    const { x, y } = arc(clock.moon);
    const glow = ctx.createRadialGradient(x, y, 0, x, y, 160);
    glow.addColorStop(0, rgba([210, 220, 255], (light ? 0.18 : 0.22) * (1 - gloom * 0.6)));
    glow.addColorStop(1, rgba([210, 220, 255], 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
    ctx.beginPath();
    ctx.arc(x, y, 22, 0, Math.PI * 2);
    ctx.fillStyle = rgba(light ? [250, 250, 255] : [236, 238, 248], 0.92 - gloom * 0.4);
    ctx.fill();
    // A soft crescent shadow.
    ctx.beginPath();
    ctx.arc(x + 9, y - 5, 20, 0, Math.PI * 2);
    ctx.fillStyle = rgba(top, 0.55);
    ctx.fill();
  }

  // Clouds drift left to right.
  const cloudTone = light ? [255, 255, 255] : gloom > 0.3 ? [70, 80, 100] : [150, 165, 190];
  for (const cloud of ambient.clouds) {
    cloud.x += cloud.speed * (FRAME_MS / 1000) * (ambient.still ? 0 : 1);
    if (cloud.x > width + 260) cloud.x = -260;
    for (const [dx, dy, r] of cloud.puffs) {
      const px = cloud.x + dx * 90 * cloud.scale, py = cloud.y + dy * 40 * cloud.scale, pr = r * 70 * cloud.scale;
      const puff = ctx.createRadialGradient(px, py, 0, px, py, pr);
      puff.addColorStop(0, rgba(cloudTone, (light ? 0.55 : 0.16) + gloom * 0.12));
      puff.addColorStop(1, rgba(cloudTone, 0));
      ctx.fillStyle = puff;
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Rain, snow, storm flashes and fog.
  const step = ambient.still ? 0 : FRAME_MS / 1000;
  if (kind === 'rain' || kind === 'storm') {
    ctx.strokeStyle = rgba(light ? [90, 110, 140] : [170, 190, 220], 0.28);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const drop of ambient.drops) {
      drop.y += drop.speed * step; drop.x += drop.speed * 0.18 * step;
      if (drop.y > height) { drop.y = -20; drop.x = Math.random() * width; }
      ctx.moveTo(drop.x, drop.y);
      ctx.lineTo(drop.x - drop.size * 0.18, drop.y - drop.size);
    }
    ctx.stroke();
  }
  if (kind === 'snow') {
    ctx.fillStyle = rgba(light ? [140, 155, 180] : [240, 244, 255], 0.7);
    for (const flake of ambient.drops) {
      flake.y += flake.speed * step; flake.x += Math.sin(t + flake.sway) * 10 * step;
      if (flake.y > height) { flake.y = -10; flake.x = Math.random() * width; }
      ctx.beginPath();
      ctx.arc(flake.x, flake.y, flake.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (kind === 'storm' && !ambient.still) {
    if (Math.random() < 0.003) ambient.flash = 1;
    if (ambient.flash > 0) {
      ctx.fillStyle = rgba([235, 240, 255], ambient.flash * (light ? 0.25 : 0.18));
      ctx.fillRect(0, 0, width, height);
      ambient.flash = Math.max(0, ambient.flash - 0.08);
    }
  }
  if (kind === 'fog') {
    for (let band = 0; band < 4; band += 1) {
      const y = height * (0.3 + band * 0.17) + Math.sin(t * 0.1 + band) * 12;
      const haze = ctx.createLinearGradient(0, y - 60, 0, y + 60);
      haze.addColorStop(0, rgba(light ? [255, 255, 255] : [120, 130, 150], 0));
      haze.addColorStop(0.5, rgba(light ? [255, 255, 255] : [120, 130, 150], light ? 0.35 : 0.12));
      haze.addColorStop(1, rgba(light ? [255, 255, 255] : [120, 130, 150], 0));
      ctx.fillStyle = haze;
      ctx.fillRect(0, y - 60, width, 120);
    }
  }
}

/* The greeting on the home pages ------------------------------------------ */
const ICONS = {
  clear: '<circle cx="24" cy="24" r="9"/><path d="M24 5v5M24 38v5M5 24h5M38 24h5M10.6 10.6l3.5 3.5M33.9 33.9l3.5 3.5M10.6 37.4l3.5-3.5M33.9 14.1l3.5-3.5"/>',
  night: '<path d="M31 9a14 14 0 1 0 8 25A16 16 0 0 1 31 9z"/>',
  cloudy: '<circle cx="17" cy="17" r="6"/><path d="M17 5v3M5 17h3M8.5 8.5l2 2M25.5 8.5l-2 2"/><path d="M15 38h20a7 7 0 0 0 0-14 10 10 0 0 0-19 3 5.5 5.5 0 0 0-1 11z"/>',
  overcast: '<path d="M12 36h22a8 8 0 0 0 0-16 11 11 0 0 0-21 3.5A6.3 6.3 0 0 0 12 36z"/>',
  rain: '<path d="M12 30h22a8 8 0 0 0 0-16 11 11 0 0 0-21 3.5A6.3 6.3 0 0 0 12 30z"/><path d="M16 36l-2 5M24 36l-2 5M32 36l-2 5"/>',
  snow: '<path d="M12 30h22a8 8 0 0 0 0-16 11 11 0 0 0-21 3.5A6.3 6.3 0 0 0 12 30z"/><path d="M16 37v4M14 39h4M24 37v4M22 39h4M32 37v4M30 39h4"/>',
  fog: '<path d="M10 18h28M6 25h36M10 32h28M14 39h20"/>',
  storm: '<path d="M12 28h22a8 8 0 0 0 0-16 11 11 0 0 0-21 3.5A6.3 6.3 0 0 0 12 28z"/><path d="M24 30l-4 7h6l-3 7"/>',
};

// The name main.js already has (shown at once), else the one loaded here.
function firstName(profile) {
  const name = String(profile?.first_name || profile?.full_name || profile?.display_name || ambient.name || '').trim();
  return name.split(/\s+/)[0] || '';
}

function greetingMarkup(date = new Date()) {
  const greeting = greetingFor(date);
  const name = firstName(ambient.profile);
  const words = `${greeting.text}${name ? `, ${name}` : ''}`.split(' ');
  const when = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(date);
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
  const weather = ambient.weather;
  const kind = weatherKind(weather?.code);
  const icon = kind.scene === 'clear' && !skyClock(date, weather).up ? ICONS.night : ICONS[kind.scene] || ICONS.clear;
  const range = weather && Number.isFinite(Number(weather.high)) ? `H ${Math.round(weather.high)}° · L ${Math.round(weather.low)}°` : '';
  const weatherBlock = weather && Number.isFinite(Number(weather.temperature))
    ? `<div class="gw-day-weather" aria-label="${esc(weatherLine(weather))}"><svg viewBox="0 0 48 48" aria-hidden="true">${icon}</svg><strong>${esc(Math.round(Number(weather.temperature)))}°</strong><span><b>${esc(kind.label)}</b><small>${esc([weather.place, range].filter(Boolean).join(' · '))}</small></span></div>`
    : '';
  return `<p class="gw-day-when"><span data-gw-day-date>${esc(when)}</span><span aria-hidden="true">·</span><time data-gw-day-time>${esc(time)}</time></p><h2 class="gw-day-hello">${words.map((word, index) => `<span style="--gw-i:${index}">${esc(word)}</span>`).join(' ')}</h2>${weatherBlock}`;
}

/** Puts the greeting above the home heading (or refreshes it); removes it elsewhere. */
function renderGreeting(force = false) {
  const path = ambient.getPath().split('?')[0].replace(/\/$/, '');
  const anchor = HOMES[path] ? document.querySelector(HOMES[path]) : null;
  const existing = document.querySelector('.gw-day');
  if (!anchor) { existing?.remove(); return; }
  const phase = greetingFor().key;
  if (existing && existing.nextElementSibling === anchor && !force) {
    const time = existing.querySelector('[data-gw-day-time]');
    if (time) time.textContent = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date());
    if (existing.dataset.phase !== phase) { existing.dataset.phase = phase; existing.innerHTML = greetingMarkup(); }
    return;
  }
  existing?.remove();
  const section = document.createElement('section');
  section.className = 'gw-day';
  section.dataset.phase = phase;
  section.setAttribute('aria-label', 'Today');
  section.innerHTML = greetingMarkup();
  anchor.before(section);
}

/* Canvas lifecycle --------------------------------------------------------- */
function resize() {
  const { canvas } = ambient;
  if (!canvas) return;
  ambient.ratio = Math.min(MAX_PIXEL_RATIO, globalThis.devicePixelRatio || 1);
  ambient.width = globalThis.innerWidth;
  ambient.height = globalThis.innerHeight;
  canvas.width = Math.round(ambient.width * ambient.ratio);
  canvas.height = Math.round(ambient.height * ambient.ratio);
  ambient.ctx.setTransform(ambient.ratio, 0, 0, ambient.ratio, 0, 0);
  seedSky();
  stage.resize(ambient.width, ambient.height, ambient.ratio);
  if (ambient.still) draw(performance.now());
}

function homePath() {
  return ambient.getPath().split('?')[0].replace(/\/$/, '');
}

/**
 * Picks the background for the page: 'sky' on a home page, 'grid' on every
 * other workspace page, '' when signed out. Returns whether one shows.
 */
function applyShown() {
  // Animation off: inner pages keep the plain background; home keeps a still sky.
  const mode = ambient.role && ambient.canvas ? (HOMES[homePath()] ? 'sky' : motionEnabled() ? 'grid' : '') : '';
  const scene = mode === 'grid' ? sceneFor(homePath(), ambient.role) : '';
  if (mode === ambient.mode && scene === ambient.scene) return Boolean(mode);
  ambient.mode = mode;
  ambient.scene = scene;
  ambient.shown = Boolean(mode);
  const root = document.documentElement;
  root.classList.toggle('gw-ambient-on', ambient.shown);
  if (mode) { root.dataset.ambient = ambient.role; root.dataset.ambientMode = mode; } else { delete root.dataset.ambient; delete root.dataset.ambientMode; }
  if (scene) root.dataset.ambientScene = scene; else delete root.dataset.ambientScene;
  if (ambient.canvas) ambient.canvas.hidden = !mode;
  if (!mode) {
    stop();
    ambient.lit?.classList.remove('gw-lit');
    ambient.lit = null;
    return false;
  }
  readAccent();
  draw(performance.now());
  if (!ambient.still) start();
  return true;
}

/** How much of the window the workspace sidebar (left) and top bar (top) cover. */
function coveredEdges() {
  const height = globalThis.innerHeight || 0;
  const side = [...document.querySelectorAll('aside')].map((element) => element.getBoundingClientRect())
    .find((box) => box.left <= 1 && box.width > 0 && box.width < (globalThis.innerWidth || 0) * 0.4 && box.height > height * 0.5);
  const bar = document.querySelector('.workspace-topbar')?.getBoundingClientRect();
  return [Math.round(side?.right || 0), Math.round(bar && bar.height ? bar.bottom : 0)];
}

/** Keeps the canvas in the layer the person is looking at, and the greeting in place. */
function place() {
  const { canvas } = ambient;
  if (!canvas) return;
  if (!applyShown()) { document.querySelector('.gw-day')?.remove(); return; }
  const layer = [...document.querySelectorAll(LAYERS)].find((element) => !element.hidden && element.getClientRects().length);
  const parent = layer || document.body;
  if (canvas.parentElement !== parent) parent.prepend(canvas);
  if (ambient.mode === 'grid') stage.frame(...coveredEdges());
  renderGreeting();
}

function loop(now) {
  ambient.frame = 0;
  if (!ambient.canvas || !ambient.shown || document.hidden || ambient.still) return;
  if (now - ambient.placed > 1000) { ambient.placed = now; place(); }
  if (now - ambient.last >= FRAME_MS) { ambient.last = now; draw(now); }
  ambient.frame = requestAnimationFrame(loop);
}

function start() {
  if (ambient.frame || ambient.still || !ambient.canvas || !ambient.shown) return;
  ambient.frame = requestAnimationFrame(loop);
}

function stop() {
  if (ambient.frame) cancelAnimationFrame(ambient.frame);
  ambient.frame = 0;
}

/* The soft light under the pointer on cards. */
function lightCard(event) {
  const card = event.target instanceof Element ? event.target.closest(LIT_SELECTOR) : null;
  if (ambient.lit && ambient.lit !== card) ambient.lit.classList.remove('gw-lit');
  ambient.lit = card;
  if (!card) return;
  const box = card.getBoundingClientRect();
  card.style.setProperty('--gw-mx', `${event.clientX - box.left}px`);
  card.style.setProperty('--gw-my', `${event.clientY - box.top}px`);
  card.classList.add('gw-lit');
}

/** Re-reads reduced motion and the Animation switch, then redraws or restarts. */
function refreshMotion() {
  ambient.still = ambient.reduced || !motionEnabled();
  if (!ambient.role) return;
  place();
  if (ambient.still) { stop(); draw(performance.now()); } else start();
}

function listen() {
  if (ambient.listening) return;
  ambient.listening = true;
  const motion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  ambient.reduced = Boolean(motion?.matches);
  ambient.still = ambient.reduced || !motionEnabled();
  motion?.addEventListener?.('change', (event) => { ambient.reduced = event.matches; refreshMotion(); });
  // The Animation switch (Settings, the account menu, the admin header).
  globalThis.addEventListener(MOTION_EVENT, () => refreshMotion());
  globalThis.addEventListener('resize', () => resize(), { passive: true });
  globalThis.addEventListener('pointermove', (event) => {
    if (!ambient.shown || ambient.still || event.pointerType === 'touch') return;
    ambient.pointer = { x: event.clientX, y: event.clientY };
    lightCard(event);
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { ambient.pointer = null; });
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  // A page redraw (or a layer opening or closing) can take the canvas with it;
  // put it back before the next paint so the sky never blinks.
  new MutationObserver((records) => {
    if (ambient.canvas && (!ambient.canvas.isConnected || records.some((record) => record.target === document.body))) place();
  }).observe(document.body, { childList: true, subtree: true });
  // The theme toggle changes data-theme on <html>.
  new MutationObserver(() => { ambient.theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'; readAccent(); if (ambient.still) draw(performance.now()); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  // Still frames (reduced motion) and the greeting's clock move on each minute.
  setInterval(() => { if (!ambient.role) return; if (ambient.still) draw(performance.now()); place(); }, 60_000);
  setInterval(() => { if (ambient.role) refreshWeather(); }, WEATHER_TTL);
  globalThis.addEventListener(WEATHER_EVENT, () => { if (ambient.role) refreshWeather(); });
}

/**
 * Shows the sky for a signed-in member ('client', 'freelancer' or 'admin'),
 * or removes it ('' when signed out, onboarding, or in a view-as session).
 */
export function syncAmbient({ role = '', supabase = null, userId = '', name = '', getPath } = {}) {
  const next = ['client', 'freelancer', 'admin'].includes(role) ? role : '';
  if (getPath) ambient.getPath = getPath;
  setWeatherOwner(userId);
  setMotionOwner(userId);
  if (ambient.listening) ambient.still = ambient.reduced || !motionEnabled();
  // The greeting's name never waits for (or depends on) the weather.
  if (name && name !== ambient.name) { ambient.name = name; document.querySelector('.gw-day')?.remove(); }
  if (next === ambient.role && userId === ambient.userId) { if (next) place(); return; }
  const newUser = userId !== ambient.userId;
  ambient.role = next;
  ambient.supabase = supabase;
  ambient.userId = userId;
  if (!next) {
    applyShown();
    stop();
    ambient.canvas?.remove();
    document.querySelector('.gw-day')?.remove();
    ambient.canvas = null; ambient.ctx = null; ambient.profile = null; ambient.weather = null; ambient.shown = false; ambient.mode = ''; ambient.scene = '';
    ambient.lit?.classList.remove('gw-lit');
    return;
  }
  listen();
  ambient.theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  if (!ambient.canvas) {
    const canvas = document.createElement('canvas');
    canvas.className = 'gw-ambient';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.hidden = true;
    document.body.prepend(canvas);
    ambient.canvas = canvas;
    ambient.ctx = canvas.getContext('2d');
  }
  resize();
  place();
  if (newUser) { ambient.profile = null; ambient.weather = null; refreshWeather(); }
  if (ambient.shown) { if (ambient.still) draw(performance.now()); else start(); }
}
