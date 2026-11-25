// Recording toolkit: CDP screencast capture, fake cursor, human-paced input, ffmpeg assembly.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
// Point these at your own installs (Playwright 1.49 and a static ffmpeg build).
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

// Work files (frames, out/) go to RECORDING_DIR, outside the repository.
const ROOT = process.env.RECORDING_DIR || require('os').tmpdir() + '/goworkora-recording';
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const BASE = 'http://127.0.0.1:4196';
const API = 'http://127.0.0.1:58621';
const ANON = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const seed = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'seed-out.json'), 'utf8'));

function cursorScript(mobile) {
  return `(() => {
    const MOBILE = ${mobile ? 'true' : 'false'};
    let pos = null;
    try { pos = JSON.parse(sessionStorage.getItem('__rcpos') || 'null'); } catch {}
    const css = \`
      #__rc{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;will-change:transform;transition:opacity .25s}
      #__rc svg{display:block;filter:drop-shadow(0 2px 3px rgba(0,0,0,.55))}
      #__rc.touch{width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:rgba(255,255,255,.28);border:2px solid rgba(255,190,30,.95);box-shadow:0 2px 10px rgba(0,0,0,.45)}
      .__rr{position:fixed;z-index:2147483646;pointer-events:none;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;border:2px solid #ffb81c;animation:__rr .55s ease-out forwards}
      @keyframes __rr{from{transform:scale(.6);opacity:.95}to{transform:scale(3.6);opacity:0}}
    \`;
    const install = () => {
      if (!document.documentElement) return;
      if (!document.getElementById('__rcs')) { const s = document.createElement('style'); s.id='__rcs'; s.textContent = css; (document.head||document.documentElement).appendChild(s); }
      if (document.getElementById('__rc')) return;
      const c = document.createElement('div'); c.id = '__rc';
      if (MOBILE) c.className = 'touch';
      else c.innerHTML = '<svg width="24" height="28" viewBox="0 0 24 28"><path d="M3 2.5 L3 21.5 L8 16.8 L11.6 24.6 L15 23.1 L11.5 15.6 L18.4 15.6 Z" fill="#fff" stroke="#141414" stroke-width="1.5" stroke-linejoin="round"/></svg>';
      if (!pos) { c.style.opacity = '0'; } else { c.style.transform = 'translate(' + (pos.x - (MOBILE?0:3)) + 'px,' + (pos.y - (MOBILE?0:2)) + 'px)'; }
      document.documentElement.appendChild(c);
    };
    const place = (x, y) => { pos = {x, y}; const c = document.getElementById('__rc'); if (!c) return install(); c.style.opacity = '1'; c.style.transform = 'translate(' + (x - (MOBILE?0:3)) + 'px,' + (y - (MOBILE?0:2)) + 'px)'; try { sessionStorage.setItem('__rcpos', JSON.stringify(pos)); } catch {} };
    window.__rcPlace = place;
    window.__rcHide = () => { const c = document.getElementById('__rc'); if (c) c.style.opacity = '0'; };
    document.addEventListener('mousemove', (e) => place(e.clientX, e.clientY), true);
    document.addEventListener('mousedown', (e) => { const r = document.createElement('div'); r.className='__rr'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; document.documentElement.appendChild(r); setTimeout(() => r.remove(), 700); }, true);
    new MutationObserver(() => { if (!document.getElementById('__rc')) install(); }).observe(document, { childList: true, subtree: true });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
  })();`;
}

async function sessionFor(who) {
  const s = seed();
  const res = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: s.emails[who], password: s.password }) });
  const body = await res.json();
  if (!body.access_token) throw new Error('login failed ' + JSON.stringify(body));
  return JSON.stringify(body);
}

async function launch({ who, mobile = false, extraCss = '' }) {
  const browser = await chromium.launch({ args: ['--font-render-hinting=none', '--disable-lcd-text'] });
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: false, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' }
    : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const session = who ? await sessionFor(who) : null;
  await ctx.addInitScript(({ session }) => {
    try {
      localStorage.setItem('goworkora.theme', 'dark');
      if (session && !sessionStorage.getItem('__seeded')) { localStorage.setItem('sb-127-auth-token', session); sessionStorage.setItem('__seeded', '1'); }
    } catch {}
  }, { session });
  await ctx.addInitScript(cursorScript(mobile));
  const css = `*{scrollbar-width:none!important} *::-webkit-scrollbar{display:none!important} ${extraCss}`;
  await ctx.addInitScript((css) => { const add = () => { if (document.getElementById('__reccss')) return; const s = document.createElement('style'); s.id = '__reccss'; s.textContent = css; (document.head || document.documentElement).appendChild(s); }; if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add); else add(); }, css);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('  [console]', m.text().slice(0, 160)); });
  page.on('pageerror', (e) => console.log('  [pageerror]', String(e).slice(0, 160)));
  const cdp = await ctx.newCDPSession(page);
  const rec = new Recorder(page, cdp, mobile);
  const h = new Human(page, mobile);
  return { browser, ctx, page, cdp, rec, h };
}

