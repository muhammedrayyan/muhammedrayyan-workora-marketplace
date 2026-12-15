// The time of day and the weather, as plain data for the signed-in sky
// (ambient.js draws it). Everything here is pure so it can be tested: the
// local clock of the person's computer decides the greeting and the light;
// sunrise and sunset come from the weather when we have it, else 6:30 / 18:30.

const MINUTE = 60_000;

/** "Good morning" … by the hour on this computer's clock. */
export function greetingFor(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return { key: 'morning', text: 'Good morning' };
  if (hour >= 12 && hour < 17) return { key: 'afternoon', text: 'Good afternoon' };
  if (hour >= 17 && hour < 22) return { key: 'evening', text: 'Good evening' };
  return { key: 'night', text: hour >= 22 ? 'Good evening' : 'Working late' };
}

/**
 * Today's sunrise and sunset as Dates. The weather's times count only when its
 * place keeps the same clock as this computer (same UTC offset); otherwise the
 * day follows this computer with a gentle 6:30 / 18:30 default.
 */
export function sunTimes(date = new Date(), weather = null) {
  const at = (hours, minutes) => { const value = new Date(date); value.setHours(hours, minutes, 0, 0); return value; };
  const sameClock = weather && Number.isFinite(Number(weather.utcOffset)) && Number(weather.utcOffset) === -date.getTimezoneOffset() * 60;
  const parse = (value) => { const parsed = sameClock && value ? new Date(value) : null; return parsed && !Number.isNaN(parsed.getTime()) && parsed.toDateString() === date.toDateString() ? parsed : null; };
  return { sunrise: parse(weather?.sunrise) || at(6, 30), sunset: parse(weather?.sunset) || at(18, 30) };
}

/**
 * Where the sun (or moon) is: progress 0 at sunrise → 1 at sunset for the sun,
 * and 0 at sunset → 1 at the next sunrise for the moon. `light` is 0 at night,
 * 1 at noon, and eases through dawn and dusk.
 */
export function skyClock(date = new Date(), weather = null) {
  const { sunrise, sunset } = sunTimes(date, weather);
  const now = date.getTime();
  const day = sunset - sunrise;
  const up = now >= sunrise && now <= sunset;
  const sun = (now - sunrise) / day;
  // Night runs from sunset to the next sunrise (or from the previous sunset to sunrise).
  const night = 24 * 60 * MINUTE - day;
  const sinceSet = now > sunset ? now - sunset : now + (24 * 60 * MINUTE) - sunset;
  const moon = Math.min(1, Math.max(0, sinceSet / night));
  const twilight = 50 * MINUTE;
  const edge = Math.min(Math.abs(now - sunrise), Math.abs(now - sunset));
  const light = up ? Math.min(1, Math.sin(Math.PI * sun) * 1.6) : Math.max(0, 1 - edge / twilight) * 0.25;
  return { up, sun: Math.min(1, Math.max(0, sun)), moon, light: Math.max(0, light), sunrise, sunset, minutesToSunset: (sunset - now) / MINUTE, minutesFromSunrise: (now - sunrise) / MINUTE };
}

const hex = (value) => [1, 3, 5].map((index) => parseInt(value.slice(index, index + 2), 16));
const mix = (a, b, t) => a.map((channel, index) => Math.round(channel + (b[index] - channel) * t));

// Sky colours, top → middle → horizon, for each moment of the day. Dark pages
// keep deep, muted skies so light text stays readable; light pages get pale ones.
const PALETTES = {
  dark: {
    night: ['#070a16', '#0c1124', '#141a33'],
    dawn: ['#0e1430', '#3a2d4f', '#b8674a'],
    morning: ['#0d1a33', '#163156', '#3d6a8f'],
    noon: ['#0c1d38', '#16365f', '#2f5f8c'],
    golden: ['#141a33', '#4a3350', '#c8743f'],
    dusk: ['#0b0f22', '#2a1f3f', '#7a4256'],
  },
  light: {
    night: ['#d9dfee', '#e4e7f2', '#eef0f6'],
    dawn: ['#e4e3f1', '#f6dfd6', '#fbd2b6'],
    morning: ['#d8e9f8', '#e8f2fb', '#f7f4ec'],
    noon: ['#cfe5f7', '#e3f0fb', '#f5f3ec'],
    golden: ['#e7e2ef', '#f8e3d0', '#fbcf9e'],
    dusk: ['#dcd9ea', '#eadcea', '#f3d7d6'],
  },
};

