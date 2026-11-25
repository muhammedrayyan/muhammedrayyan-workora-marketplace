// Silent looping footage used across the public site.
//
// Files live in assets/video/<name>.{webm,mp4} with <name>-poster.{webp,jpg}.
// Videos never download until they scroll near the viewport, play only while
// visible, stay paused for reduced-motion and data-saver visitors, and always
// offer a pause/play control (WCAG 2.2.2 for motion longer than five seconds).

const VIDEO_ROOT = new URL("../assets/video/", import.meta.url).href;

// Stock footage credits (Pexels licence: free to use, no attribution
// required; credited anyway). App recordings use fictional sample data.
export const FOOTAGE = Object.freeze({
  "team-collaboration": { credit: "Tiger Lily / Pexels", source: "https://www.pexels.com/video/7148578/" },
  "remote-video-call": { credit: "Diva Plavalaguna / Pexels", source: "https://www.pexels.com/video/6985526/" },
  "team-overhead": { credit: "Edmond Dantès / Pexels", source: "https://www.pexels.com/video/8033300/" },
  "team-brainstorm": { credit: "fauxels / Pexels", source: "https://www.pexels.com/video/3252123/" },
  "freelancer-at-work": { credit: "Maksim Goncharenok / Pexels", source: "https://www.pexels.com/video/4822855/" },
});

const escape = (value) => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

export function videoAsset(name, extension) {
  return `${VIDEO_ROOT}${encodeURIComponent(name)}${extension}`;
}

/**
 * Markup for one looping video. `label` describes the footage for screen
 * readers; omit it for purely decorative background footage.
 */
export function ambientVideoMarkup(name, { className = "", label = "", controls = true, controlLabel = "video" } = {}) {
  const described = Boolean(label);
  return `<div class="gw-video ${escape(className)}" data-gw-video>
    <video class="gw-video-media" muted loop playsinline preload="none" poster="${escape(videoAsset(name, "-poster.webp"))}"
      ${described ? `aria-label="${escape(label)}"` : 'aria-hidden="true"'} tabindex="-1" disablepictureinpicture>
      <source data-src="${escape(videoAsset(name, ".webm"))}" type="video/webm">
      <source data-src="${escape(videoAsset(name, ".mp4"))}" type="video/mp4">
    </video>
    ${controls ? `<button class="gw-video-toggle" type="button" data-gw-video-toggle aria-pressed="false"><span aria-hidden="true">Ⅱ</span><span class="gw-video-toggle-text">Pause ${escape(controlLabel)}</span></button>` : ""}
  </div>`;
}

function prefersStill() {
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const saveData = Boolean(navigator.connection?.saveData);
  return reduce || saveData;
}

function load(video) {
  if (video.dataset.gwLoaded) return;
  video.querySelectorAll("source[data-src]").forEach((source) => {
    source.src = source.dataset.src;
    source.removeAttribute("data-src");
  });
  video.dataset.gwLoaded = "true";
  video.load();
}

/** Wire every [data-gw-video] inside root. Returns a cleanup function. */
export function bindAmbientVideos(root = document) {
  const wrappers = [...root.querySelectorAll("[data-gw-video]")].filter((wrapper) => !wrapper.dataset.gwBound);
  if (!wrappers.length) return () => {};
  const still = prefersStill();
  const state = new Map();

  const setToggle = (wrapper, paused) => {
    const toggle = wrapper.querySelector("[data-gw-video-toggle]");
    if (!toggle) return;
    const text = toggle.querySelector(".gw-video-toggle-text");
    const subject = (text?.textContent || "").replace(/^(Pause|Play) /, "");
    toggle.setAttribute("aria-pressed", String(paused));
    toggle.firstElementChild.textContent = paused ? "▶" : "Ⅱ";
    if (text) text.textContent = `${paused ? "Play" : "Pause"} ${subject}`;
  };
  const play = (wrapper) => {
    const video = wrapper.querySelector("video");
    load(video);
    void video.play().catch(() => {});
  };

  const observer = typeof IntersectionObserver === "function"
    ? new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const wrapper = entry.target;
        const info = state.get(wrapper);
        if (!info) return;
        info.visible = entry.isIntersecting;
        if (entry.isIntersecting && !info.userPaused) play(wrapper);
        else wrapper.querySelector("video").pause();
      });
    }, { rootMargin: "200px 0px", threshold: 0.2 })
    : null;

  const listeners = wrappers.map((wrapper) => {
    wrapper.dataset.gwBound = "true";
    const info = { userPaused: still, visible: false };
    state.set(wrapper, info);
    setToggle(wrapper, info.userPaused);
    const toggle = wrapper.querySelector("[data-gw-video-toggle]");
    const onToggle = () => {
      info.userPaused = !info.userPaused;
      setToggle(wrapper, info.userPaused);
      if (info.userPaused) wrapper.querySelector("video").pause();
      else play(wrapper);
    };
    toggle?.addEventListener("click", onToggle);
    if (observer) observer.observe(wrapper);
    else if (!info.userPaused) play(wrapper);
    return () => toggle?.removeEventListener("click", onToggle);
  });

  return () => {
    observer?.disconnect();
    listeners.forEach((remove) => remove());
    wrappers.forEach((wrapper) => {
      wrapper.querySelector("video")?.pause();
      delete wrapper.dataset.gwBound;
    });
  };
}

/** A real GoWorkora screen recording in a quiet browser frame. */
export function productClipMarkup(name, { title, caption = "", address = "goworkora.com" }) {
  return `<figure class="gw-product-frame nx-reveal">
    <div class="gw-product-frame-bar" aria-hidden="true"><i></i><i></i><i></i><span>${escape(address)}</span></div>
    ${ambientVideoMarkup(name, { label: title })}
    <figcaption>${escape(caption || title)}<small>Recorded in GoWorkora with sample data</small></figcaption>
  </figure>`;
}
