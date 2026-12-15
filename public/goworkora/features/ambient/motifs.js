// Page backgrounds built from a movement and an icon: "bookmarks falling onto
// shelves", "coins stacking into columns", "locks under a scan line"… Each
// page gets its own pair (scenes.js keeps the table and a test makes sure no
// two pages share one). Icons are thin line drawings centred on 0,0 at size s;
// movements place, move and light them. Same shared style as scenes.js: ink
// for the resting state, gold for the moment that matters.

/* Small helpers ------------------------------------------------------------ */
const TAU = Math.PI * 2;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const rgba = ([r, g, b], alpha) => `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1).toFixed(3)})`;
const easeOut = (t) => 1 - (1 - t) ** 3;
const bounce = (t) => {
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 2 / 2.75) return 7.5625 * (t -= 1.5 / 2.75) * t + 0.75;
  if (t < 2.5 / 2.75) return 7.5625 * (t -= 2.25 / 2.75) * t + 0.9375;
  return 7.5625 * (t -= 2.625 / 2.75) * t + 0.984375;
};

function seeded(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let next = Math.imul(value ^ (value >>> 15), 1 | value);
    next ^= next + Math.imul(next ^ (next >>> 7), 61 | next);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

function roundRect(c, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + radius, y);
  c.arcTo(x + w, y, x + w, y + h, radius);
  c.arcTo(x + w, y + h, x, y + h, radius);
  c.arcTo(x, y + h, x, y, radius);
  c.arcTo(x, y, x + w, y, radius);
  c.closePath();
}
const line = (c, x1, y1, x2, y2) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
const ring = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke(); };
const dot = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
function poly(c, points, close = true) {
  c.beginPath();
  points.forEach(([x, y], index) => c[index ? 'lineTo' : 'moveTo'](x, y));
  if (close) c.closePath();
  c.stroke();
}
/** Strokes the first share (0–1) of a polyline, for lines that draw themselves. */
function partialPath(c, points, share) {
  const lengths = points.slice(1).map(([x, y], index) => Math.hypot(x - points[index][0], y - points[index][1]));
  let remaining = lengths.reduce((sum, length) => sum + length, 0) * share;
  c.beginPath();
  c.moveTo(...points[0]);
  for (let index = 1; index < points.length && remaining > 0; index += 1) {
    const length = lengths[index - 1];
    const part = Math.min(1, remaining / (length || 1));
    const [x0, y0] = points[index - 1], [x1, y1] = points[index];
    c.lineTo(x0 + (x1 - x0) * part, y0 + (y1 - y0) * part);
    remaining -= length;
  }
  c.stroke();
}

function glow(c, x, y, radius, color, alpha) {
  const gradient = c.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, rgba(color, alpha));
  gradient.addColorStop(1, rgba(color, 0));
  c.fillStyle = gradient;
  c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

