// The workspace background on every page except the home pages. Every page
// has its own scene (PAGE_SCENES below), drawn in one shared style: a faint
// dot grid, dim shapes with gold accents, a page-colour overlay that is
// strongest in the middle (where the content is) and dots that light up near
// the pointer. Moving to another page crossfades between the two scenes.
//
// The main pages have scenes written for them here:
//   circuit   the settings hub                gold pulses tracing a circuit board
//   effort    proposals                       draft pages being written, ticked, sent
//   work      contracts                       cards moving To do → Doing → Done
//   money     payments                        coins: client → escrow → freelancer
//   signal    messages                        chat bubbles typing and delivering
//   match     find work                       a drifting network that pairs up
//   insight   reports                         a live chart, bars and a scanner
//   ai        Hire with AI                    layered thinking waves
//   radar     admin overview                  a radar sweep picking up blips
// Every other page pairs a movement with an icon from motifs.js, such as
// "fall:bookmark" for saved talent or "stack:coin" for earnings.
//
// ambient.js owns the canvas, the frame loop, the theme and the pointer; this
// file only draws. Every scene takes dt = 0 when motion is reduced, which
// gives a calm still frame.

import { GLYPHS, MOVEMENTS, motifScene } from './motifs.js?v=motifs-20261209c';

const GAP = 34;               // grid spacing in CSS pixels
const POINTER_RADIUS = 170;
const FADE_MS = 450;           // crossfade between two pages' scenes

