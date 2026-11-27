// The homepage hero's moving backdrop: a network of people that keeps
// growing. Points drift, nearby points link up, and gold pulses run along
// the links, hopping onward (mostly up and to the right) so paths of work
// spread across the field. Now and then a point blooms with a ring as it
// joins in. Drawn on a canvas so it stays sharp at any size, follows the
// light and dark themes, and costs nothing to download.
//
// It pauses when the hero is off screen or the tab is hidden, and draws one
// still frame for visitors who prefer reduced motion.

const MAX_PIXEL_RATIO = 2;
const PULSE_SECONDS = 1.3;
const GROW_SECONDS = 5;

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

function cssColor(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function rgb(color) {
  const probe = document.createElement("canvas").getContext("2d");
  if (!probe) return [255, 176, 0];
  probe.fillStyle = color;
  const value = probe.fillStyle;
  if (value.startsWith("#")) return [1, 3, 5].map((index) => parseInt(value.slice(index, index + 2), 16));
  return (value.match(/\d+(\.\d+)?/g) || ["255", "176", "0"]).slice(0, 3).map(Number);
}

function buildNodes(width, height, random) {
  const count = Math.round(Math.min(84, Math.max(30, (width * height) / 15000)));
  return Array.from({ length: count }, (_, index) => {
    // Denser toward the right and the top, where the field "grows" to.
    const x = Math.pow(random(), 0.72);
    const y = 1 - Math.pow(random(), 0.85);
    return {
      x0: x, y0: y,
      ax: 6 + random() * 18, ay: 6 + random() * 14,
      fx: 0.05 + random() * 0.12, fy: 0.05 + random() * 0.1,
      phase: random() * Math.PI * 2,
      size: 1.1 + random() * 1.8,
      born: (index / count) * GROW_SECONDS * (0.6 + random() * 0.4),
      glow: 0,
      x: 0, y: 0,
    };
  });
}

export function bindHeroScene(root) {
  const canvas = root.querySelector("[data-ke-hero-scene]");
  const hero = canvas?.closest(".ke-hero");
  const context = canvas?.getContext("2d");
  if (!canvas || !hero || !context) return () => {};

  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const darkScheme = window.matchMedia?.("(prefers-color-scheme: dark)");
  const random = seeded(20261127);
  let width = 0, height = 0, ratio = 1, linkDistance = 150;
  let nodes = [], pulses = [], blooms = [], sparks = [];
  let gold = [255, 176, 0], ink = [242, 242, 239];
  let frame = 0, clock = 0, lastNow = 0, nextPulse = 0, nextBloom = 2;
  let visible = true, pointer = null;

  const readColors = () => {
    gold = rgb(cssColor("--nx-accent", "#ffb000"));
    ink = rgb(cssColor("--nx-text", "#f2f2ef"));
  };

  const resize = () => {
    const box = hero.getBoundingClientRect();
    width = Math.max(1, Math.round(box.width));
    height = Math.max(1, Math.round(box.height));
    ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    linkDistance = width < 700 ? 110 : 150;
    nodes = buildNodes(width, height, seeded(20261127));
    const sparkRandom = seeded(7);
    sparks = Array.from({ length: width < 700 ? 10 : 22 }, () => ({
      x: sparkRandom(), offset: sparkRandom(), speed: 0.025 + sparkRandom() * 0.04,
      sway: 8 + sparkRandom() * 22, size: 0.8 + sparkRandom() * 1.4,
    }));
    pulses = [];
    blooms = [];
    if (!running()) draw(GROW_SECONDS + 4, 0);
  };

  const place = (time) => {
    for (const node of nodes) {
      node.x = node.x0 * width + Math.sin(time * node.fx * Math.PI * 2 + node.phase) * node.ax;
      node.y = node.y0 * height + Math.cos(time * node.fy * Math.PI * 2 + node.phase) * node.ay;
    }
  };

  const presence = (node, time) => Math.min(1, Math.max(0, (time - node.born) / 0.9));

  const neighbours = (from, time) => nodes.filter((node) => node !== from && presence(node, time) > 0.5
    && Math.hypot(node.x - from.x, node.y - from.y) < linkDistance);

  const launch = (from, time) => {
    const options = neighbours(from, time);
    if (!options.length) return;
    // Favour links that head up and to the right: the direction of growth.
    options.sort((a, b) => (b.x - b.y) - (a.x - a.y));
    const pick = options[Math.floor(Math.pow(random(), 2.2) * options.length)];
    pulses.push({ from, to: pick, born: time, hops: 0 });
  };

  const draw = (time, delta) => {
    place(time);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const [gr, gg, gb] = gold;
    const [ir, ig, ib] = ink;
    const light = document.documentElement.dataset.theme === "light"
      || (!document.documentElement.dataset.theme && darkScheme && !darkScheme.matches);
    const strength = light ? 0.75 : 1;

    // Links between nearby points.
    context.lineWidth = 1;
    for (let i = 0; i < nodes.length; i += 1) {
      const a = nodes[i];
      const pa = presence(a, time);
      if (!pa) continue;
      for (let j = i + 1; j < nodes.length; j += 1) {
        const b = nodes[j];
        const pb = presence(b, time);
        if (!pb) continue;
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        if (distance >= linkDistance) continue;
        const near = 1 - distance / linkDistance;
        const lit = Math.max(a.glow, b.glow);
        const alpha = (0.15 * near + 0.4 * lit * near) * pa * pb * strength;
        context.strokeStyle = lit > 0.05 ? `rgba(${gr},${gg},${gb},${alpha})` : `rgba(${ir},${ig},${ib},${alpha * 0.9})`;
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
      }
    }

    // Links to the pointer: the visitor joins the network.
    if (pointer) {
      for (const node of nodes) {
        const distance = Math.hypot(node.x - pointer.x, node.y - pointer.y);
        if (distance > linkDistance * 1.3 || !presence(node, time)) continue;
        const near = 1 - distance / (linkDistance * 1.3);
        node.glow = Math.max(node.glow, near * 0.6);
        context.strokeStyle = `rgba(${gr},${gg},${gb},${0.35 * near * strength})`;
        context.beginPath();
        context.moveTo(node.x, node.y);
        context.lineTo(pointer.x, pointer.y);
        context.stroke();
      }
    }

    // Pulses travelling along links; each arrival lights the point and may hop on.
    const arrived = [];
    pulses = pulses.filter((pulse) => {
      const progress = (time - pulse.born) / PULSE_SECONDS;
      if (progress >= 1) { arrived.push(pulse); return false; }
      const eased = progress * progress * (3 - 2 * progress);
      const x = pulse.from.x + (pulse.to.x - pulse.from.x) * eased;
      const y = pulse.from.y + (pulse.to.y - pulse.from.y) * eased;
      const tail = Math.max(0, eased - 0.18);
      const tx = pulse.from.x + (pulse.to.x - pulse.from.x) * tail;
      const ty = pulse.from.y + (pulse.to.y - pulse.from.y) * tail;
      const trail = context.createLinearGradient(tx, ty, x, y);
      trail.addColorStop(0, `rgba(${gr},${gg},${gb},0)`);
      trail.addColorStop(1, `rgba(${gr},${gg},${gb},${0.85 * strength})`);
      context.strokeStyle = trail;
      context.lineWidth = 1.6;
      context.beginPath();
      context.moveTo(tx, ty);
      context.lineTo(x, y);
      context.stroke();
      context.lineWidth = 1;
      const halo = context.createRadialGradient(x, y, 0, x, y, 9);
      halo.addColorStop(0, `rgba(${gr},${gg},${gb},${0.9 * strength})`);
      halo.addColorStop(1, `rgba(${gr},${gg},${gb},0)`);
      context.fillStyle = halo;
      context.beginPath();
      context.arc(x, y, 9, 0, Math.PI * 2);
      context.fill();
      return true;
    });
    for (const pulse of arrived) {
      pulse.to.glow = 1;
      if (pulse.hops < 5 && random() < 0.72) {
        const before = pulses.length;
        launch(pulse.to, time);
        if (pulses.length > before) pulses[pulses.length - 1].hops = pulse.hops + 1;
      }
    }

    // Blooms: a ring opens around a point as it joins in.
    blooms = blooms.filter((bloom) => {
      const progress = (time - bloom.born) / 2.2;
      if (progress >= 1) return false;
      const radius = 4 + progress * 34;
      context.strokeStyle = `rgba(${gr},${gg},${gb},${(1 - progress) * 0.5 * strength})`;
      context.beginPath();
      context.arc(bloom.node.x, bloom.node.y, radius, 0, Math.PI * 2);
      context.stroke();
      return true;
    });

    // Sparks rising from the bottom: what could come next.
    for (const spark of sparks) {
      const rise = (spark.offset + time * spark.speed) % 1;
      const x = spark.x * width + Math.sin((rise + spark.offset) * Math.PI * 4) * spark.sway;
      const y = height * (1.02 - rise * 1.05);
      const fade = Math.sin(rise * Math.PI);
      context.fillStyle = `rgba(${gr},${gg},${gb},${0.55 * fade * strength})`;
      context.beginPath();
      context.arc(x, y, spark.size, 0, Math.PI * 2);
      context.fill();
    }

    // The points themselves.
    for (const node of nodes) {
      const shown = presence(node, time);
      if (!shown) continue;
      const lit = node.glow;
      if (lit > 0.05) {
        const halo = context.createRadialGradient(node.x, node.y, 0, node.x, node.y, 14);
        halo.addColorStop(0, `rgba(${gr},${gg},${gb},${0.45 * lit * strength})`);
        halo.addColorStop(1, `rgba(${gr},${gg},${gb},0)`);
        context.fillStyle = halo;
        context.beginPath();
        context.arc(node.x, node.y, 14, 0, Math.PI * 2);
        context.fill();
      }
      context.fillStyle = lit > 0.05
        ? `rgba(${gr},${gg},${gb},${(0.55 + 0.45 * lit) * shown})`
        : `rgba(${ir},${ig},${ib},${0.55 * shown * strength})`;
      context.beginPath();
      context.arc(node.x, node.y, node.size + lit * 1.2, 0, Math.PI * 2);
      context.fill();
      node.glow = Math.max(0, lit - delta * 0.55);
    }
  };

  const running = () => frame !== 0;

  const tick = (now) => {
    // Time only advances while the scene is on screen, so it resumes where it paused.
    const delta = lastNow ? Math.min(0.05, (now - lastNow) / 1000) : 0;
    lastNow = now;
    clock += delta;
    const time = clock;
    if (time > 1 && time >= nextPulse && pulses.length < 14) {
      const candidates = nodes.filter((node) => presence(node, time) === 1 && node.x < width * 0.75);
      if (candidates.length) launch(candidates[Math.floor(random() * candidates.length)], time);
      nextPulse = time + 0.3 + random() * 0.45;
    }
    if (time >= nextBloom) {
      const node = nodes[Math.floor(random() * nodes.length)];
      if (presence(node, time) === 1) { blooms.push({ node, born: time }); node.glow = 1; }
      nextBloom = time + 1.6 + random() * 1.8;
    }
    draw(time, delta);
    frame = window.requestAnimationFrame(tick);
  };

  const play = () => {
    if (running() || reduceMotion?.matches || !visible || document.hidden) return;
    lastNow = 0;
    frame = window.requestAnimationFrame(tick);
  };

  const pause = () => {
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
  };

  const onVisibility = () => (document.hidden ? pause() : play());
  const onMotion = () => {
    if (reduceMotion?.matches) { pause(); draw(GROW_SECONDS + 4, 0); } else play();
  };
  const onTheme = () => {
    readColors();
    if (!running()) draw(GROW_SECONDS + 4, 0);
  };
  const onPointer = (event) => {
    if (event.pointerType !== "mouse") return;
    const box = hero.getBoundingClientRect();
    pointer = { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const onLeave = () => { pointer = null; };

  readColors();
  resize();
  const sizeObserver = new ResizeObserver(() => resize());
  sizeObserver.observe(hero);
  const viewObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) play(); else pause();
  });
  viewObserver.observe(hero);
  const themeObserver = new MutationObserver(onTheme);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
  document.addEventListener("visibilitychange", onVisibility);
  reduceMotion?.addEventListener?.("change", onMotion);
  darkScheme?.addEventListener?.("change", onTheme);
  hero.addEventListener("pointermove", onPointer);
  hero.addEventListener("pointerleave", onLeave);

  if (reduceMotion?.matches) draw(GROW_SECONDS + 4, 0);
  else play();
  canvas.classList.add("is-ready");

  return () => {
    pause();
    sizeObserver.disconnect();
    viewObserver.disconnect();
    themeObserver.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    reduceMotion?.removeEventListener?.("change", onMotion);
    darkScheme?.removeEventListener?.("change", onTheme);
    hero.removeEventListener("pointermove", onPointer);
    hero.removeEventListener("pointerleave", onLeave);
  };
}