/** The sky's three colours right now, blended between the nearest moments. */
export function skyPalette(date = new Date(), weather = null, theme = 'dark') {
  const clock = skyClock(date, weather);
  const set = PALETTES[theme === 'light' ? 'light' : 'dark'];
  const { minutesFromSunrise: rise, minutesToSunset: set_ } = clock;
  // Keyframes in minutes around sunrise and sunset.
  let from = 'night', to = 'night', t = 0;
  if (rise >= -70 && rise < 0) { from = 'night'; to = 'dawn'; t = (rise + 70) / 70; }
  else if (rise >= 0 && rise < 120) { from = 'dawn'; to = 'morning'; t = rise / 120; }
  else if (clock.up && set_ > 150) {
    const noonish = clock.sun < 0.5 ? clock.sun / 0.5 : 1;
    from = 'morning'; to = 'noon'; t = Math.min(1, noonish);
  } else if (set_ <= 150 && set_ > 0) { from = 'noon'; to = 'golden'; t = 1 - set_ / 150; }
  else if (set_ <= 0 && set_ > -80) { from = 'golden'; to = 'dusk'; t = -set_ / 80; }
  else if (set_ <= -80 && set_ > -150) { from = 'dusk'; to = 'night'; t = (-set_ - 80) / 70; }
  const ease = t * t * (3 - 2 * t);
  return set[from].map((colour, index) => mix(hex(colour), hex(set[to][index]), ease));
}

// WMO weather codes (Open-Meteo) → what to say and what to draw.
const CONDITIONS = [
  [[0], 'Clear', 'clear'], [[1], 'Mostly clear', 'clear'], [[2], 'Partly cloudy', 'cloudy'], [[3], 'Overcast', 'overcast'],
  [[45, 48], 'Fog', 'fog'], [[51, 53, 55, 56, 57], 'Drizzle', 'rain'], [[61, 63, 66], 'Rain', 'rain'], [[65, 67], 'Heavy rain', 'rain'],
  [[71, 73, 77], 'Snow', 'snow'], [[75], 'Heavy snow', 'snow'], [[80, 81], 'Showers', 'rain'], [[82], 'Heavy showers', 'rain'],
  [[85, 86], 'Snow showers', 'snow'], [[95], 'Thunderstorm', 'storm'], [[96, 99], 'Thunderstorm with hail', 'storm'],
];

export function weatherKind(code) {
  const match = CONDITIONS.find(([codes]) => codes.includes(Number(code)));
  return match ? { label: match[1], scene: match[2] } : { label: '', scene: 'clear' };
}

/** A place to ask the weather for: the profile's city, else the city in the time zone name. */
export function placeFor(profile = {}, timeZone = '') {
  const city = String(profile?.city || '').trim();
  if (city) return { name: city, country: String(profile?.country_code || '').trim().toUpperCase() };
  const zone = String(timeZone || '').split('/').pop() || '';
  // "America/New_York" → "New York"; skip zones that aren't cities ("UTC", "GMT+2").
  if (!zone || /^(UTC|GMT|Etc|Universal|Zulu)/i.test(zone) || !String(timeZone).includes('/')) return null;
  return { name: zone.replace(/_/g, ' '), country: '' };
}

/** Fahrenheit for US accounts and US English computers, Celsius elsewhere. */
export function usesFahrenheit(profile = {}, locale = '') {
  const country = String(profile?.country_code || '').toUpperCase();
  return country ? country === 'US' : /^en-US$/i.test(locale);
}

/** The weather line: "Auckland · 18° · Partly cloudy". */
export function weatherLine(weather) {
  if (!weather || !Number.isFinite(Number(weather.temperature))) return '';
  const { label } = weatherKind(weather.code);
  return [weather.place, `${Math.round(Number(weather.temperature))}°`, label].filter(Boolean).join(' · ');
}