/* Icons: (context, size, phase) with the stroke and fill already set ------- */
export const GLYPHS = {
  doc(c, s) { roundRect(c, -0.36 * s, -0.48 * s, 0.72 * s, 0.96 * s, 2.5); c.stroke(); [[-0.2, 0.44], [0, 0.44], [0.2, 0.28]].forEach(([y, w]) => line(c, -0.22 * s, y * s, (-0.22 + w) * s, y * s)); },
  coin(c, s) { ring(c, 0, 0, 0.42 * s); ring(c, 0, 0, 0.28 * s); line(c, 0, -0.14 * s, 0, 0.14 * s); },
  bubble(c, s) { roundRect(c, -0.48 * s, -0.34 * s, 0.96 * s, 0.6 * s, 0.2 * s); c.stroke(); poly(c, [[-0.2 * s, 0.26 * s], [-0.3 * s, 0.46 * s], [0, 0.26 * s]], false); },
  card(c, s) { roundRect(c, -0.5 * s, -0.32 * s, s, 0.64 * s, 0.12 * s); c.stroke(); dot(c, -0.3 * s, -0.06 * s, 0.09 * s); line(c, -0.12 * s, -0.1 * s, 0.34 * s, -0.1 * s); line(c, -0.12 * s, 0.08 * s, 0.16 * s, 0.08 * s); },
  pin(c, s) { c.beginPath(); c.arc(0, -0.14 * s, 0.3 * s, Math.PI * 0.8, Math.PI * 2.2); c.lineTo(0, 0.5 * s); c.closePath(); c.stroke(); dot(c, 0, -0.14 * s, 0.1 * s); },
  envelope(c, s) { roundRect(c, -0.48 * s, -0.32 * s, 0.96 * s, 0.64 * s, 2); c.stroke(); poly(c, [[-0.48 * s, -0.3 * s], [0, 0.06 * s], [0.48 * s, -0.3 * s]], false); },
  clock(c, s, t) { ring(c, 0, 0, 0.44 * s); line(c, 0, 0, Math.cos(t * 0.3 - 1.6) * 0.2 * s, Math.sin(t * 0.3 - 1.6) * 0.2 * s); line(c, 0, 0, Math.cos(t * 2 - 1.6) * 0.34 * s, Math.sin(t * 2 - 1.6) * 0.34 * s); },
  shield(c, s) { c.beginPath(); c.moveTo(0, -0.5 * s); c.lineTo(0.42 * s, -0.32 * s); c.lineTo(0.38 * s, 0.06 * s); c.quadraticCurveTo(0.3 * s, 0.36 * s, 0, 0.5 * s); c.quadraticCurveTo(-0.3 * s, 0.36 * s, -0.38 * s, 0.06 * s); c.lineTo(-0.42 * s, -0.32 * s); c.closePath(); c.stroke(); },
  check(c, s) { ring(c, 0, 0, 0.42 * s); poly(c, [[-0.18 * s, 0], [-0.04 * s, 0.15 * s], [0.2 * s, -0.14 * s]], false); },
  person(c, s) { ring(c, 0, -0.2 * s, 0.17 * s); c.beginPath(); c.arc(0, 0.46 * s, 0.36 * s, Math.PI * 1.12, Math.PI * 1.88); c.stroke(); },
  bar(c, s, t) { [-0.36, -0.06, 0.24].forEach((x, index) => { const h = (0.35 + 0.3 * (0.5 + 0.5 * Math.sin(t * 1.4 + index * 1.7))) * s; c.strokeRect(x * s, 0.42 * s - h, 0.16 * s, h); }); },
  bookmark(c, s) { poly(c, [[-0.28 * s, -0.48 * s], [0.28 * s, -0.48 * s], [0.28 * s, 0.48 * s], [0, 0.24 * s], [-0.28 * s, 0.48 * s]]); },
  receipt(c, s) { const points = [[-0.34 * s, -0.48 * s], [0.34 * s, -0.48 * s], [0.34 * s, 0.4 * s]]; for (let i = 0; i <= 6; i += 1) points.push([(0.34 - (0.68 * i) / 6) * s, (i % 2 ? 0.48 : 0.4) * s]); poly(c, points); [-0.24, -0.06, 0.12].forEach((y) => line(c, -0.2 * s, y * s, 0.2 * s, y * s)); },
  key(c, s) { ring(c, -0.24 * s, 0, 0.18 * s); line(c, -0.06 * s, 0, 0.46 * s, 0); line(c, 0.3 * s, 0, 0.3 * s, 0.14 * s); line(c, 0.4 * s, 0, 0.4 * s, 0.12 * s); },
  flag(c, s, t) { line(c, -0.34 * s, 0.5 * s, -0.34 * s, -0.5 * s); c.beginPath(); c.moveTo(-0.34 * s, -0.46 * s); c.quadraticCurveTo(0, (-0.5 + Math.sin(t * 2) * 0.08) * s, 0.4 * s, -0.3 * s); c.quadraticCurveTo(0, (-0.06 + Math.sin(t * 2 + 1) * 0.08) * s, -0.34 * s, -0.1 * s); c.stroke(); },
  gear(c, s, t) { ring(c, 0, 0, 0.3 * s); ring(c, 0, 0, 0.12 * s); for (let i = 0; i < 8; i += 1) { const a = t * 0.5 + (i * TAU) / 8; line(c, Math.cos(a) * 0.3 * s, Math.sin(a) * 0.3 * s, Math.cos(a) * 0.44 * s, Math.sin(a) * 0.44 * s); } },
  bell(c, s, t) { c.save(); c.rotate(Math.sin(t * 3) * 0.12); c.beginPath(); c.moveTo(-0.36 * s, 0.24 * s); c.quadraticCurveTo(-0.34 * s, -0.42 * s, 0, -0.42 * s); c.quadraticCurveTo(0.34 * s, -0.42 * s, 0.36 * s, 0.24 * s); c.stroke(); line(c, -0.44 * s, 0.24 * s, 0.44 * s, 0.24 * s); dot(c, 0, 0.36 * s, 0.07 * s); c.restore(); },
  lock(c, s) { roundRect(c, -0.34 * s, -0.06 * s, 0.68 * s, 0.52 * s, 0.08 * s); c.stroke(); c.beginPath(); c.arc(0, -0.06 * s, 0.22 * s, Math.PI, 0); c.stroke(); dot(c, 0, 0.18 * s, 0.06 * s); },
  diamond(c, s) { poly(c, [[0, -0.5 * s], [0.36 * s, 0], [0, 0.5 * s], [-0.36 * s, 0]]); },
  spark(c, s) { poly(c, [[0, -0.5 * s], [0.12 * s, -0.12 * s], [0.5 * s, 0], [0.12 * s, 0.12 * s], [0, 0.5 * s], [-0.12 * s, 0.12 * s], [-0.5 * s, 0], [-0.12 * s, -0.12 * s]]); },
  eye(c, s, t) { c.beginPath(); c.moveTo(-0.5 * s, 0); c.quadraticCurveTo(0, -0.42 * s, 0.5 * s, 0); c.quadraticCurveTo(0, 0.42 * s, -0.5 * s, 0); c.stroke(); dot(c, Math.sin(t * 0.8) * 0.1 * s, 0, 0.13 * s); },
  magnifier(c, s) { ring(c, -0.08 * s, -0.08 * s, 0.3 * s); line(c, 0.14 * s, 0.14 * s, 0.44 * s, 0.44 * s); },
  briefcase(c, s) { roundRect(c, -0.46 * s, -0.22 * s, 0.92 * s, 0.62 * s, 0.08 * s); c.stroke(); poly(c, [[-0.16 * s, -0.22 * s], [-0.16 * s, -0.38 * s], [0.16 * s, -0.38 * s], [0.16 * s, -0.22 * s]], false); line(c, -0.46 * s, 0.02 * s, 0.46 * s, 0.02 * s); },
  chip(c, s) { roundRect(c, -0.3 * s, -0.3 * s, 0.6 * s, 0.6 * s, 0.06 * s); c.stroke(); c.strokeRect(-0.12 * s, -0.12 * s, 0.24 * s, 0.24 * s); for (const p of [-0.16, 0, 0.16]) { line(c, p * s, -0.3 * s, p * s, -0.44 * s); line(c, p * s, 0.3 * s, p * s, 0.44 * s); line(c, -0.3 * s, p * s, -0.44 * s, p * s); line(c, 0.3 * s, p * s, 0.44 * s, p * s); } },
  sliders(c, s, t) { [-0.3, 0, 0.3].forEach((y, index) => { line(c, -0.44 * s, y * s, 0.44 * s, y * s); dot(c, Math.sin(t * 0.9 + index * 2.1) * 0.3 * s, y * s, 0.09 * s); }); },
  toggle(c, s, t) { roundRect(c, -0.46 * s, -0.22 * s, 0.92 * s, 0.44 * s, 0.22 * s); c.stroke(); dot(c, (Math.sin(t * 1.2) > 0 ? 0.24 : -0.24) * s, 0, 0.14 * s); },
  calendar(c, s) { roundRect(c, -0.44 * s, -0.4 * s, 0.88 * s, 0.84 * s, 0.08 * s); c.stroke(); line(c, -0.44 * s, -0.18 * s, 0.44 * s, -0.18 * s); line(c, -0.22 * s, -0.5 * s, -0.22 * s, -0.32 * s); line(c, 0.22 * s, -0.5 * s, 0.22 * s, -0.32 * s); for (let r = 0; r < 2; r += 1) for (let k = 0; k < 3; k += 1) dot(c, (-0.22 + k * 0.22) * s, (0.02 + r * 0.2) * s, 0.04 * s); },
  seal(c, s, t) { ring(c, 0, 0, 0.44 * s); c.save(); c.rotate(t * 0.4); c.setLineDash([2, 3]); ring(c, 0, 0, 0.32 * s); c.restore(); poly(c, [[-0.14 * s, 0], [-0.03 * s, 0.11 * s], [0.16 * s, -0.1 * s]], false); },
  scale(c, s, t) { const tilt = Math.sin(t * 0.9) * 0.16; line(c, 0, -0.44 * s, 0, 0.44 * s); line(c, -0.2 * s, 0.44 * s, 0.2 * s, 0.44 * s); c.save(); c.translate(0, -0.3 * s); c.rotate(tilt); line(c, -0.44 * s, 0, 0.44 * s, 0); for (const x of [-0.44, 0.44]) { c.beginPath(); c.arc(x * s, 0.18 * s, 0.14 * s, 0, Math.PI); c.stroke(); } c.restore(); },
  lifebuoy(c, s) { ring(c, 0, 0, 0.44 * s); ring(c, 0, 0, 0.2 * s); for (let i = 0; i < 4; i += 1) { const a = Math.PI / 4 + (i * Math.PI) / 2; line(c, Math.cos(a) * 0.2 * s, Math.sin(a) * 0.2 * s, Math.cos(a) * 0.44 * s, Math.sin(a) * 0.44 * s); } },
  idcard(c, s) { roundRect(c, -0.48 * s, -0.32 * s, 0.96 * s, 0.64 * s, 0.08 * s); c.stroke(); ring(c, -0.24 * s, -0.02 * s, 0.13 * s); line(c, 0, -0.1 * s, 0.32 * s, -0.1 * s); line(c, 0, 0.08 * s, 0.24 * s, 0.08 * s); },
  inbox(c, s) { poly(c, [[-0.46 * s, 0], [-0.3 * s, -0.36 * s], [0.3 * s, -0.36 * s], [0.46 * s, 0], [0.46 * s, 0.36 * s], [-0.46 * s, 0.36 * s]]); poly(c, [[-0.46 * s, 0], [-0.16 * s, 0], [-0.1 * s, 0.12 * s], [0.1 * s, 0.12 * s], [0.16 * s, 0], [0.46 * s, 0]], false); },
  crown(c, s) { poly(c, [[-0.44 * s, 0.3 * s], [-0.44 * s, -0.24 * s], [-0.2 * s, 0], [0, -0.36 * s], [0.2 * s, 0], [0.44 * s, -0.24 * s], [0.44 * s, 0.3 * s]]); },
  ticket(c, s) { roundRect(c, -0.48 * s, -0.28 * s, 0.96 * s, 0.56 * s, 0.06 * s); c.stroke(); c.save(); c.setLineDash([2, 3]); line(c, 0.18 * s, -0.28 * s, 0.18 * s, 0.28 * s); c.restore(); line(c, -0.32 * s, -0.06 * s, 0.02 * s, -0.06 * s); line(c, -0.32 * s, 0.1 * s, -0.08 * s, 0.1 * s); },
  feather(c, s) { c.beginPath(); c.moveTo(-0.4 * s, 0.46 * s); c.quadraticCurveTo(-0.3 * s, -0.3 * s, 0.38 * s, -0.46 * s); c.quadraticCurveTo(0.24 * s, 0.2 * s, -0.4 * s, 0.46 * s); c.stroke(); line(c, -0.4 * s, 0.46 * s, 0.16 * s, -0.16 * s); },
  building(c, s) { c.strokeRect(-0.32 * s, -0.46 * s, 0.64 * s, 0.92 * s); for (let r = 0; r < 3; r += 1) for (let k = 0; k < 2; k += 1) c.strokeRect((-0.18 + k * 0.22) * s, (-0.34 + r * 0.22) * s, 0.12 * s, 0.1 * s); c.strokeRect(-0.08 * s, 0.24 * s, 0.16 * s, 0.22 * s); },
  warning(c, s) { poly(c, [[0, -0.46 * s], [0.46 * s, 0.4 * s], [-0.46 * s, 0.4 * s]]); line(c, 0, -0.12 * s, 0, 0.14 * s); dot(c, 0, 0.26 * s, 0.05 * s); },
  bank(c, s) { poly(c, [[-0.48 * s, -0.2 * s], [0, -0.48 * s], [0.48 * s, -0.2 * s]]); [-0.32, -0.11, 0.11, 0.32].forEach((x) => line(c, x * s, -0.12 * s, x * s, 0.3 * s)); line(c, -0.48 * s, 0.38 * s, 0.48 * s, 0.38 * s); },
  database(c, s) { for (const y of [-0.32, 0.32]) { c.beginPath(); c.ellipse(0, y * s, 0.4 * s, 0.12 * s, 0, 0, TAU); c.stroke(); } line(c, -0.4 * s, -0.32 * s, -0.4 * s, 0.32 * s); line(c, 0.4 * s, -0.32 * s, 0.4 * s, 0.32 * s); c.beginPath(); c.ellipse(0, 0, 0.4 * s, 0.12 * s, 0, 0, Math.PI); c.stroke(); },
  creditcard(c, s) { roundRect(c, -0.48 * s, -0.3 * s, 0.96 * s, 0.6 * s, 0.08 * s); c.stroke(); c.save(); c.lineWidth *= 2.4; line(c, -0.48 * s, -0.1 * s, 0.48 * s, -0.1 * s); c.restore(); c.strokeRect(-0.34 * s, 0.06 * s, 0.16 * s, 0.12 * s); },
  dial(c, s, t) { c.beginPath(); c.arc(0, 0.1 * s, 0.44 * s, Math.PI * 0.9, Math.PI * 2.1); c.stroke(); const a = Math.PI * (1.1 + 0.8 * (0.5 + 0.5 * Math.sin(t))); line(c, 0, 0.1 * s, Math.cos(a) * 0.34 * s, 0.1 * s + Math.sin(a) * 0.34 * s); dot(c, 0, 0.1 * s, 0.05 * s); },
  star(c, s) { const points = []; for (let i = 0; i < 10; i += 1) { const a = -Math.PI / 2 + (i * Math.PI) / 5; const r = (i % 2 ? 0.2 : 0.48) * s; points.push([Math.cos(a) * r, Math.sin(a) * r]); } poly(c, points); },
  target(c, s) { ring(c, 0, 0, 0.44 * s); ring(c, 0, 0, 0.28 * s); dot(c, 0, 0, 0.08 * s); },
  globe(c, s) { ring(c, 0, 0, 0.44 * s); c.beginPath(); c.ellipse(0, 0, 0.18 * s, 0.44 * s, 0, 0, TAU); c.stroke(); line(c, -0.44 * s, 0, 0.44 * s, 0); },
};