class Recorder {
  constructor(page, cdp, mobile) {
    this.page = page; this.cdp = cdp; this.mobile = mobile;
    this.frames = []; this.paused = true; this.pendingFrame = null; this.dir = null; this.n = 0;
    this.lastTs = null; this.offset = 0; this.pausedAt = null;
    cdp.on('Page.screencastFrame', async (f) => {
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
      const ts = f.metadata.timestamp;
      this.lastTs = ts;
      if (this.paused) { this.pendingFrame = { data: f.data, ts }; return; }
      this._push(f.data, ts);
    });
  }
  _push(data, ts) {
    const file = path.join(this.dir, `f${String(++this.n).padStart(5, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    this.frames.push({ file, t: ts - this.offset });
  }
  async begin(dir) {
    this.dir = dir; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const size = this.mobile ? { maxWidth: 1170, maxHeight: 2532 } : { maxWidth: 2880, maxHeight: 1800 };
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1, ...size });
    await sleep(400);
  }
  // Start/resume keeping frames. Paused spans are cut out of the timeline.
  async go() {
    const now = Date.now() / 1000;
    if (!this.started) { this.offset = now; this.started = true; }
    else if (this.pausedAt != null) this.offset += now - this.pausedAt;
    this.pausedAt = null; this.paused = false;
    if (this.pendingFrame) { this._push(this.pendingFrame.data, now); this.pendingFrame = null; }
    else if (!this.frames.length) {
      const shot = await this.page.screenshot({ type: 'jpeg', quality: 92 });
      this._push(shot.toString('base64'), now);
    }
  }
  cut() { this.paused = true; this.pausedAt = Date.now() / 1000; this.pendingFrame = null; }
  async end(holdMs = 1200) {
    await sleep(holdMs);
    this.endT = Date.now() / 1000 - this.offset;
    this.paused = true;
    await this.cdp.send('Page.stopScreencast').catch(() => {});
  }
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

class Human {
  constructor(page, mobile) { this.page = page; this.mobile = mobile; this.x = mobile ? 300 : 1100; this.y = mobile ? 700 : 600; }
  async place(x, y) { this.x = x; this.y = y; await this.page.mouse.move(x, y); }
  async move(x, y, ms) {
    const dist = Math.hypot(x - this.x, y - this.y);
    ms = ms ?? Math.min(850, Math.max(300, 200 + dist * 0.55));
    const steps = Math.max(8, Math.round(ms / 16));
    const sx = this.x, sy = this.y;
    // slight arc for a natural path
    const nx = -(y - sy) / (dist || 1), ny = (x - sx) / (dist || 1), bow = Math.min(40, dist * 0.08);
    for (let i = 1; i <= steps; i++) {
      const t = ease(i / steps), arc = Math.sin(Math.PI * t) * bow;
      await this.page.mouse.move(sx + (x - sx) * t + nx * arc, sy + (y - sy) * t + ny * arc);
      await sleep(ms / steps);
    }
    this.x = x; this.y = y;
  }
  async box(loc) { await loc.waitFor({ state: 'visible', timeout: 15000 }); const b = await loc.boundingBox(); if (!b) throw new Error('no box'); return b; }
  async moveTo(loc, { fx = 0.5, fy = 0.5, ms, dx = 0, dy = 0 } = {}) {
    const b = await this.box(loc);
    await this.move(b.x + b.width * fx + dx, b.y + b.height * fy + dy, ms);
    return b;
  }
  async click(loc, opts = {}) {
    await this.moveTo(loc, opts);
    await sleep(opts.pre ?? 90);
    await this.page.mouse.down(); await sleep(70); await this.page.mouse.up();
    await sleep(opts.post ?? 150);
  }
  async type(text, { min = 55, max = 95 } = {}) {
    for (const ch of text) {
      await this.page.keyboard.type(ch);
      let d = min + Math.random() * (max - min);
      if (ch === ' ') d += 25; if (/[.,!?]/.test(ch)) d += 120;
      await sleep(d);
    }
  }
  async paste(text) { await this.page.keyboard.insertText(text); }
  async wheel(dy, ms = 700) {
    const steps = Math.max(6, Math.round(ms / 16)); let done = 0;
    for (let i = 1; i <= steps; i++) {
      const target = Math.round(dy * ease(i / steps)); const d = target - done; done = target;
      if (d) await this.page.mouse.wheel(0, d);
      await sleep(ms / steps);
    }
  }
  async smoothScrollTo(loc, { block = 'center', ms = 900 } = {}) {
    // Scroll the nearest scroll container smoothly with eased steps (JS driven).
    await loc.evaluate(async (el, { block, ms }) => {
      const sc = (() => { let p = el.parentElement; while (p) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowY) && p.scrollHeight > p.clientHeight) return p; p = p.parentElement; } return document.scrollingElement; })();
      const r = el.getBoundingClientRect(); const cr = sc === document.scrollingElement ? { top: 0, height: innerHeight } : sc.getBoundingClientRect();
      let delta = block === 'start' ? r.top - cr.top - 90 : r.top - cr.top - (cr.height - r.height) / 2;
      const start = sc.scrollTop, max = sc.scrollHeight - sc.clientHeight; const end = Math.max(0, Math.min(max, start + delta));
      const e = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
      const t0 = performance.now();
      await new Promise((res) => { const f = (now) => { const t = Math.min(1, (now - t0) / ms); sc.scrollTop = start + (end - start) * e(t); t < 1 ? requestAnimationFrame(f) : res(); }; requestAnimationFrame(f); });
    }, { block, ms });
    await sleep(120);
  }
}

function assemble(rec, slug, { width, height, crf = 21, vp9crf = 31, posterAt = 0.6, outDir = path.join(ROOT, 'out'), trimStart = 0, maxDur = null, speed = 1 }) {
  fs.mkdirSync(outDir, { recursive: true });
  if (speed !== 1 && !rec.__sped) { rec.frames.forEach((f) => { f.t /= speed; }); rec.endT /= speed; rec.__sped = true; }
  let frames = rec.frames.filter((f) => f.t >= trimStart - 1e-6);
  const end = Math.min(rec.endT, maxDur != null ? trimStart + maxDur : Infinity);
  frames = frames.filter((f) => f.t < end);
  if (!frames.length) throw new Error('no frames');
  // first frame starts at trimStart
  const lines = ['ffconcat version 1.0'];
  for (let i = 0; i < frames.length; i++) {
    const t0 = i === 0 ? trimStart : frames[i].t;
    const t1 = i + 1 < frames.length ? frames[i + 1].t : end;
    const d = Math.max(0.001, t1 - t0);
    lines.push(`file '${frames[i].file}'`, `duration ${d.toFixed(4)}`);
  }
  lines.push(`file '${frames[frames.length - 1].file}'`);
  const list = path.join(rec.dir, 'list.txt');
  fs.writeFileSync(list, lines.join('\n'));
  const duration = end - trimStart;
  const vf = `scale=${width}:${height}:flags=lanczos,fps=30,format=yuv420p`;
  const mp4 = path.join(outDir, `${slug}.mp4`), webm = path.join(outDir, `${slug}.webm`);
  const tmpMaster = path.join(rec.dir, 'master.mkv');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', vf, '-t', duration.toFixed(3), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-an', tmpMaster]);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', tmpMaster, '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-preset', 'slower', '-crf', String(crf), '-tune', 'stillimage', '-r', '30', '-g', '60', '-movflags', '+faststart', '-an', mp4]);
  const pass = path.join(rec.dir, 'vp9pass');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', tmpMaster, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(vp9crf), '-row-mt', '1', '-tile-columns', '2', '-deadline', 'good', '-cpu-used', '2', '-pass', '1', '-passlogfile', pass, '-an', '-f', 'null', '/dev/null']);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', tmpMaster, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(vp9crf), '-row-mt', '1', '-tile-columns', '2', '-deadline', 'good', '-cpu-used', '1', '-pass', '2', '-passlogfile', pass, '-an', webm]);
  const pt = (duration * posterAt).toFixed(2);
  const posterPng = path.join(rec.dir, 'poster.png');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-ss', pt, '-i', tmpMaster, '-frames:v', '1', posterPng]);
  let q = 80;
  const webp = path.join(outDir, `${slug}-poster.webp`), jpg = path.join(outDir, `${slug}-poster.jpg`);
  for (;;) { execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', posterPng, '-c:v', 'libwebp', '-quality', String(q), webp]); if (fs.statSync(webp).size <= 120000 || q <= 40) break; q -= 8; }
  let jq = 4;
  for (;;) { execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', posterPng, '-q:v', String(jq), jpg]); if (fs.statSync(jpg).size <= 200000 || jq >= 12) break; jq += 2; }
  const info = { slug, duration_s: +duration.toFixed(2), width, height, mp4_bytes: fs.statSync(mp4).size, webm_bytes: fs.statSync(webm).size, poster: `${slug}-poster.webp`, poster_bytes: fs.statSync(webp).size, jpg_bytes: fs.statSync(jpg).size, frames: frames.length };
  console.log(JSON.stringify(info));
  fs.writeFileSync(path.join(outDir, `${slug}.info.json`), JSON.stringify(info, null, 2));
  return info;
}

async function waitIdle(page, { selectorGone = [], ms = 600 } = {}) {
  try { await page.waitForLoadState('networkidle', { timeout: 8000 }); } catch {}
  for (const s of selectorGone) { try { await page.waitForSelector(s, { state: 'detached', timeout: 8000 }); } catch {} }
  await sleep(ms);
}

module.exports = { launch, assemble, sleep, seed, BASE, waitIdle, ROOT, FFMPEG };