/* Shared helpers ----------------------------------------------------------- */
function seeded(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let next = Math.imul(value ^ (value >>> 15), 1 | value);
    next ^= next + Math.imul(next ^ (next >>> 7), 61 | next);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

function parseColor(value, fallback) {
  const text = String(value || '').trim();
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const digits = hex[1].length === 3 ? hex[1].replace(/./g, '$&$&') : hex[1];
    return [0, 2, 4].map((index) => parseInt(digits.slice(index, index + 2), 16));
  }
  const rgb = text.match(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
  return rgb ? rgb.slice(1, 4).map(Number) : fallback;
}

const rgba = ([r, g, b], alpha) => `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

function roundRect(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + width, y, x + width, y + height, r);
  context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r);
  context.arcTo(x, y, x + width, y, r);
  context.closePath();
}

function glow(context, x, y, radius, color, alpha) {
  const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, rgba(color, alpha));
  gradient.addColorStop(1, rgba(color, 0));
  context.fillStyle = gradient;
  context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function tick(context, x, y, size, color, alpha) {
  context.strokeStyle = rgba(color, alpha);
  context.lineWidth = 1.6;
  context.lineCap = 'round';
  context.beginPath();
  context.moveTo(x - size * 0.5, y);
  context.lineTo(x - size * 0.1, y + size * 0.4);
  context.lineTo(x + size * 0.55, y - size * 0.4);
  context.stroke();
}

/* circuit: gold pulses tracing the grid ------------------------------------ */
function circuitScene() {
  const TRAIL = 150;
  const RING_MS = 900;
  let random = seeded(34);
  let width = 0, height = 0, cols = 0, rows = 0, pulses = [], rings = [], clock = 0;

  function spawn(pulse = {}) {
    const horizontal = random() < 0.6;
    const direction = random() < 0.5 ? -1 : 1;
    pulse.col = Math.floor(random() * (cols + 1));
    pulse.row = Math.floor(random() * (rows + 1));
    pulse.dx = horizontal ? direction : 0;
    pulse.dy = horizontal ? 0 : direction;
    pulse.x = pulse.col * GAP;
    pulse.y = pulse.row * GAP;
    pulse.speed = 70 + random() * 90;
    pulse.life = 0;
    pulse.span = 3.5 + random() * 5;
    pulse.path = [[pulse.x, pulse.y]];
    return pulse;
  }

  function step(pulse, seconds, ring = true) {
    let travel = pulse.speed * seconds;
    pulse.life += seconds;
    while (travel > 0) {
      const nextX = (pulse.col + pulse.dx) * GAP;
      const nextY = (pulse.row + pulse.dy) * GAP;
      const left = Math.abs(nextX - pulse.x) + Math.abs(nextY - pulse.y);
      if (travel < left) { pulse.x += pulse.dx * travel; pulse.y += pulse.dy * travel; break; }
      travel -= left;
      pulse.col += pulse.dx; pulse.row += pulse.dy;
      pulse.x = nextX; pulse.y = nextY;
      if (random() < 0.16) {
        // Turn a corner, like a trace on a board.
        const turn = random() < 0.5 ? -1 : 1;
        [pulse.dx, pulse.dy] = pulse.dx ? [0, turn] : [turn, 0];
        if (ring) rings.push({ x: pulse.x, y: pulse.y, born: clock });
      }
      pulse.path.push([pulse.x, pulse.y]);
      if (pulse.path.length > 12) pulse.path.shift();
    }
    const outside = pulse.x < -GAP || pulse.y < -GAP || pulse.x > width + GAP || pulse.y > height + GAP;
    if (outside || pulse.life > pulse.span) spawn(pulse);
  }

  function drawPulse(context, pulse, accent, strength) {
    const points = [...pulse.path, [pulse.x, pulse.y]];
    const alpha = strength * clamp(Math.min(pulse.life / 0.6, (pulse.span - pulse.life) / 0.8), 0, 1);
    if (alpha <= 0) return;
    let remaining = TRAIL;
    let [headX, headY] = points[points.length - 1];
    context.lineCap = 'round';
    context.lineWidth = 1.4;
    for (let index = points.length - 2; index >= 0 && remaining > 0; index -= 1) {
      const [x, y] = points[index];
      const length = Math.abs(headX - x) + Math.abs(headY - y);
      const used = Math.min(length, remaining);
      const tailX = headX + (x - headX) * (length ? used / length : 0);
      const tailY = headY + (y - headY) * (length ? used / length : 0);
      const gradient = context.createLinearGradient(headX, headY, tailX, tailY);
      gradient.addColorStop(0, rgba(accent, alpha * (1 - (TRAIL - remaining) / TRAIL)));
      gradient.addColorStop(1, rgba(accent, alpha * (1 - (TRAIL - remaining + used) / TRAIL)));
      context.strokeStyle = gradient;
      context.beginPath(); context.moveTo(headX, headY); context.lineTo(tailX, tailY); context.stroke();
      remaining -= used;
      headX = tailX; headY = tailY;
    }
    glow(context, pulse.x, pulse.y, 9, accent, alpha * 0.9);
  }

  return {
    resize(w, h) {
      width = w; height = h; cols = Math.ceil(w / GAP); rows = Math.ceil(h / GAP);
      random = seeded(34);
      pulses = Array.from({ length: Math.round(clamp((w * h) / 75_000, 6, 22)) }, () => spawn());
      pulses.forEach((pulse) => step(pulse, random() * 2.5, false));
      rings = [];
    },
    draw(context, now, dt, colors) {
      clock = now;
      pulses.forEach((pulse) => { if (dt) step(pulse, dt); drawPulse(context, pulse, colors.accent, colors.light ? 0.75 : 0.85); });
      rings = rings.filter((ring) => now - ring.born < RING_MS);
      context.lineWidth = 1;
      for (const ring of rings) {
        const age = (now - ring.born) / RING_MS;
        context.strokeStyle = rgba(colors.accent, 0.45 * (1 - age));
        context.beginPath(); context.arc(ring.x, ring.y, 2 + age * 12, 0, Math.PI * 2); context.stroke();
      }
    },
  };
}

/* effort: draft pages being written, ticked and sent ----------------------- */
function effortScene() {
  const CELL_W = 200, CELL_H = 240;
  let random = seeded(11);
  let width = 0, height = 0, sheets = [], cells = [];

  // Each page takes a free cell of a loose grid, so pages never pile up.
  function make(sheet = {}, settled = false) {
    if (sheet.cell) sheet.cell.taken = false;
    const free = cells.filter((cell) => !cell.taken);
    const cell = free[Math.floor(random() * free.length)] || cells[0];
    cell.taken = true;
    sheet.cell = cell;
    sheet.w = 104 + random() * 36;
    sheet.h = sheet.w * 1.32;
    sheet.x = cell.x + random() * Math.max(1, CELL_W - sheet.w - 20);
    sheet.y = cell.y + random() * Math.max(1, CELL_H - sheet.h - 30);
    sheet.lines = Array.from({ length: 6 + Math.floor(random() * 3) }, (_, index) => (index === 0 ? 0.4 + random() * 0.2 : 0.5 + random() * 0.45));
    sheet.speed = 0.45 + random() * 0.4;               // lines written per second
    sheet.progress = settled ? random() * sheet.lines.length : 0;
    sheet.hold = 0;
    sheet.sent = 0;
    sheet.fade = settled ? 1 : 0;
    return sheet;
  }

  return {
    resize(w, h) {
      width = w; height = h; random = seeded(11);
      cells = [];
      const cols = Math.max(1, Math.floor((w - 20) / CELL_W)), rows = Math.max(1, Math.floor((h - 20) / CELL_H));
      const padX = (w - cols * CELL_W) / 2, padY = (h - rows * CELL_H) / 2;
      for (let col = 0; col < cols; col += 1) for (let row = 0; row < rows; row += 1) cells.push({ x: padX + col * CELL_W, y: padY + row * CELL_H, taken: false });
      sheets = [];
      const count = Math.min(9, Math.max(1, Math.round(cells.length * 0.5)));
      for (let index = 0; index < count; index += 1) sheets.push(make({}, true));
    },
    draw(context, now, dt, { accent, ink }) {
      for (const sheet of sheets) {
        sheet.fade = Math.min(1, sheet.fade + dt * 1.4);
        const done = sheet.progress >= sheet.lines.length;
        if (!done) sheet.progress = Math.min(sheet.lines.length, sheet.progress + dt * sheet.speed);
        else if (sheet.hold < 0.9) sheet.hold += dt;
        else if ((sheet.sent += dt * 0.8) >= 1) { make(sheet); continue; }

        const lift = ease(sheet.sent) * 140;
        const alpha = sheet.fade * (1 - sheet.sent);
        const x = sheet.x + sheet.sent * 24;
        const y = sheet.y - lift;
        // The page.
        roundRect(context, x, y, sheet.w, sheet.h, 8);
        context.fillStyle = rgba(ink, 0.035 * alpha);
        context.fill();
        context.strokeStyle = rgba(done ? accent : ink, (done ? 0.5 : 0.24) * alpha);
        context.lineWidth = 1;
        context.stroke();
        // The lines being typed.
        const inner = sheet.w - 28;
        let caret = null;
        sheet.lines.forEach((share, index) => {
          const lineY = y + 22 + index * (index === 0 ? 0 : 12) + (index ? 8 : 0);
          const full = share * inner;
          const written = clamp(sheet.progress - index, 0, 1) * full;
          context.fillStyle = rgba(ink, 0.07 * alpha);
          context.fillRect(x + 14, lineY, full, index === 0 ? 6 : 4);
          if (written > 0) {
            context.fillStyle = index === 0 ? rgba(accent, 0.55 * alpha) : rgba(ink, 0.26 * alpha);
            context.fillRect(x + 14, lineY, written, index === 0 ? 6 : 4);
          }
          if (written > 0 && written < full) caret = [x + 14 + written + 2, lineY - 3];
        });
        if (caret && Math.sin(now / 220) > -0.2) {
          context.fillStyle = rgba(accent, 0.9 * alpha);
          context.fillRect(caret[0], caret[1], 1.6, 11);
        }
        if (done) {
          tick(context, x + sheet.w - 18, y + 16, 10, accent, 0.85 * alpha);
          if (sheet.sent > 0) {
            // The streak it leaves as it's sent.
            const trail = context.createLinearGradient(0, y + sheet.h, 0, y + sheet.h + lift * 0.7);
            trail.addColorStop(0, rgba(accent, 0.5 * alpha));
            trail.addColorStop(1, rgba(accent, 0));
            context.strokeStyle = trail;
            context.lineWidth = 1.4;
            context.beginPath(); context.moveTo(x + sheet.w / 2, y + sheet.h); context.lineTo(x + sheet.w / 2 - 12, y + sheet.h + lift * 0.7); context.stroke();
          }
        }
      }
    },
  };
}

/* work: cards moving To do → Doing → Done ---------------------------------- */
function workScene() {
  const CARD_W = 92, CARD_H = 34;
  let random = seeded(23);
  let width = 0, height = 0, lanes = [], cards = [];

  function reset(card, settled = false) {
    card.lane = 0;
    card.from = 0;
    card.move = 1;                          // 1 = resting in card.lane
    card.wait = 0.6 + random() * 2.4;
    card.work = 0;                          // progress while in Doing
    card.done = 0;
    card.fade = settled ? 1 : 0;
    if (settled) {
      card.lane = Math.floor(random() * 3);
      card.from = card.lane;
      card.work = card.lane === 1 ? random() : card.lane === 2 ? 1 : 0;
    }
    return card;
  }

  return {
    resize(w, h) {
      width = w; height = h; random = seeded(23);
      lanes = [0.13, 0.5, 0.87].map((share) => share * w);
      const slots = Math.min(11, Math.max(3, Math.floor((h - 110) / 58)));
      cards = Array.from({ length: slots }, (_, index) => reset({ y: 76 + index * ((h - 110) / slots) }, true));
    },
    draw(context, now, dt, { accent, ink }) {
      // Lane guides and their headers.
      lanes.forEach((x, index) => {
        context.strokeStyle = rgba(ink, 0.08);
        context.setLineDash([3, 7]);
        context.lineWidth = 1;
        context.beginPath(); context.moveTo(x, 50); context.lineTo(x, height - 16); context.stroke();
        context.setLineDash([]);
        roundRect(context, x - 34, 28, 68, 12, 6);
        context.fillStyle = index === 2 ? rgba(accent, 0.22) : rgba(ink, 0.12);
        context.fill();
      });
      for (const card of cards) {
        card.fade = Math.min(1, card.fade + dt * 1.5);
        if (card.move < 1) {
          card.move = Math.min(1, card.move + dt * 0.7);
        } else if (card.lane === 1 && card.work < 1) {
          card.work = Math.min(1, card.work + dt * (0.14 + (card.y % 7) * 0.02));
        } else if (card.lane === 2) {
          card.done += dt;
          if (card.done > 3) { reset(card); continue; }
        } else if ((card.wait -= dt) <= 0) {
          card.from = card.lane; card.lane += 1; card.move = 0; card.wait = 1 + random() * 2;
        }
        const t = ease(card.move);
        const x = lanes[card.from] + (lanes[card.lane] - lanes[card.from]) * t - CARD_W / 2;
        const y = card.y - Math.sin(Math.PI * t) * 16;
        const alpha = card.fade * (card.lane === 2 ? clamp(1 - (card.done - 2.2) / 0.8, 0, 1) : 1);
        roundRect(context, x, y, CARD_W, CARD_H, 7);
        context.fillStyle = rgba(ink, 0.04 * alpha);
        context.fill();
        const finished = card.lane === 2 && card.move >= 1;
        context.strokeStyle = rgba(finished ? accent : ink, (finished ? 0.55 : 0.24) * alpha);
        context.lineWidth = 1;
        context.stroke();
        context.fillStyle = rgba(ink, 0.22 * alpha);
        context.beginPath(); context.arc(x + 12, y + 13, 4, 0, Math.PI * 2); context.fill();
        context.fillRect(x + 22, y + 10, 46, 3);
        context.fillRect(x + 22, y + 16, 30, 3);
        // Progress, filling while the card is being worked on.
        context.fillStyle = rgba(ink, 0.1 * alpha);
        context.fillRect(x + 10, y + CARD_H - 8, CARD_W - 20, 2.5);
        context.fillStyle = rgba(accent, 0.7 * alpha);
        context.fillRect(x + 10, y + CARD_H - 8, (CARD_W - 20) * card.work, 2.5);
        if (card.lane === 1 && card.move >= 1 && card.work < 1) glow(context, x + 10 + (CARD_W - 20) * card.work, y + CARD_H - 7, 7, accent, 0.6 * alpha);
        if (finished) {
          tick(context, x + CARD_W - 14, y + 13, 9, accent, 0.9 * alpha);
          if (card.done < 0.7) glow(context, x + CARD_W / 2, y + CARD_H / 2, 60, accent, 0.16 * (1 - card.done / 0.7));
        }
      }
    },
  };
}

/* money: coins from client to escrow to freelancer ------------------------- */
function moneyScene() {
  let random = seeded(31);
  let width = 0, height = 0, flows = [];

  const bezier = (a, b, c, d, t) => {
    const u = 1 - t;
    return [u ** 3 * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t ** 3 * d[0], u ** 3 * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t ** 3 * d[1]];
  };

  function flowAt(share, bend) {
    const y = share * height;
    const left = [width * 0.06, y + bend * 0.4];
    const vault = [width * 0.5, y];
    const right = [width * 0.94, y - bend * 0.4];
    return {
      left, vault, right,
      inbound: [left, [width * 0.22, y - bend], [width * 0.34, y + bend], vault],
      outbound: [vault, [width * 0.66, y - bend], [width * 0.78, y + bend], right],
      coins: [], timer: random() * 2, ripple: 1, held: 0,
    };
  }

  function strokeCurve(context, points, color, alpha) {
    context.strokeStyle = rgba(color, alpha);
    context.setLineDash([2, 6]);
    context.beginPath();
    context.moveTo(...points[0]);
    context.bezierCurveTo(...points[1], ...points[2], ...points[3]);
    context.stroke();
    context.setLineDash([]);
  }

  function vaultShape(context, [x, y], size) {
    context.beginPath();
    for (let side = 0; side < 6; side += 1) {
      const angle = Math.PI / 6 + (side * Math.PI) / 3;
      context[side ? 'lineTo' : 'moveTo'](x + Math.cos(angle) * size, y + Math.sin(angle) * size);
    }
    context.closePath();
  }

  return {
    resize(w, h) {
      width = w; height = h; random = seeded(31);
      flows = [[0.24, 46], [0.56, -38], [0.86, 30]].map(([share, bend]) => flowAt(share, bend));
      flows.forEach((flow) => { flow.coins = [0, 1].map((stage) => ({ stage, t: random() * 0.8, hold: 0, trail: [] })); });
    },
    draw(context, now, dt, { accent, ink }) {
      context.lineWidth = 1;
      for (const flow of flows) {
        strokeCurve(context, flow.inbound, ink, 0.2);
        strokeCurve(context, flow.outbound, accent, 0.28);
        // Client and freelancer ends.
        for (const [point, color] of [[flow.left, ink], [flow.right, accent]]) {
          context.strokeStyle = rgba(color, 0.3);
          context.beginPath(); context.arc(point[0], point[1], 9, 0, Math.PI * 2); context.stroke();
        }
        if (flow.ripple < 1) {
          flow.ripple = Math.min(1, flow.ripple + dt * 1.2);
          context.strokeStyle = rgba(accent, 0.45 * (1 - flow.ripple));
          context.beginPath(); context.arc(flow.right[0], flow.right[1], 9 + flow.ripple * 26, 0, Math.PI * 2); context.stroke();
        }
        // The escrow vault, brighter while it holds money.
        flow.held = flow.coins.filter((coin) => coin.stage === 0.5).length;
        vaultShape(context, flow.vault, 16);
        context.fillStyle = rgba(accent, 0.05 + flow.held * 0.07);
        context.fill();
        context.strokeStyle = rgba(accent, 0.35 + flow.held * 0.15);
        context.stroke();
        if (flow.held) glow(context, flow.vault[0], flow.vault[1], 40, accent, 0.12 + 0.05 * Math.sin(now / 300));

        if ((flow.timer -= dt) <= 0) { flow.coins.push({ stage: 0, t: 0, hold: 0, trail: [] }); flow.timer = 2.4 + random() * 2.2; }
        flow.coins = flow.coins.filter((coin) => {
          let point;
          if (coin.stage === 0) {
            coin.t += dt * 0.32;
            if (coin.t >= 1) { coin.stage = 0.5; coin.t = 0; coin.hold = 1 + random() * 1.2; }
            point = bezier(...flow.inbound, Math.min(coin.t, 1));
          }
          if (coin.stage === 0.5) {
            coin.hold -= dt;
            coin.t += dt;
            point = [flow.vault[0] + Math.cos(coin.t * 3) * 5, flow.vault[1] + Math.sin(coin.t * 3) * 5];
            if (coin.hold <= 0) { coin.stage = 1; coin.t = 0; }
          } else if (coin.stage >= 0.75) {
            coin.stage = 1;
            coin.t += dt * 0.32;
            if (coin.t >= 1) { flow.ripple = 0; return false; }
            point = bezier(...flow.outbound, coin.t);
          }
          coin.trail.push(point);
          if (coin.trail.length > 7) coin.trail.shift();
          coin.trail.forEach(([x, y], index) => {
            context.fillStyle = rgba(accent, (index / coin.trail.length) * 0.3);
            context.beginPath(); context.arc(x, y, 2, 0, Math.PI * 2); context.fill();
          });
          glow(context, point[0], point[1], 11, accent, 0.45);
          context.fillStyle = rgba(accent, 0.95);
          context.beginPath(); context.arc(point[0], point[1], 3.2, 0, Math.PI * 2); context.fill();
          return true;
        });
      }
    },
  };
}

/* signal: chat bubbles typing, then delivered ------------------------------ */
function signalScene() {
  let random = seeded(41);
  let width = 0, height = 0, bubbles = [], timer = 0, side = 0;

  function make(age = 0) {
    const w = 90 + random() * 70;
    side = 1 - side;
    return { w, h: 34, x: 16 + random() * Math.max(1, width - w - 32), y: 30 + random() * Math.max(1, height - 90), out: side === 1, typing: 1 + random() * 1.4, age, ripple: 0 };
  }

  return {
    resize(w, h) {
      width = w; height = h; random = seeded(41);
      bubbles = Array.from({ length: Math.round(clamp((w * h) / 200_000, 4, 7)) }, () => make(random() * 5));
      timer = 0;
    },
    draw(context, now, dt, { accent, ink }) {
      if ((timer -= dt) <= 0 && bubbles.length < 9) { bubbles.push(make()); timer = 1.1 + random() * 0.9; }
      bubbles = bubbles.filter((bubble) => {
        bubble.age += dt;
        const leave = bubble.typing + 3.2;
        if (bubble.age > leave + 1) return false;
        const appear = clamp(bubble.age / 0.4, 0, 1);
        const gone = clamp((bubble.age - leave) / 1, 0, 1);
        const alpha = appear * (1 - gone);
        const x = bubble.x;
        const y = bubble.y - ease(gone) * 30 + (1 - appear) * 8;
        const color = bubble.out ? accent : ink;
        roundRect(context, x, y, bubble.w, bubble.h, 12);
        context.fillStyle = rgba(color, (bubble.out ? 0.06 : 0.04) * alpha);
        context.fill();
        context.strokeStyle = rgba(color, (bubble.out ? 0.45 : 0.26) * alpha);
        context.lineWidth = 1;
        context.stroke();
        // The tail.
        const tailX = bubble.out ? x + bubble.w - 16 : x + 16;
        context.beginPath(); context.moveTo(tailX - 5, y + bubble.h); context.lineTo(tailX + (bubble.out ? 8 : -8), y + bubble.h + 8); context.lineTo(tailX + 5, y + bubble.h); context.stroke();
        if (bubble.age < bubble.typing) {
          // Typing dots.
          for (let dot = 0; dot < 3; dot += 1) {
            const bounce = Math.max(0, Math.sin(now / 160 - dot * 0.9)) * 3;
            context.fillStyle = rgba(color, 0.55 * alpha);
            context.beginPath(); context.arc(x + 18 + dot * 9, y + bubble.h / 2 - bounce, 2.2, 0, Math.PI * 2); context.fill();
          }
        } else {
          const shown = clamp((bubble.age - bubble.typing) / 0.5, 0, 1);
          context.fillStyle = rgba(color, 0.3 * alpha);
          context.fillRect(x + 14, y + 11, (bubble.w - 28) * shown, 3.5);
          context.fillRect(x + 14, y + 19, (bubble.w - 50) * shown, 3.5);
          if (bubble.out) {
            // Delivered: a ripple and a tick.
            bubble.ripple = Math.min(1, bubble.ripple + dt * 0.9);
            if (bubble.ripple < 1) {
              context.strokeStyle = rgba(accent, 0.35 * (1 - bubble.ripple));
              roundRect(context, x - bubble.ripple * 14, y - bubble.ripple * 14, bubble.w + bubble.ripple * 28, bubble.h + bubble.ripple * 28, 12 + bubble.ripple * 14);
              context.stroke();
            }
            tick(context, x + bubble.w - 12, y + bubble.h - 9, 7, accent, 0.8 * alpha * shown);
          }
        }
        return true;
      });
    },
  };
}

/* match: a drifting network that pairs up ---------------------------------- */
function matchScene() {
  const LINK = 130;
  let random = seeded(53);
  let width = 0, height = 0, nodes = [], matches = [], timer = 0;

  return {
    resize(w, h) {
      width = w; height = h; random = seeded(53);
      nodes = Array.from({ length: Math.round(clamp((w * h) / 26_000, 30, 70)) }, () => {
        const angle = random() * Math.PI * 2;
        const speed = 5 + random() * 10;
        return { x: random() * w, y: random() * h, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, r: 1.4 + random() * 1.4, lit: 0 };
      });
      matches = [];
    },
    draw(context, now, dt, { accent, ink }) {
      for (const node of nodes) {
        node.x += node.vx * dt; node.y += node.vy * dt;
        if (node.x < 0 || node.x > width) node.vx *= -1;
        if (node.y < 0 || node.y > height) node.vy *= -1;
        node.lit = Math.max(0, node.lit - dt * 0.6);
      }
      context.lineWidth = 1;
      const near = [];
      for (let a = 0; a < nodes.length; a += 1) {
        for (let b = a + 1; b < nodes.length; b += 1) {
          const distance = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y);
          if (distance > LINK) continue;
          near.push([a, b]);
          context.strokeStyle = rgba(ink, (1 - distance / LINK) * 0.16);
          context.beginPath(); context.moveTo(nodes[a].x, nodes[a].y); context.lineTo(nodes[b].x, nodes[b].y); context.stroke();
        }
      }
      // Every few seconds two neighbours match.
      if ((timer -= dt) <= 0 && near.length) {
        const [a, b] = near[Math.floor(random() * near.length)];
        matches.push({ a, b, age: 0 });
        nodes[a].lit = nodes[b].lit = 1;
        timer = 1.6 + random() * 1.6;
      }
      matches = matches.filter((match) => {
        match.age += dt;
        if (match.age > 2.2) return false;
        const fade = 1 - match.age / 2.2;
        const [a, b] = [nodes[match.a], nodes[match.b]];
        context.strokeStyle = rgba(accent, 0.75 * fade);
        context.lineWidth = 1.6;
        context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
        const spark = Math.min(1, match.age / 0.7);
        glow(context, a.x + (b.x - a.x) * spark, a.y + (b.y - a.y) * spark, 10, accent, 0.7 * fade);
        context.lineWidth = 1;
        for (const node of [a, b]) {
          context.strokeStyle = rgba(accent, 0.5 * fade);
          context.beginPath(); context.arc(node.x, node.y, 4 + match.age * 9, 0, Math.PI * 2); context.stroke();
        }
        return true;
      });
      for (const node of nodes) {
        context.fillStyle = node.lit ? rgba(accent, 0.4 + node.lit * 0.6) : rgba(ink, 0.4);
        context.beginPath(); context.arc(node.x, node.y, node.r + node.lit * 1.5, 0, Math.PI * 2); context.fill();
      }
    },
  };
}

/* insight: a live chart, bars and a scanner -------------------------------- */
function insightScene() {
  const STEP = 18;
  let random = seeded(67);
  let width = 0, height = 0, series = [], offset = 0, bars = [], barTimer = 0;

  const walk = (last, low, high) => clamp(last + (random() - 0.5) * 34 + ((low + high) / 2 - last) * 0.06, low, high);

  return {
    resize(w, h) {
      width = w; height = h; random = seeded(67);
      const count = Math.ceil(w / STEP) + 3;
      series = [[h * 0.32, h * 0.62], [h * 0.45, h * 0.78]].map(([low, high]) => {
        const values = [(low + high) / 2];
        for (let index = 1; index < count; index += 1) values.push(walk(values[index - 1], low, high));
        return { values, low, high };
      });
      bars = Array.from({ length: Math.max(12, Math.round(w / 60)) }, () => ({ value: random(), target: random() }));
      offset = 0;
    },
    draw(context, now, dt, { accent, ink }) {
      offset += dt * 24;
      while (offset >= STEP) {
        offset -= STEP;
        for (const line of series) { line.values.shift(); line.values.push(walk(line.values[line.values.length - 1], line.low, line.high)); }
      }
      // Bars along the bottom, easing towards new targets.
      if ((barTimer -= dt) <= 0) { bars.forEach((bar) => { bar.target = 0.15 + random() * 0.85; }); barTimer = 2.4; }
      const barWidth = width / bars.length;
      const tallest = bars.reduce((best, bar, index) => (bar.value > bars[best].value ? index : best), 0);
      bars.forEach((bar, index) => {
        bar.value += (bar.target - bar.value) * Math.min(1, dt * 1.6);
        const barHeight = bar.value * height * 0.16;
        context.fillStyle = index === tallest ? rgba(accent, 0.28) : rgba(ink, 0.08);
        context.fillRect(index * barWidth + barWidth * 0.25, height - 20 - barHeight, barWidth * 0.5, barHeight);
      });
      // The two lines; the first is the gold one with a soft area under it.
      const pointAt = (line, index) => [index * STEP - offset, line.values[index]];
      series.forEach((line, which) => {
        context.beginPath();
        line.values.forEach((_, index) => {
          const [x, y] = pointAt(line, index);
          if (!index) context.moveTo(x, y);
          else { const [px, py] = pointAt(line, index - 1); context.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2); }
        });
        if (which === 0) {
          context.strokeStyle = rgba(accent, 0.6);
          context.lineWidth = 1.6;
          context.stroke();
          context.lineTo(width + STEP, height); context.lineTo(-STEP, height); context.closePath();
          const area = context.createLinearGradient(0, line.low, 0, height);
          area.addColorStop(0, rgba(accent, 0.1));
          area.addColorStop(1, rgba(accent, 0));
          context.fillStyle = area;
          context.fill();
        } else {
          context.strokeStyle = rgba(ink, 0.24);
          context.lineWidth = 1.2;
          context.setLineDash([4, 5]);
          context.stroke();
          context.setLineDash([]);
        }
      });
      // A scanner reading the gold line.
      const scanX = ((now / 1000) % 10) / 10 * width;
      const index = clamp(Math.round((scanX + offset) / STEP), 0, series[0].values.length - 1);
      const scanY = series[0].values[index];
      context.strokeStyle = rgba(accent, 0.22);
      context.lineWidth = 1;
      context.beginPath(); context.moveTo(scanX, 16); context.lineTo(scanX, height - 20); context.stroke();
      glow(context, scanX, scanY, 12, accent, 0.6);
      context.fillStyle = rgba(accent, 0.95);
      context.beginPath(); context.arc(scanX, scanY, 3, 0, Math.PI * 2); context.fill();
      roundRect(context, scanX + 10, scanY - 22, 46, 16, 5);
      context.fillStyle = rgba(accent, 0.16);
      context.fill();
      context.fillStyle = rgba(accent, 0.6);
      context.fillRect(scanX + 17, scanY - 16, 32 * (1 - (scanY - series[0].low) / (series[0].high - series[0].low)) + 6, 3.5);
    },
  };
}

/* ai: layered thinking waves ----------------------------------------------- */
function aiScene() {
  let random = seeded(79);
  let width = 0, height = 0, riders = [], clock = 0;
  const waves = [
    { amp: 46, freq: 0.006, speed: 0.9, offset: 0, accent: true },
    { amp: 34, freq: 0.009, speed: -0.6, offset: 1.3 },
    { amp: 58, freq: 0.004, speed: 0.4, offset: 2.1 },
    { amp: 24, freq: 0.013, speed: 1.2, offset: 3.4 },
    { amp: 40, freq: 0.007, speed: -0.9, offset: 4.2, accent: true },
  ];
  const yOf = (wave, x, index) => {
    const envelope = Math.sin(Math.PI * clamp(x / width, 0, 1));
    const breathe = 0.75 + 0.25 * Math.sin(clock * 0.6 + index);
    return height * 0.5 + (index - 2) * 18 + Math.sin(x * wave.freq + clock * wave.speed + wave.offset) * wave.amp * envelope * breathe;
  };

  return {
    resize(w, h) {
      width = w; height = h; random = seeded(79);
      riders = Array.from({ length: 10 }, () => ({ wave: Math.floor(random() * waves.length), x: random() * w, speed: 60 + random() * 90 }));
    },
    draw(context, now, dt, { accent, ink }) {
      clock += dt;
      waves.forEach((wave, index) => {
        context.beginPath();
        for (let x = 0; x <= width; x += 8) context[x ? 'lineTo' : 'moveTo'](x, yOf(wave, x, index));
        context.strokeStyle = wave.accent ? rgba(accent, 0.45) : rgba(ink, 0.18);
        context.lineWidth = wave.accent ? 1.5 : 1;
        context.stroke();
      });
      for (const rider of riders) {
        rider.x += rider.speed * dt;
        if (rider.x > width) { rider.x = 0; rider.wave = Math.floor(random() * waves.length); }
        const y = yOf(waves[rider.wave], rider.x, rider.wave);
        glow(context, rider.x, y, 10, accent, 0.55);
        context.fillStyle = rgba(accent, 0.9);
        context.beginPath(); context.arc(rider.x, y, 2.2, 0, Math.PI * 2); context.fill();
      }
    },
  };
}

/* radar: a sweep picking up blips ------------------------------------------ */
function radarScene() {
  const TURN_MS = 9000;
  let random = seeded(97);
  let cx = 0, cy = 0, radius = 0, blips = [], lastAngle = 0;

  const place = (blip) => {
    blip.angle = random() * Math.PI * 2;
    blip.distance = 0.18 + random() * 0.78;
    blip.lit = 0;
    blip.size = 1.8 + random() * 1.6;
    return blip;
  };

  return {
    resize(w, h) {
      random = seeded(97);
      cx = w > 900 ? w * 0.7 : w / 2; cy = h * 0.55; radius = Math.min(w, h) * 0.44;
      blips = Array.from({ length: 14 }, () => place({}));
    },
    draw(context, now, dt, { accent, ink }) {
      context.lineWidth = 1;
      for (let ring = 1; ring <= 4; ring += 1) {
        context.strokeStyle = rgba(ink, ring === 4 ? 0.14 : 0.09);
        context.beginPath(); context.arc(cx, cy, (radius * ring) / 4, 0, Math.PI * 2); context.stroke();
      }
      context.strokeStyle = rgba(ink, 0.08);
      context.beginPath(); context.moveTo(cx - radius, cy); context.lineTo(cx + radius, cy); context.moveTo(cx, cy - radius); context.lineTo(cx, cy + radius); context.stroke();
      // The sweep: a fan of thin slices fading behind the leading edge.
      const angle = ((now % TURN_MS) / TURN_MS) * Math.PI * 2;
      const SLICES = 28, SPREAD = 0.9;
      for (let slice = 0; slice < SLICES; slice += 1) {
        const start = angle - (SPREAD * (slice + 1)) / SLICES;
        context.fillStyle = rgba(accent, 0.12 * (1 - slice / SLICES));
        context.beginPath(); context.moveTo(cx, cy); context.arc(cx, cy, radius, start, start + SPREAD / SLICES + 0.004); context.closePath(); context.fill();
      }
      context.strokeStyle = rgba(accent, 0.55);
      context.beginPath(); context.moveTo(cx, cy); context.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius); context.stroke();
      // Blips light up as the sweep passes them, then fade and move on.
      const passed = (target) => {
        const from = lastAngle, to = angle < lastAngle ? angle + Math.PI * 2 : angle;
        const value = target < from ? target + Math.PI * 2 : target;
        return value > from && value <= to;
      };
      for (const blip of blips) {
        if (dt && passed(blip.angle)) blip.lit = 1;
        else blip.lit = Math.max(0, blip.lit - dt * 0.33);
        if (dt && !blip.lit && random() < dt * 0.05) place(blip);
        const x = cx + Math.cos(blip.angle) * blip.distance * radius;
        const y = cy + Math.sin(blip.angle) * blip.distance * radius;
        context.fillStyle = blip.lit ? rgba(accent, 0.25 + blip.lit * 0.7) : rgba(ink, 0.18);
        context.beginPath(); context.arc(x, y, blip.size, 0, Math.PI * 2); context.fill();
        if (blip.lit > 0.6) {
          context.strokeStyle = rgba(accent, (blip.lit - 0.6) * 1.2);
          context.beginPath(); context.arc(x, y, blip.size + (1 - blip.lit) * 26, 0, Math.PI * 2); context.stroke();
        }
      }
      lastAngle = angle;
      glow(context, cx, cy, 14, accent, 0.4);
    },
  };
}

const SCENES = { circuit: circuitScene, effort: effortScene, work: workScene, money: moneyScene, signal: signalScene, match: matchScene, insight: insightScene, ai: aiScene, radar: radarScene };

// One scene per page. A name is either a bespoke scene above or
// "movement:icon" from motifs.js. "client:" / "freelancer:" keys win over the
// plain path where the same address is a different page for each role.
// tests/ambient.test.mjs checks that no two pages share a scene.
export const PAGE_SCENES = {
  // Work and hiring
  '/app/proposals': 'effort',                    // drafting, ticking and sending proposals
  '/app/contracts': 'work',                      // cards moving To do → Doing → Done
  '/app/payments': 'money',                      // client → escrow → freelancer
  '/app/messages': 'signal',                     // bubbles typing and delivering
  '/find-work': 'match',                         // a network pairing up
  'freelancer:/app/jobs': 'match',
  'client:/app/jobs': 'fall:card',               // task cards settling into rows
  '/app/reports': 'insight',                     // a live chart and a scanner
  '/app/assistant': 'ai',                        // thinking waves
  '/find-talent': 'scan:person',                 // profiles under a scan line
  '/app/saved-talent': 'fall:bookmark',          // bookmarks dropping onto shelves
  '/app/saved-jobs': 'fall:pin',                 // pins dropping onto shelves
  '/app/jobs/new': 'converge:doc',               // pieces coming together into a brief
  '/app/invitations': 'arc:envelope',            // envelopes flying to people
  '/app/timesheet': 'spin:clock',                // turning time dials
  '/app/disputes': 'drift:scale',                // balance scales weighing up
  '/app/earnings': 'stack:coin',                 // coin columns growing
  '/app/reports/transactions': 'ticker:coin',    // a ledger scrolling by
  '/app/reports/invoices': 'cascade:receipt',    // receipts streaming down
  '/app/sparks': 'rise:spark',                   // sparks rising
  '/app/briefing': 'scan:calendar',              // the week being read through
  '/app/notifications': 'pulse:bell',            // bells ringing in turn
  '/app/support': 'orbit:lifebuoy',              // help circling round you
  '/app/onboarding': 'stream:flag',              // steps towards the finish flag
  // Company
  '/app/company': 'tree:building',               // an organisation chart growing
  '/app/company/members': 'orbit:person',        // people around the company
  // Profile and settings
  '/app/profile': 'drift:idcard',
  '/app/profile/edit': 'scan:idcard',
  'admin:/app/profile': 'pulse:crown',
  '/app/settings': 'circuit',                    // the settings hub: the circuit board
  '/app/settings/account': 'pulse:sliders',
  '/app/settings/security': 'scan:lock',
  '/app/settings/notifications': 'stream:bell',
  '/app/settings/privacy': 'drift:eye',
  '/app/settings/billing': 'stream:creditcard',
  '/app/settings/payouts': 'arc:bank',
  '/app/settings/contracts': 'fall:seal',
  '/app/settings/legal': 'ticker:doc',
  '/app/restricted': 'pulse:lock',
  '/app/access-denied': 'pulse:shield',
  // Admin console (the admin home keeps the sky)
  '/app/admin/overview': 'radar',
  '/app/admin/account-requests': 'converge:inbox',
  '/app/admin/admin-team': 'orbit:crown',
  '/app/admin/ai-assistant': 'rise:chip',
  '/app/admin/ai-plans': 'stack:chip',
  '/app/admin/approvals': 'converge:check',
  '/app/admin/audit': 'scan:eye',
  '/app/admin/beta-invites': 'arc:ticket',
  '/app/admin/clients': 'drift:briefcase',
  '/app/admin/companies': 'pulse:building',
  '/app/admin/content': 'cascade:feather',
  '/app/admin/contracts': 'stream:doc',
  '/app/admin/credits': 'rise:coin',
  '/app/admin/deliverables': 'fall:check',
  '/app/admin/disputes': 'pulse:warning',
  '/app/admin/enquiries': 'rise:bubble',
  '/app/admin/feature-flags': 'pulse:toggle',
  '/app/admin/financials': 'stack:bar',
  '/app/admin/freelancers': 'drift:person',
  '/app/admin/invitations': 'stream:envelope',
  '/app/admin/invoices': 'stack:receipt',
  '/app/admin/jobs': 'drift:card',
  '/app/admin/messages': 'stream:bubble',
  '/app/admin/milestones': 'stream:diamond',
  '/app/admin/payments': 'converge:coin',
  '/app/admin/proposals': 'rise:doc',
  '/app/admin/reports': 'spin:bar',
  '/app/admin/roles': 'tree:key',
  '/app/admin/search': 'scan:magnifier',
  '/app/admin/security': 'spin:shield',
  '/app/admin/settings': 'spin:gear',
  '/app/admin/support': 'pulse:lifebuoy',
  '/app/admin/system': 'pulse:database',
  '/app/admin/talent-requests': 'converge:person',
  '/app/admin/transactions': 'ticker:bank',
  '/app/admin/users': 'cascade:person',
  '/app/admin/view-as': 'orbit:eye',
  '/app/admin/waitlist': 'stack:person',
  '/app/admin/work-diaries': 'ticker:clock',
};

/**
 * The scene for a page. A sub-page without its own entry (a single contract,
 * a task) uses its section's scene; anything else gets the circuit board.
 */
export function sceneFor(path, role = '') {
  let clean = String(path || '').split(/[?#]/)[0].replace(/\/$/, '') || '/';
  while (clean) {
    const scene = PAGE_SCENES[`${role}:${clean}`] || PAGE_SCENES[clean];
    if (scene) return scene;
    if (!clean.includes('/', 1) || clean === '/app') break;
    clean = clean.slice(0, clean.lastIndexOf('/'));
  }
  return 'circuit';
}

/** The shared stage: the dot grid, one scene at a time, the overlay and the pointer. */
export function createStage() {
  // left/top: the part of the window covered by the sidebar and the top bar;
  // scenes are laid out in the visible area to the right of and below them.
  const state = { width: 0, height: 0, ratio: 1, left: 0, top: 0, cols: 0, rows: 0, grid: null, gridTheme: '', scenes: new Map(), current: '', previous: '', fadeFrom: 0, last: 0, accent: [245, 180, 0], background: [14, 14, 16] };
  const sceneSize = () => [Math.max(1, state.width - state.left), Math.max(1, state.height - state.top)];

  function palette(light) {
    return { ink: light ? [64, 72, 92] : [170, 180, 204], dotAlpha: light ? 0.16 : 0.13, lineAlpha: light ? 0.05 : 0.045 };
  }

  /** Dots and a faint line every fourth row and column, drawn once per size and theme. */
  function paintGrid(light) {
    const { width, height, ratio } = state;
    const colors = palette(light);
    const grid = state.grid || document.createElement('canvas');
    grid.width = Math.max(1, Math.round(width * ratio));
    grid.height = Math.max(1, Math.round(height * ratio));
    const context = grid.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.strokeStyle = rgba(colors.ink, colors.lineAlpha);
    context.lineWidth = 1;
    context.beginPath();
    for (let col = 0; col <= state.cols; col += 4) { const x = Math.round(col * GAP) + 0.5; context.moveTo(x, 0); context.lineTo(x, height); }
    for (let row = 0; row <= state.rows; row += 4) { const y = Math.round(row * GAP) + 0.5; context.moveTo(0, y); context.lineTo(width, y); }
    context.stroke();
    context.fillStyle = rgba(colors.ink, colors.dotAlpha);
    for (let col = 0; col <= state.cols; col += 1) {
      for (let row = 0; row <= state.rows; row += 1) context.fillRect(col * GAP - 0.75, row * GAP - 0.75, 1.5, 1.5);
    }
    state.grid = grid;
    state.gridTheme = light ? 'light' : 'dark';
  }

  /** The page-colour overlay: a calm centre (right of the sidebar) fading out to the edges. */
  function drawOverlay(context, light) {
    const { width, height, background, left, top } = state;
    const strength = light ? 0.85 : 1;  // gold on a light page is fainter already
    const x = left + (width - left) / 2;
    const y = top + (height - top) * 0.45;
    const gradient = context.createRadialGradient(x, y, 0, x, y, Math.hypot(width, height) * 0.62);
    gradient.addColorStop(0, rgba(background, 0.72 * strength));
    gradient.addColorStop(0.55, rgba(background, 0.5 * strength));
    gradient.addColorStop(1, rgba(background, 0.12 * strength));
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
  }

  function drawPointer(context, pointer, ink) {
    const { x, y } = pointer;
    for (let col = Math.max(0, Math.floor((x - POINTER_RADIUS) / GAP)); col <= Math.min(state.cols, Math.ceil((x + POINTER_RADIUS) / GAP)); col += 1) {
      for (let row = Math.max(0, Math.floor((y - POINTER_RADIUS) / GAP)); row <= Math.min(state.rows, Math.ceil((y + POINTER_RADIUS) / GAP)); row += 1) {
        const distance = Math.hypot(col * GAP - x, row * GAP - y);
        if (distance > POINTER_RADIUS) continue;
        const near = 1 - distance / POINTER_RADIUS;
        context.fillStyle = rgba(near > 0.55 ? state.accent : ink, 0.1 + near * 0.45);
        context.fillRect(col * GAP - 1, row * GAP - 1, 2, 2);
      }
    }
  }

  function sceneNamed(name) {
    const [movement, glyph] = String(name).split(':');
    const motif = MOVEMENTS.includes(movement) && GLYPHS[glyph];
    const key = SCENES[name] || motif ? name : 'circuit';
    if (!state.scenes.has(key)) {
      // The seed comes from the name, so each page always starts the same way.
      const seed = [...key].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7);
      const scene = SCENES[key] ? SCENES[key]() : motifScene(movement, glyph, seed);
      if (state.width) scene.resize(...sceneSize());
      state.scenes.set(key, scene);
    }
    return state.scenes.get(key);
  }

  return {
    resize(width, height, ratio) {
      Object.assign(state, { width, height, ratio, cols: Math.ceil(width / GAP), rows: Math.ceil(height / GAP), grid: null });
      state.scenes.forEach((scene) => scene.resize(...sceneSize()));
    },
    /** The window area hidden under the sidebar (left) and the top bar (top), in CSS pixels. */
    frame(left, top) {
      if (left === state.left && top === state.top) return;
      Object.assign(state, { left, top });
      if (state.width) state.scenes.forEach((scene) => scene.resize(...sceneSize()));
    },
    /** options: { scene, theme, accent and background (CSS colours), pointer {x,y}|null, still }. */
    draw(context, now, { scene = 'circuit', theme = 'dark', accent = '', background = '', pointer = null, still = false } = {}) {
      if (!state.width) return;
      const light = theme === 'light';
      state.accent = parseColor(accent, state.accent);
      state.background = parseColor(background, light ? [244, 243, 239] : [14, 14, 16]);
      // Time since the last frame; 0 when still or after a long pause.
      const dt = still || !state.last ? 0 : Math.min(0.1, (now - state.last) / 1000);
      state.last = now;
      // A new page crossfades from the previous page's scene.
      if (scene !== state.current) {
        if (state.current && !still) { state.previous = state.current; state.fadeFrom = now; }
        state.current = scene;
      }
      const fade = state.previous ? clamp((now - state.fadeFrom) / FADE_MS, 0, 1) : 1;
      if (fade >= 1) state.previous = '';
      if (!state.grid || state.gridTheme !== (light ? 'light' : 'dark')) paintGrid(light);
      const { ink } = palette(light);
      context.clearRect(0, 0, state.width, state.height);
      context.drawImage(state.grid, 0, 0, state.width, state.height);
      const paintScene = (name, alpha) => {
        context.save();
        context.beginPath();
        context.rect(state.left, state.top, state.width - state.left, state.height - state.top);
        context.clip();
        context.translate(state.left, state.top);
        context.globalAlpha = alpha;
        sceneNamed(name).draw(context, now, dt, { accent: state.accent, ink, light });
        context.restore();
      };
      if (state.previous) paintScene(state.previous, 1 - fade);
      paintScene(scene, fade);
      drawOverlay(context, light);
      if (pointer && !still) drawPointer(context, pointer, ink);
    },
  };
}