/** Draws an icon at x,y. */
function stamp(c, glyph, x, y, size, color, alpha, phase = 0, rotation = 0) {
  if (alpha <= 0.004) return;
  c.save();
  c.translate(x, y);
  if (rotation) c.rotate(rotation);
  c.strokeStyle = rgba(color, alpha);
  c.fillStyle = rgba(color, alpha);
  c.lineWidth = 1.3;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  GLYPHS[glyph](c, size, phase);
  c.restore();
}

/* Movements ---------------------------------------------------------------
   Each returns { step(dt), paint(context, now, colors) } for a w × h area.   */
const MOVES = {
  /** Icons float up from the bottom with a gentle sway (sparks, enquiries). */
  rise(w, h, random, glyph) {
    const count = Math.round(clamp((w * h) / 42_000, 10, 26));
    const items = Array.from({ length: count }, () => ({ x: random() * w, y: random() * h, speed: 14 + random() * 20, size: 14 + random() * 10, sway: random() * TAU, lit: random() < 0.22 }));
    return {
      step(dt) { for (const item of items) { item.y -= item.speed * dt; item.sway += dt * 0.8; if (item.y < -30) { item.y = h + 30; item.x = random() * w; item.lit = random() < 0.22; } } },
      paint(c, now, { ink, accent }) {
        for (const item of items) {
          const fade = clamp(Math.min(item.y / (h * 0.25), (h - item.y) / (h * 0.15)), 0, 1);
          const x = item.x + Math.sin(item.sway) * 10;
          if (item.lit) glow(c, x, item.y, item.size, accent, 0.18 * fade);
          stamp(c, glyph, x, item.y, item.size, item.lit ? accent : ink, (item.lit ? 0.7 : 0.3) * fade, now / 1000 + item.sway, Math.sin(item.sway) * 0.15);
        }
      },
    };
  },

  /** Icons drop onto shelves with a bounce, stay a while, then make room (saved items). */
  fall(w, h, random, glyph) {
    const SLOT = 86;
    const shelves = [0.34, 0.62, 0.9].map((share) => share * h);
    const slots = shelves.flatMap((y) => Array.from({ length: Math.max(1, Math.floor((w - 40) / SLOT)) }, (_, index) => ({ x: 40 + SLOT / 2 + index * SLOT, y, item: null })));
    let timer = 0;
    const drop = (slot, settled) => { slot.item = { t: settled ? 1 : 0, stay: settled ? random() * 8 : 7 + random() * 5, fade: 1, lit: random() < 0.25, size: 18 + random() * 6 }; };
    slots.forEach((slot) => { if (random() < 0.45) drop(slot, true); });
    return {
      step(dt) {
        if ((timer -= dt) <= 0) { const free = slots.filter((slot) => !slot.item); if (free.length) drop(free[Math.floor(random() * free.length)], false); timer = 0.5 + random() * 0.6; }
        for (const slot of slots) {
          const item = slot.item; if (!item) continue;
          if (item.t < 1) item.t = Math.min(1, item.t + dt * 0.8);
          else if ((item.stay -= dt) <= 0 && (item.fade -= dt * 0.8) <= 0) slot.item = null;
        }
      },
      paint(c, now, { ink, accent }) {
        c.strokeStyle = rgba(ink, 0.1); c.lineWidth = 1;
        shelves.forEach((y) => line(c, 24, y + 16, w - 24, y + 16));
        for (const slot of slots) {
          const item = slot.item; if (!item) continue;
          const y = slot.y - (1 - bounce(item.t)) * (slot.y + 30);
          if (item.t >= 1 && item.lit) glow(c, slot.x, slot.y, 22, accent, 0.12 * item.fade);
          stamp(c, glyph, slot.x, y, item.size, item.lit ? accent : ink, (item.lit ? 0.75 : 0.32) * item.fade, now / 1000);
        }
      },
    };
  },

  /** Three depths drifting sideways; nearer ones larger and brighter (browsing). */
  drift(w, h, random, glyph) {
    const items = [];
    [[8, 14, 0.18], [14, 19, 0.28], [22, 26, 0.4]].forEach(([speed, size, alpha], depth) => {
      const count = Math.round(clamp((w * h) / (90_000 + depth * 40_000), 4, 12));
      for (let i = 0; i < count; i += 1) items.push({ x: random() * w, y: 20 + random() * (h - 40), speed, size, alpha, bob: random() * TAU, lit: 0 });
    });
    let timer = 0;
    return {
      step(dt) {
        for (const item of items) { item.x += item.speed * dt; item.bob += dt; item.lit = Math.max(0, item.lit - dt * 0.4); if (item.x > w + 30) { item.x = -30; item.y = 20 + random() * (h - 40); } }
        if ((timer -= dt) <= 0) { items[Math.floor(random() * items.length)].lit = 1; timer = 1.2 + random(); }
      },
      paint(c, now, { ink, accent }) {
        for (const item of items) {
          const y = item.y + Math.sin(item.bob) * 4;
          if (item.lit) glow(c, item.x, y, item.size * 1.4, accent, 0.25 * item.lit);
          stamp(c, glyph, item.x, y, item.size, item.lit > 0.3 ? accent : ink, item.alpha + item.lit * 0.4, now / 1000 + item.bob);
        }
      },
    };
  },

  /** Icons on tilted rings around a hub (teams, roles). */
  orbit(w, h, random, glyph) {
    const cx = w > 700 ? w * 0.76 : w / 2, cy = h * 0.52;
    const base = Math.min(w, h) * 0.46;
    const rings = [0.4, 0.68, 0.98].map((share, index) => ({ r: base * share, speed: (index % 2 ? -1 : 1) * (0.16 - index * 0.035), items: Array.from({ length: 3 + index * 2 }, (_, k) => ({ a: (k / (3 + index * 2)) * TAU + random(), lit: random() < 0.25 })) }));
    let spin = 0;
    return {
      step(dt) { spin += dt; },
      paint(c, now, { ink, accent }) {
        c.lineWidth = 1;
        rings.forEach((orbitRing) => { c.strokeStyle = rgba(ink, 0.1); c.beginPath(); c.ellipse(cx, cy, orbitRing.r, orbitRing.r * 0.5, -0.2, 0, TAU); c.stroke(); });
        glow(c, cx, cy, 50, accent, 0.16 + 0.05 * Math.sin(now / 500));
        stamp(c, glyph, cx, cy, 34, accent, 0.8, now / 1000);
        rings.forEach((orbitRing) => orbitRing.items.forEach((item) => {
          const a = item.a + spin * orbitRing.speed;
          const x0 = Math.cos(a) * orbitRing.r, y0 = Math.sin(a) * orbitRing.r * 0.5;
          const x = cx + x0 * Math.cos(-0.2) - y0 * Math.sin(-0.2), y = cy + x0 * Math.sin(-0.2) + y0 * Math.cos(-0.2);
          const depth = 0.55 + 0.45 * (Math.sin(a) + 1) / 2;
          stamp(c, glyph, x, y, 16 * depth + 6, item.lit ? accent : ink, (item.lit ? 0.7 : 0.34) * depth, now / 1000 + item.a);
        }));
      },
    };
  },

  /** Lanes of icons travelling left to right with a trail (transfers, deliveries). */
  stream(w, h, random, glyph) {
    const laneCount = Math.max(3, Math.min(7, Math.floor(h / 110)));
    const lanes = Array.from({ length: laneCount }, (_, index) => ({ y: ((index + 0.5) / laneCount) * h, speed: 40 + random() * 40, items: [], timer: random() * 2 }));
    lanes.forEach((lane) => { for (let x = random() * 200; x < w; x += 220 + random() * 220) lane.items.push({ x, lit: random() < 0.3 }); });
    return {
      step(dt) {
        for (const lane of lanes) {
          lane.items.forEach((item) => { item.x += lane.speed * dt; });
          lane.items = lane.items.filter((item) => item.x < w + 40);
          if ((lane.timer -= dt) <= 0) { lane.items.push({ x: -30, lit: random() < 0.3 }); lane.timer = 3 + random() * 3; }
        }
      },
      paint(c, now, { ink, accent }) {
        for (const lane of lanes) {
          c.strokeStyle = rgba(ink, 0.07); c.setLineDash([2, 8]); c.lineWidth = 1; line(c, 0, lane.y, w, lane.y); c.setLineDash([]);
          for (const item of lane.items) {
            const color = item.lit ? accent : ink;
            const trail = c.createLinearGradient(item.x - 90, 0, item.x - 12, 0);
            trail.addColorStop(0, rgba(color, 0)); trail.addColorStop(1, rgba(color, item.lit ? 0.5 : 0.22));
            c.strokeStyle = trail; c.lineWidth = 1.4; line(c, item.x - 90, lane.y, item.x - 14, lane.y);
            stamp(c, glyph, item.x, lane.y, 20, color, item.lit ? 0.8 : 0.36, now / 1000);
          }
        }
      },
    };
  },

  /** Columns that grow as icons drop on top; full columns flash and start over (growth). */
  stack(w, h, random, glyph) {
    const STEP = 22, COL = 64;
    const columns = Array.from({ length: Math.max(3, Math.floor((w - 40) / COL)) }, (_, index) => ({ x: 40 + COL / 2 + index * COL, count: Math.floor(random() * 6), max: 5 + Math.floor(random() * Math.min(12, (h - 60) / STEP - 2)), drop: null, flash: 0, timer: random() * 3 }));
    return {
      step(dt) {
        for (const column of columns) {
          column.flash = Math.max(0, column.flash - dt * 0.7);
          if (column.drop) { column.drop.t += dt * 1.3; if (column.drop.t >= 1) { column.drop = null; column.count += 1; if (column.count >= column.max) column.flash = 1; } }
          else if (column.flash === 0 && column.count >= column.max) { column.count = 0; column.max = 5 + Math.floor(random() * 8); }
          else if ((column.timer -= dt) <= 0) { column.drop = { t: 0 }; column.timer = 0.9 + random() * 2.2; }
        }
      },
      paint(c, now, { ink, accent }) {
        c.strokeStyle = rgba(ink, 0.12); c.lineWidth = 1; line(c, 20, h - 18, w - 20, h - 18);
        for (const column of columns) {
          const top = column.count >= column.max && column.flash > 0;
          for (let i = 0; i < column.count; i += 1) stamp(c, glyph, column.x, h - 30 - i * STEP, 18, top || i === column.count - 1 ? accent : ink, top ? 0.4 + column.flash * 0.5 : i === column.count - 1 ? 0.6 : 0.28, now / 1000 + i);
          if (column.drop) { const target = h - 30 - column.count * STEP; stamp(c, glyph, column.x, -20 + (target + 20) * easeOut(column.drop.t), 18, accent, 0.7, now / 1000); }
          if (top) glow(c, column.x, h - 30 - (column.count * STEP) / 2, 60, accent, 0.16 * column.flash);
        }
      },
    };
  },

  /** A grid of icons with a scan line passing; each lights up and gets a tick (checks, audits). */
  scan(w, h, random, glyph) {
    const GAP = 84;
    const cells = [];
    for (let x = GAP / 2; x < w; x += GAP) for (let y = GAP / 2; y < h; y += GAP) if (random() < 0.55) cells.push({ x: x + (random() - 0.5) * 18, y: y + (random() - 0.5) * 18, lit: 0, ok: 0 });
    let position = random() * w;
    return {
      step(dt) {
        const previous = position;
        position += dt * w / 7;
        if (position > w + 60) position = -60;
        for (const cell of cells) {
          if (cell.x > previous && cell.x <= position) { cell.lit = 1; cell.ok = 2.4; }
          cell.lit = Math.max(0, cell.lit - dt * 0.9); cell.ok = Math.max(0, cell.ok - dt);
        }
      },
      paint(c, now, { ink, accent }) {
        const band = c.createLinearGradient(position - 80, 0, position, 0);
        band.addColorStop(0, rgba(accent, 0)); band.addColorStop(1, rgba(accent, 0.1));
        c.fillStyle = band; c.fillRect(position - 80, 0, 80, h);
        c.strokeStyle = rgba(accent, 0.45); c.lineWidth = 1; line(c, position, 0, position, h);
        for (const cell of cells) {
          stamp(c, glyph, cell.x, cell.y, 20, cell.lit > 0.2 ? accent : ink, 0.26 + cell.lit * 0.55, now / 1000);
          if (cell.ok > 0) { c.strokeStyle = rgba(accent, Math.min(1, cell.ok) * 0.8); c.lineWidth = 1.4; poly(c, [[cell.x + 10, cell.y - 12], [cell.x + 13, cell.y - 9], [cell.x + 19, cell.y - 16]], false); }
        }
      },
    };
  },

  /** A sparse grid where one icon at a time pulses with a ripple (alerts, switches). */
  pulse(w, h, random, glyph) {
    const GAP = 96;
    const cells = [];
    for (let x = GAP / 2; x < w; x += GAP) for (let y = GAP / 2; y < h; y += GAP) if (random() < 0.5) cells.push({ x, y, beat: 0 });
    let timer = 0;
    return {
      step(dt) {
        cells.forEach((cell) => { cell.beat = Math.max(0, cell.beat - dt * 0.6); });
        if ((timer -= dt) <= 0 && cells.length) { cells[Math.floor(random() * cells.length)].beat = 1; timer = 0.35 + random() * 0.5; }
      },
      paint(c, now, { ink, accent }) {
        for (const cell of cells) {
          const scale = 1 + cell.beat * 0.25;
          if (cell.beat > 0) { c.strokeStyle = rgba(accent, cell.beat * 0.45); c.lineWidth = 1; ring(c, cell.x, cell.y, 14 + (1 - cell.beat) * 34); glow(c, cell.x, cell.y, 30, accent, cell.beat * 0.18); }
          stamp(c, glyph, cell.x, cell.y, 20 * scale, cell.beat > 0.3 ? accent : ink, 0.24 + cell.beat * 0.6, now / 1000 + cell.x);
        }
      },
    };
  },

  /** A branching chart that grows from a root, with a pulse running down it (organisations). */
  tree(w, h, random, glyph) {
    let nodes = [], edges = [], grown = 0, hold = 0, pulse = 0, fade = 1;
    const build = () => {
      nodes = [{ x: w * 0.5, y: 34, depth: 0 }]; edges = [];
      const levels = 3;  // three tiers below the root keeps the chart airy
      let frontier = [nodes[0]];
      for (let depth = 1; depth <= levels; depth += 1) {
        const next = [];
        frontier.forEach((parent) => { const kids = depth === 1 ? 3 : depth === 2 ? 2 : random() < 0.6 ? 1 : 2; for (let k = 0; k < kids; k += 1) { const node = { x: 0, y: 34 + depth * ((h - 70) / levels), depth, parent }; next.push(node); nodes.push(node); edges.push([parent, node]); } });
        next.forEach((node, index) => { node.x = ((index + 0.5) / next.length) * w; });
        frontier = next;
      }
      grown = 0; hold = 0; fade = 1;
    };
    build();
    const levels = () => Math.max(...nodes.map((node) => node.depth));
    grown = levels() + 1;
    return {
      step(dt) {
        pulse = (pulse + dt * 0.6) % (levels() + 1);
        if (grown < levels() + 1) grown += dt * 0.7;
        else if ((hold += dt) > 6 && (fade -= dt * 0.8) <= 0) build();
      },
      paint(c, now, { ink, accent }) {
        c.lineWidth = 1;
        for (const [parent, child] of edges) {
          const share = clamp(grown - parent.depth, 0, 1);
          if (!share) continue;
          const midY = (parent.y + child.y) / 2;
          const near = Math.abs(pulse - child.depth + 0.5) < 0.5;
          c.strokeStyle = rgba(near ? accent : ink, (near ? 0.5 : 0.18) * fade);
          partialPath(c, [[parent.x, parent.y + 14], [parent.x, midY], [child.x, midY], [child.x, child.y - 14]], share);
        }
        for (const node of nodes) {
          const show = clamp(grown - node.depth, 0, 1);
          stamp(c, glyph, node.x, node.y, node.depth ? 20 : 28, node.depth === 0 || Math.abs(pulse - node.depth) < 0.4 ? accent : ink, (node.depth ? 0.34 : 0.7) * show * fade + (Math.abs(pulse - node.depth) < 0.4 ? 0.3 * show * fade : 0), now / 1000);
        }
      },
    };
  },

  /** Ledger rows scrolling upwards, each with an icon, text bars and an amount (histories). */
  ticker(w, h, random, glyph) {
    const ROW = 46;
    const make = () => ({ text: 0.3 + random() * 0.4, amount: 0.3 + random() * 0.7, plus: random() < 0.55 });
    const rows = Array.from({ length: Math.ceil(h / ROW) + 2 }, make);
    let offset = 0;
    const left = Math.max(24, w * 0.08), width = Math.min(w - left * 2, 900);
    return {
      step(dt) { offset += dt * 16; while (offset >= ROW) { offset -= ROW; rows.shift(); rows.push(make()); } },
      paint(c, now, { ink, accent }) {
        rows.forEach((row, index) => {
          const y = index * ROW - offset + ROW / 2;
          const fade = clamp(Math.min(y / 90, (h - y) / 90), 0, 1);
          if (fade <= 0) return;
          c.strokeStyle = rgba(ink, 0.06 * fade); c.lineWidth = 1; line(c, left, y + ROW / 2, left + width, y + ROW / 2);
          stamp(c, glyph, left + 16, y, 18, row.plus ? accent : ink, (row.plus ? 0.6 : 0.32) * fade, now / 1000 + index);
          c.fillStyle = rgba(ink, 0.16 * fade); c.fillRect(left + 42, y - 6, width * row.text * 0.5, 4); c.fillRect(left + 42, y + 3, width * row.text * 0.3, 3);
          c.fillStyle = rgba(row.plus ? accent : ink, (row.plus ? 0.45 : 0.18) * fade);
          c.fillRect(left + width - 20 - 90 * row.amount, y - 3, 90 * row.amount, 5);
        });
      },
    };
  },

  /** Icons flying along arcs from the left to the right, landing with a burst (sending). */
  arc(w, h, random, glyph) {
    let flights = [], timer = 0, bursts = [];
    const launch = (settled) => ({ from: [w * 0.06, 40 + random() * (h - 80)], to: [w * 0.94, 40 + random() * (h - 80)], lift: 80 + random() * 140, t: settled ? random() : 0, speed: 0.22 + random() * 0.14, lit: random() < 0.4 });
    for (let i = 0; i < 10; i += 1) flights.push(launch(true));
    const at = (flight, t) => { const mx = (flight.from[0] + flight.to[0]) / 2, my = Math.min(flight.from[1], flight.to[1]) - flight.lift; const u = 1 - t; return [u * u * flight.from[0] + 2 * u * t * mx + t * t * flight.to[0], u * u * flight.from[1] + 2 * u * t * my + t * t * flight.to[1]]; };
    return {
      step(dt) {
        flights.forEach((flight) => { flight.t += dt * flight.speed; });
        flights = flights.filter((flight) => { if (flight.t < 1) return true; bursts.push({ x: flight.to[0], y: flight.to[1], age: 0 }); return false; });
        bursts = bursts.filter((burst) => (burst.age += dt) < 1);
        if ((timer -= dt) <= 0) { flights.push(launch(false)); timer = 0.4 + random() * 0.45; }
      },
      paint(c, now, { ink, accent }) {
        for (const flight of flights) {
          const color = flight.lit ? accent : ink;
          c.strokeStyle = rgba(color, 0.12); c.setLineDash([2, 6]); c.lineWidth = 1;
          c.beginPath(); for (let i = 0; i <= 20; i += 1) { const [x, y] = at(flight, (i / 20) * flight.t); c[i ? 'lineTo' : 'moveTo'](x, y); } c.stroke(); c.setLineDash([]);
          const [x, y] = at(flight, flight.t); const [nx, ny] = at(flight, Math.min(1, flight.t + 0.01));
          stamp(c, glyph, x, y, 22, color, flight.lit ? 0.85 : 0.48, now / 1000, Math.atan2(ny - y, nx - x) * 0.25);
        }
        for (const burst of bursts) { c.strokeStyle = rgba(accent, 0.5 * (1 - burst.age)); c.lineWidth = 1; ring(c, burst.x, burst.y, 8 + burst.age * 30); glow(c, burst.x, burst.y, 24, accent, 0.25 * (1 - burst.age)); }
      },
    };
  },

  /** Gauge rings with ticks turning at different speeds and a progress arc (time, systems). */
  spin(w, h, random, glyph) {
    const cx = w > 700 ? w * 0.78 : w / 2, cy = h * 0.55, base = Math.min(w, h) * 0.42;
    const rings = [0.45, 0.72, 1].map((share, index) => ({ r: base * share, speed: (index % 2 ? -1 : 1) * (0.08 + index * 0.05), ticks: 24 + index * 24, icons: 2 + index * 2 }));
    let turn = random() * 10, progress = 0;
    return {
      step(dt) { turn += dt; progress = (progress + dt * 0.12) % 1; },
      paint(c, now, { ink, accent }) {
        rings.forEach((gauge, index) => {
          const a0 = turn * gauge.speed;
          c.strokeStyle = rgba(ink, 0.1); c.lineWidth = 1; ring(c, cx, cy, gauge.r);
          for (let k = 0; k < gauge.ticks; k += 1) { const a = a0 + (k / gauge.ticks) * TAU; const long = k % 6 === 0; c.strokeStyle = rgba(ink, long ? 0.22 : 0.1); line(c, cx + Math.cos(a) * gauge.r, cy + Math.sin(a) * gauge.r, cx + Math.cos(a) * (gauge.r - (long ? 10 : 5)), cy + Math.sin(a) * (gauge.r - (long ? 10 : 5))); }
          for (let k = 0; k < gauge.icons; k += 1) { const a = a0 * 1.4 + (k / gauge.icons) * TAU; stamp(c, glyph, cx + Math.cos(a) * gauge.r, cy + Math.sin(a) * gauge.r, 16 + index * 2, k === 0 ? accent : ink, k === 0 ? 0.7 : 0.32, now / 1000 + k); }
        });
        c.strokeStyle = rgba(accent, 0.55); c.lineWidth = 2;
        c.beginPath(); c.arc(cx, cy, rings[1].r + 8, -Math.PI / 2, -Math.PI / 2 + progress * TAU); c.stroke();
        stamp(c, glyph, cx, cy, 34, accent, 0.75, now / 1000);
      },
    };
  },

  /** Diagonal streams of icons sliding down, heads bright and tails fading (feeds). */
  cascade(w, h, random, glyph) {
    const SPACING = 34;
    const columns = Array.from({ length: Math.max(4, Math.floor(w / 110)) }, (_, index) => ({ x: (index + 0.5) * (w / Math.max(4, Math.floor(w / 110))), y: random() * (h + 300), speed: 26 + random() * 30, length: 3 + Math.floor(random() * 4) }));
    return {
      step(dt) { for (const column of columns) { column.y += column.speed * dt; if (column.y - column.length * SPACING > h + 40) { column.y = -20; column.speed = 26 + random() * 30; } } },
      paint(c, now, { ink, accent }) {
        for (const column of columns) {
          for (let i = 0; i < column.length; i += 1) {
            const y = column.y - i * SPACING;
            const x = column.x + (y - h / 2) * 0.18;
            stamp(c, glyph, x, y, 16, i === 0 ? accent : ink, i === 0 ? 0.75 : 0.32 * (1 - i / column.length), now / 1000 + i);
          }
          glow(c, column.x + (column.y - h / 2) * 0.18, column.y, 16, accent, 0.2);
        }
      },
    };
  },

  /** Icons drawn in from the edges to a target that pulses as each arrives (requests, approvals). */
  converge(w, h, random, glyph) {
    const cx = w > 700 ? w * 0.74 : w / 2, cy = h * 0.5;
    let items = [], timer = 0, beat = 0, count = 0;
    // Arrivals start on the visible edges, so the whole journey can be seen.
    const edge = () => { const side = Math.floor(random() * 4), u = random(); return side === 0 ? [u * w, 10] : side === 1 ? [w - 10, u * h] : side === 2 ? [u * w, h - 10] : [10, u * h]; };
    const spawn = (settled) => { const [x0, y0] = edge(); return { x0, y0, t: settled ? random() * 0.9 : 0, speed: 0.16 + random() * 0.14, lit: random() < 0.3 }; };
    for (let i = 0; i < 16; i += 1) items.push(spawn(true));
    return {
      step(dt) {
        items.forEach((item) => { item.t += dt * item.speed; });
        items = items.filter((item) => { if (item.t < 1) return true; beat = 1; count = (count + 1) % 12; return false; });
        beat = Math.max(0, beat - dt * 1.2);
        if ((timer -= dt) <= 0) { items.push(spawn(false)); timer = 0.35 + random() * 0.35; }
      },
      paint(c, now, { ink, accent }) {
        c.lineWidth = 1;
        [36, 64, 96].forEach((r, index) => { c.strokeStyle = rgba(ink, 0.1 - index * 0.02); ring(c, cx, cy, r); });
        c.strokeStyle = rgba(accent, 0.5); c.lineWidth = 2; c.beginPath(); c.arc(cx, cy, 46, -Math.PI / 2, -Math.PI / 2 + (count / 12) * TAU); c.stroke();
        glow(c, cx, cy, 60, accent, 0.14 + beat * 0.2);
        if (beat) { c.strokeStyle = rgba(accent, beat * 0.5); c.lineWidth = 1; ring(c, cx, cy, 30 + (1 - beat) * 50); }
        stamp(c, glyph, cx, cy, 30, accent, 0.8, now / 1000);
        for (const item of items) {
          const t = easeOut(item.t);
          const x = item.x0 + (cx - item.x0) * t, y = item.y0 + (cy - item.y0) * t;
          c.strokeStyle = rgba(item.lit ? accent : ink, 0.08 * (1 - t)); c.lineWidth = 1; line(c, x, y, x + (cx - x) * 0.25, y + (cy - y) * 0.25);
          stamp(c, glyph, x, y, 22 - t * 8, item.lit ? accent : ink, (item.lit ? 0.75 : 0.42) * clamp(item.t * 4, 0, 1), now / 1000);
        }
      },
    };
  },
};

export const MOVEMENTS = Object.keys(MOVES);

/** A scene for a movement and an icon, e.g. motifScene('fall', 'bookmark'). */
export function motifScene(movement, glyph, seed = 1) {
  let engine = null;
  return {
    resize(width, height) {
      engine = MOVES[movement](width, height, seeded(seed), glyph);
      // Settle it, so the first frame (and the reduced-motion still) looks lived in.
      for (let i = 0; i < 30; i += 1) engine.step(0.1);
    },
    draw(context, now, dt, colors) {
      if (!engine) return;
      if (dt) engine.step(dt);
      engine.paint(context, now, colors);
    },
  };
}
