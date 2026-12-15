// "How it works" reel for the homepage hero.
//
// A small preview loop plays inside the hero strip; clicking or tapping it
// opens a modal media panel that walks through the whole GoWorkora process in
// nine illustrated steps. Everything is HTML, CSS and inline SVG: no video
// and no third-party requests, so the strict CSP stays untouched.
//
// Motion: scenes auto-play (6 s each, 54 s per loop) with pause/play,
// previous/next and clickable step markers. Under prefers-reduced-motion the
// panel shows static, final-state scenes that are stepped through manually.

export const PROCESS_STEP_MS = 6000;

export const PROCESS_STEPS = Object.freeze([
  Object.freeze({ key: "post", path: "/app/jobs/new", short: "Post", label: "Post a task", title: "A client posts a clear brief", copy: "Title, scope, skills, budget and a deadline. The task is live on the marketplace in minutes." }),
  Object.freeze({ key: "proposals", path: "/app/jobs/forecasting-dashboard/proposals", short: "Proposals", label: "Proposals", title: "Freelancers send proposals with Sparks", copy: "Each application spends a few Sparks, so clients receive considered proposals instead of spam." }),
  Object.freeze({ key: "interview", path: "/app/proposals/amira-m", short: "Interview", label: "Shortlist & interview", title: "The client shortlists and interviews", copy: "Compare proposals side by side, shortlist the strongest and hold a screening call inside GoWorkora." }),
  Object.freeze({ key: "contract", path: "/app/contracts/gw-1042", short: "Contract", label: "Offer & contract", title: "An offer is accepted and the contract starts", copy: "The freelancer accepts the formal offer and GoWorkora creates the contract on the agreed terms." }),
  Object.freeze({ key: "plan", path: "/app/contracts/gw-1042#wc-board", short: "AI plan", label: "AI plan", title: "AI turns the brief into a plan", copy: "Milestones with prices, due dates, the to-dos behind them and a “done means” checklist. The client reviews every line before it is saved." }),
  Object.freeze({ key: "escrow", path: "/app/contracts/gw-1042/milestones", short: "Escrow", label: "Fund milestone", title: "The first milestone is funded into escrow", copy: "The client funds the milestone up front. The money is held safely until the work is approved." }),
  Object.freeze({ key: "track", path: "/app/contracts/gw-1042#wc-board", short: "Track", label: "Live tracking", title: "The client watches the work move", copy: "The live work board updates as to-dos are finished. When a milestone slips behind, it is flagged At risk days before the deadline, so it is sorted out early." }),
  Object.freeze({ key: "approve", path: "/app/contracts/gw-1042/work", short: "Verify", label: "Verify & approve", title: "Work is reviewed against what was agreed", copy: "The client reviews the delivery against the milestone’s “done means” checklist, with Ora’s notes to help. When it’s right, the client approves it." }),
  Object.freeze({ key: "paid", path: "/app/payments", short: "Paid", label: "Paid & reviewed", title: "Payment is released and both sides leave reviews", copy: "Approval releases the escrowed payment, then client and freelancer review each other." }),
]);

const TOTAL_MS = PROCESS_STEP_MS * PROCESS_STEPS.length;

export const pad2 = (value) => String(Math.max(0, Math.floor(value))).padStart(2, "0");

/** "01 · POST A JOB" */
export function stepTag(index) {
  const step = PROCESS_STEPS[index];
  return `${pad2(index + 1)} · ${step.label.toUpperCase()}`;
}

/** Elapsed reel time as "00:12" for the timer readout. */
export function formatReelTime(ms) {
  const seconds = Math.min(TOTAL_MS, Math.max(0, ms)) / 1000;
  return `${pad2(seconds / 60)}:${pad2(seconds % 60)}`;
}

const STAR = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m10 1.8 2.5 5.2 5.7.8-4.1 4 1 5.6L10 14.7l-5.1 2.7 1-5.6-4.1-4 5.7-.8L10 1.8Z"/></svg>';
const stars = `<span class="kp-stars">${STAR.repeat(5)}</span>`;
const SPARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 1.7 5.2L19 9l-5.3 1.8L12 16l-1.7-5.2L5 9l5.3-1.8L12 2Z"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7"/></svg>';
const FILE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2.5h8l4 4v15H6z"/><path d="M14 2.5v4h4"/></svg>';

const swap = (before, after, tone = "ok") => `<span class="kp-swap"><b class="kp-chip kp-before">${before}</b><b class="kp-chip kp-after kp-${tone}">${after}</b></span>`;

function scenePost() {
  return `<div class="kp-card kp-editor kp-in" style="--d:0ms">
      <div class="kp-card-head"><span class="kp-mono">New task · Northwind Analytics</span>${swap("Draft", "Published")}</div>
      <div class="kp-field"><small>Task title</small><strong class="kp-type">Forecasting dashboard (React + Node)</strong></div>
      <div class="kp-row">
        <div class="kp-field kp-in" style="--d:900ms"><small>Category</small><span class="kp-tag">Development &amp; IT</span></div>
        <div class="kp-field kp-in" style="--d:1200ms"><small>Budget · fixed</small><strong>$3,000 – $5,000</strong></div>
      </div>
      <div class="kp-skills"><i class="kp-in" style="--d:1500ms">React</i><i class="kp-in" style="--d:1650ms">Node.js</i><i class="kp-in" style="--d:1800ms">PostgreSQL</i></div>
      <span class="kp-btn kp-press" style="--d:2900ms">Publish task</span>
    </div>
    <div class="kp-float kp-float-a kp-in" style="--d:3500ms"><span class="kp-dot-live"></span><span><strong>Live on Find work</strong><small>Matched to 128 freelancers</small></span></div>`;
}

function proposalRow(initials, name, title, rate, delay, hue) {
  return `<div class="kp-person-row kp-in" style="--d:${delay}ms"><span class="kp-avatar" style="--h:${hue}">${initials}</span><span class="kp-person"><strong>${name}</strong><small>${title}</small></span><span class="kp-rate">${rate}</span><span class="kp-spark">${SPARK}4</span></div>`;
}

function sceneProposals() {
  return `<div class="kp-card kp-list kp-in" style="--d:0ms">
      <div class="kp-card-head"><span class="kp-mono">Proposals</span><span class="kp-count"><b class="kp-count-num"></b> received</span></div>
      ${proposalRow("AM", "Amira M.", "Full-stack developer", "$4,200", 500, 32)}
      ${proposalRow("JK", "Jonah K.", "React engineer", "$3,900", 1400, 200)}
      ${proposalRow("RS", "Rhea S.", "Data visualisation", "$4,600", 2300, 280)}
    </div>
    <div class="kp-float kp-float-b kp-in" style="--d:3200ms"><span class="kp-spark kp-spark-lg">${SPARK}</span><span><strong>4 Sparks per proposal</strong><small>Fewer, better applications</small></span></div>`;
}

function sceneInterview() {
  return `<div class="kp-card kp-in" style="--d:0ms">
      <div class="kp-card-head"><span class="kp-mono">Application</span>${swap("Viewed", "Shortlisted", "accent")}</div>
      <div class="kp-person-row kp-flat"><span class="kp-avatar" style="--h:32">AM</span><span class="kp-person"><strong>Amira M.</strong><small>Full-stack developer · ★ 4.9</small></span><span class="kp-rate">$4,200</span></div>
    </div>
    <div class="kp-card kp-call kp-in" style="--d:1600ms">
      <div class="kp-card-head"><span class="kp-mono">Screening call · Tue 10:00 · 30 min</span>${swap("Proposed", "Confirmed")}</div>
      <div class="kp-tiles"><span class="kp-tile"><span class="kp-avatar" style="--h:200">NA</span><small>Northwind</small></span><span class="kp-tile kp-tile-speaking"><span class="kp-avatar" style="--h:32">AM</span><small>Amira</small><i class="kp-wave"><b></b><b></b><b></b><b></b></i></span></div>
    </div>`;
}

function sceneContract() {
  return `<div class="kp-card kp-in" style="--d:0ms">
      <div class="kp-card-head"><span class="kp-mono">Formal offer</span>${swap("Pending", "Accepted")}</div>
      <div class="kp-row"><div class="kp-field"><small>Fixed price</small><strong class="kp-big">$4,200</strong></div><div class="kp-field"><small>Duration</small><strong>3 weeks</strong></div></div>
      <div class="kp-actions"><span class="kp-btn kp-press" style="--d:1500ms">Accept offer</span><span class="kp-btn kp-ghost">Decline</span></div>
    </div>
    <div class="kp-card kp-contract kp-in" style="--d:2600ms">
      <div class="kp-card-head"><span class="kp-mono">Contract GW-1042</span><b class="kp-chip kp-ok">Active</b></div>
      <div class="kp-parties"><span class="kp-avatar" style="--h:200">NA</span><i></i><span class="kp-avatar" style="--h:32">AM</span><small>2 milestones · $4,200 total</small></div>
    </div>`;
}

function scenePlan() {
  const milestone = (title, price, due, checks, delay) => `<div class="kp-plan-row kp-in" style="--d:${delay}ms">
      <div class="kp-plan-head"><strong>${title}</strong><span class="kp-mono">${due}</span><b>${price}</b></div>
      <ul class="kp-checks">${checks.map((check, index) => `<li class="kp-in" style="--d:${delay + 350 + index * 220}ms">${CHECK}${check}</li>`).join("")}</ul>
    </div>`;
  return `<div class="kp-card kp-plan kp-in" style="--d:0ms">
      <div class="kp-card-head"><span class="kp-mono"><span class="kp-spark">${SPARK}</span>AI plan · from your brief</span>${swap("Draft", "Applied")}</div>
      ${milestone("Dashboard MVP", "$2,100", "Due Dec 12", ["Forecast chart loads live data", "Filters by region and month"], 500)}
      ${milestone("Polish &amp; handover", "$2,100", "Due Dec 24", ["Deployed to your server", "Setup guide included"], 1700)}
      <span class="kp-btn kp-press" style="--d:3300ms">Apply plan</span>
    </div>
    <div class="kp-float kp-float-a kp-in" style="--d:3900ms"><span class="kp-spark kp-spark-lg">${SPARK}</span><span><strong>You approve every line</strong><small>Nothing is saved until you apply it</small></span></div>`;
}

function sceneTrack() {
  const task = (title, before, after, delay, tone = "ok") => `<div class="kp-task kp-in" style="--d:${delay}ms"><span>${title}</span>${swap(before, after, tone)}</div>`;
  return `<div class="kp-card kp-board kp-in" style="--d:0ms">
      <div class="kp-card-head"><span class="kp-mono">Work board · live</span><b class="kp-chip kp-ok"><span class="kp-dot-live"></span>Updating</b></div>
      <div class="kp-progress"><small>Overall progress</small><strong class="kp-progress-num"></strong><span class="kp-bar kp-bar-track"><i></i></span></div>
      ${task("Forecast chart with live data", "To do", "Done", 300)}
      ${task("Region and month filters", "To do", "Done", 450)}
      ${task("Deploy to staging", "To do", "In progress", 600, "accent")}
    </div>
    <div class="kp-card kp-health kp-in" style="--d:1800ms">
      <div class="kp-card-head"><span class="kp-mono">Milestone 2 · due in 2 days</span>${swap("At risk", "On track")}</div>
      <p class="kp-note">Flagged early, sorted in one message: “Staging is up tonight.”</p>
    </div>`;
}

function sceneEscrow() {
  return `<div class="kp-card kp-in" style="--d:0ms">
      <div class="kp-card-head"><span class="kp-mono">Milestone 1 · Dashboard MVP</span>${swap("Awaiting funding", "Funded")}</div>
      <div class="kp-row"><div class="kp-field"><small>Amount</small><strong class="kp-big">$2,100</strong></div><div class="kp-field"><small>Due</small><strong>Dec 12</strong></div></div>
      <span class="kp-btn kp-press" style="--d:1300ms">Fund milestone</span>
    </div>
    <div class="kp-vault kp-in" style="--d:1900ms">
      <svg viewBox="0 0 120 120" aria-hidden="true"><circle class="kp-ring-bg" cx="60" cy="60" r="50"/><circle class="kp-ring" cx="60" cy="60" r="50"/><path class="kp-shield" d="M60 32 82 40v18c0 15-9.5 25.5-22 30-12.5-4.5-22-15-22-30V40l22-8Z"/><path class="kp-shield-check" d="m50 60 7 7 14-15"/></svg>
      <span><strong>Held in escrow</strong><small>Released only when you approve</small></span>
    </div>`;
}

function sceneApprove() {
  return `<div class="kp-card kp-in" style="--d:0ms">
      <div class="kp-card-head"><span class="kp-mono">Submit work</span>${swap("Uploading", "Submitted", "accent")}</div>
      <div class="kp-file"><span class="kp-file-icon">${FILE}</span><span class="kp-person"><strong>dashboard-v1.zip</strong><small>4.2 MB · demo link included</small></span></div>
      <span class="kp-bar"><i></i></span>
    </div>
    <div class="kp-card kp-in" style="--d:2300ms">
      <div class="kp-card-head"><span class="kp-mono">Done means · checked</span>${swap("In review", "Approved")}</div>
      <ul class="kp-checks kp-checks-done"><li class="kp-in" style="--d:2600ms">${CHECK}Forecast chart loads live data</li><li class="kp-in" style="--d:2900ms">${CHECK}Filters by region and month</li></ul>
      <span class="kp-btn kp-press" style="--d:3600ms">${CHECK}Approve work</span>
    </div>`;
}

function scenePaid() {
  return `<div class="kp-card kp-payout kp-in" style="--d:0ms">
      <span class="kp-payout-check">${CHECK}</span>
      <span class="kp-person"><small class="kp-mono">Payment released</small><strong class="kp-big">$2,100.00</strong><small>Sent to Amira M. · Milestone 1</small></span>
    </div>
    <div class="kp-reviews">
      <div class="kp-card kp-review kp-in" style="--d:1500ms"><div class="kp-card-head"><span class="kp-mono">From client</span>${stars}</div><p>“Clear communication and shipped early.”</p></div>
      <div class="kp-card kp-review kp-in" style="--d:2400ms"><div class="kp-card-head"><span class="kp-mono">From freelancer</span>${stars}</div><p>“Fast feedback and a fair scope.”</p></div>
    </div>`;
}

const SCENES = [scenePost, sceneProposals, sceneInterview, sceneContract, scenePlan, sceneEscrow, sceneTrack, sceneApprove, scenePaid];

const MINI_ITEMS = [
  ["Task posted", "Development & IT"],
  ["3 proposals", "4 Sparks each"],
  ["Interview", "Tue 10:00 · 30 min"],
  ["Contract active", "GW-1042"],
  ["AI plan applied", "2 milestones · 4 checks"],
  ["$2,100 in escrow", "Milestone funded"],
  ["68% done · On track", "Live work board"],
  ["Checks met · Approved", "dashboard-v1.zip"],
  ["Payment released", "★★★★★ both ways"],
];

/** The hero strip: a quiet preview loop plus the "How it works" pill. */
export function processStripMarkup() {
  const cards = MINI_ITEMS.map(([title, meta], index) => `<span class="kp-mini-card"><b>${pad2(index + 1)}</b><strong>${title}</strong><small>${meta}</small></span>`).join("");
  return `<button class="ke-hero-strip" type="button" data-ke-process-open aria-haspopup="dialog" aria-controls="ke-process-dialog">
        <span class="kp-mini" aria-hidden="true">
          <span class="kp-mini-track">${cards}${cards}</span>
        </span>
        <span class="kp-mini-label" aria-hidden="true" data-kp-mini-label>${stepTag(0)}</span>
        <span class="kp-mini-rule" aria-hidden="true">${PROCESS_STEPS.map((_, index) => `<i data-kp-mini-dot${index === 0 ? ' class="is-on"' : ""}></i>`).join("")}</span>
        <span class="ke-hero-strip-pill"><i aria-hidden="true"></i>How it works</span>
        <span class="ke-visually-hidden">: watch the GoWorkora process in nine steps</span>
      </button>`;
}

/** The modal media panel. Rendered once with the page; opened by the strip. */
export function processDialogMarkup() {
  const dots = PROCESS_STEPS.map((step, index) => `<button class="kp-marker" type="button" data-kp-dot="${index}" style="--i:${index}" aria-label="Step ${index + 1} of ${PROCESS_STEPS.length}: ${step.label}"${index === 0 ? ' aria-current="step"' : ""}><i aria-hidden="true"></i><span aria-hidden="true">${step.short}</span></button>`).join("");
  const scenes = SCENES.map((scene, index) => `<div class="kp-scene${index === 0 ? " is-active" : ""}" data-kp-scene="${PROCESS_STEPS[index].key}" aria-hidden="${index === 0 ? "false" : "true"}">${scene()}</div>`).join("");
  return `<dialog class="ke-process" id="ke-process-dialog" aria-labelledby="ke-process-title" aria-describedby="ke-process-step-copy">
    <div class="kp-shell">
      <header class="kp-header">
        <div><p class="kp-kicker"><span aria-hidden="true"></span>GoWorkora · How it works</p><h2 id="ke-process-title">From posted task to paid work</h2></div>
        <div class="kp-header-actions"><span class="kp-illustrative">Illustrative</span><button class="kp-icon-button kp-close" type="button" data-kp-close aria-label="Close how it works"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      </header>
      <div class="kp-body">
        <div class="kp-copy" data-kp-live aria-live="off" aria-atomic="true">
          <p class="kp-step-count" aria-hidden="true"><b data-kp-count>01</b><span>/ ${pad2(PROCESS_STEPS.length)}</span></p>
          <p class="kp-step-tag" data-kp-tag>${stepTag(0)}</p>
          <h3 data-kp-title>${PROCESS_STEPS[0].title}</h3>
          <p id="ke-process-step-copy" data-kp-copy>${PROCESS_STEPS[0].copy}</p>
          <a class="kp-guide" href="/how-it-works" data-route="/how-it-works" data-kp-guide>Read the full guide <span aria-hidden="true">→</span></a>
        </div>
        <div class="kp-stage" aria-hidden="true">
          <span class="kp-stage-grid"></span>
          <div class="kp-stage-bar"><i></i><i></i><i></i><span data-kp-path>goworkora.com${PROCESS_STEPS[0].path}</span></div>
          ${scenes}
        </div>
      </div>
      <footer class="kp-footer">
        <p class="kp-timer" aria-hidden="true"><b data-kp-time>00:00</b><span>/ ${formatReelTime(TOTAL_MS)} SEC</span></p>
        <div class="kp-rule" style="--progress:0">
          <span class="kp-rule-track" aria-hidden="true"><i class="kp-rule-fill"></i></span>
          <div class="kp-markers" role="group" aria-label="Choose a step">${dots}</div>
        </div>
        <div class="kp-controls">
          <button class="kp-icon-button" type="button" data-kp-prev aria-label="Previous step"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button>
          <button class="kp-icon-button kp-play" type="button" data-kp-toggle aria-label="Pause"><svg class="kp-icon-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6v12M15 6v12"/></svg><svg class="kp-icon-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg></button>
          <button class="kp-icon-button" type="button" data-kp-next aria-label="Next step"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>
        </div>
      </footer>
    </div>
  </dialog>`;
}

const prefersReducedMotion = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

function bindStripPreview(root, strip) {
  const label = root.querySelector("[data-kp-mini-label]");
  const dots = [...root.querySelectorAll("[data-kp-mini-dot]")];
  let index = 0;
  let timer = null;
  let visible = true;
  let suspended = false;
  const reduce = prefersReducedMotion();
  const paint = () => {
    if (label) label.textContent = stepTag(index);
    dots.forEach((dot, dotIndex) => dot.classList.toggle("is-on", dotIndex <= index));
  };
  const stop = () => {
    if (timer) window.clearInterval(timer);
    timer = null;
    strip?.classList.add("is-still");
  };
  const start = () => {
    stop();
    if (reduce || !visible || suspended || document.hidden) return;
    strip?.classList.remove("is-still");
    timer = window.setInterval(() => {
      index = (index + 1) % PROCESS_STEPS.length;
      paint();
    }, 3000);
  };
  const observer = "IntersectionObserver" in window && strip
    ? new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      start();
    })
    : null;
  if (observer) observer.observe(strip);
  const onVisibility = () => start();
  document.addEventListener("visibilitychange", onVisibility);
  paint();
  start();
  return {
    suspend(value) {
      suspended = value;
      start();
    },
    cleanup() {
      stop();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}

/** Wires the strip and dialog inside root. Returns a cleanup function. */
export function bindProcessReel(root) {
  const dialog = root.querySelector("#ke-process-dialog");
  const strip = root.querySelector("[data-ke-process-open]");
  if (!dialog || !strip) return () => {};
  const preview = bindStripPreview(root, strip);
  const scenes = [...dialog.querySelectorAll("[data-kp-scene]")];
  const dots = [...dialog.querySelectorAll("[data-kp-dot]")];
  const live = dialog.querySelector("[data-kp-live]");
  const count = dialog.querySelector("[data-kp-count]");
  const tag = dialog.querySelector("[data-kp-tag]");
  const title = dialog.querySelector("[data-kp-title]");
  const copy = dialog.querySelector("[data-kp-copy]");
  const time = dialog.querySelector("[data-kp-time]");
  const path = dialog.querySelector("[data-kp-path]");
  const rule = dialog.querySelector(".kp-rule");
  const toggle = dialog.querySelector("[data-kp-toggle]");
  const reduce = prefersReducedMotion();
  const supportsModal = typeof dialog.showModal === "function";

  let index = 0;
  let elapsed = 0;
  let playing = false;
  let frame = 0;
  let last = 0;
  let opener = null;
  let closeTimer = 0;

  dialog.classList.toggle("is-reduced", reduce);

  const renderProgress = () => {
    const ratio = Math.min(1, elapsed / PROCESS_STEP_MS);
    rule?.style.setProperty("--progress", String((index + ratio) / PROCESS_STEPS.length));
    if (time) time.textContent = formatReelTime(index * PROCESS_STEP_MS + elapsed);
  };

  const updateToggle = () => {
    if (!toggle) return;
    toggle.setAttribute("aria-label", playing ? "Pause" : "Play");
    toggle.classList.toggle("is-playing", playing);
    dialog.classList.toggle("is-paused", !playing);
    // Announce steps only when the visitor is driving; an auto-advancing
    // live region would talk over everything else.
    live?.setAttribute("aria-live", playing ? "off" : "polite");
  };

  const show = (nextIndex, { animate = playing } = {}) => {
    index = (nextIndex + PROCESS_STEPS.length) % PROCESS_STEPS.length;
    elapsed = 0;
    const step = PROCESS_STEPS[index];
    scenes.forEach((scene, sceneIndex) => {
      const active = sceneIndex === index;
      scene.classList.toggle("is-active", active);
      scene.setAttribute("aria-hidden", String(!active));
      scene.classList.remove("is-playing");
      scene.classList.toggle("is-static", active && !animate);
      if (active && animate) {
        void scene.offsetWidth;
        scene.classList.add("is-playing");
      }
    });
    dots.forEach((dot, dotIndex) => {
      if (dotIndex === index) dot.setAttribute("aria-current", "step");
      else dot.removeAttribute("aria-current");
      dot.classList.toggle("is-done", dotIndex < index);
    });
    if (count) count.textContent = pad2(index + 1);
    if (tag) tag.textContent = stepTag(index);
    if (title) title.textContent = step.title;
    if (copy) copy.textContent = step.copy;
    if (path) path.textContent = `goworkora.com${step.path}`;
    renderProgress();
  };

  const tick = (now) => {
    if (!playing) return;
    elapsed += Math.min(100, now - last);
    last = now;
    if (elapsed >= PROCESS_STEP_MS) show(index + 1, { animate: true });
    renderProgress();
    frame = window.requestAnimationFrame(tick);
  };

  const play = () => {
    if (reduce) return;
    const active = scenes[index];
    playing = true;
    // A scene shown statically (after a manual step while paused) replays
    // from its start so the motion reads correctly.
    if (active?.classList.contains("is-static")) show(index, { animate: true });
    last = performance.now();
    window.cancelAnimationFrame(frame);
    frame = window.requestAnimationFrame(tick);
    updateToggle();
  };

  const pause = () => {
    playing = false;
    window.cancelAnimationFrame(frame);
    updateToggle();
  };

  const go = (nextIndex) => {
    show(nextIndex, { animate: playing });
    if (playing) last = performance.now();
  };

  const focusable = () => [...dialog.querySelectorAll("a[href], button:not([disabled])")].filter((element) => element.offsetParent !== null || element === document.activeElement);

  const open = () => {
    if (dialog.open) return;
    window.clearTimeout(closeTimer);
    opener = document.activeElement;
    const bounds = strip.getBoundingClientRect();
    dialog.classList.remove("is-closing");
    if (supportsModal) dialog.showModal();
    else dialog.setAttribute("open", "");
    // Grow the panel out of the strip: anchor the opening scale on the
    // strip's centre, measured relative to the now-open dialog box.
    const panel = dialog.getBoundingClientRect();
    dialog.style.transformOrigin = `${bounds.left + bounds.width / 2 - panel.left}px ${bounds.top + bounds.height / 2 - panel.top}px`;
    document.documentElement.classList.add("ke-process-open");
    preview.suspend(true);
    playing = !reduce;
    show(0, { animate: playing });
    updateToggle();
    if (playing) {
      last = performance.now();
      frame = window.requestAnimationFrame(tick);
    }
    (reduce ? dialog.querySelector("[data-kp-next]") : toggle)?.focus({ preventScroll: true });
  };

  const finishClose = () => {
    dialog.classList.remove("is-closing");
    if (dialog.open) {
      if (supportsModal) dialog.close();
      else dialog.removeAttribute("open");
    }
    document.documentElement.classList.remove("ke-process-open");
    preview.suspend(false);
    if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
  };

  const close = () => {
    if (!dialog.open) return;
    pause();
    if (reduce) {
      finishClose();
      return;
    }
    dialog.classList.add("is-closing");
    closeTimer = window.setTimeout(finishClose, 200);
  };

  const onStripClick = (event) => {
    event.preventDefault();
    open();
  };
  const onCancel = (event) => {
    event.preventDefault();
    close();
  };
  const onDialogClick = (event) => {
    // A click on the dialog box itself (outside the shell) is the backdrop.
    if (event.target === dialog) close();
    const target = event.target.closest?.("button, a");
    if (!target) return;
    if (target.matches("[data-kp-close]")) close();
    else if (target.matches("[data-kp-prev]")) go(index - 1);
    else if (target.matches("[data-kp-next]")) go(index + 1);
    else if (target.matches("[data-kp-toggle]")) {
      if (playing) pause();
      else play();
    }
    else if (target.matches("[data-kp-dot]")) go(Number(target.dataset.kpDot));
    else if (target.matches("[data-kp-guide]")) finishClose();
  };
  const onKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      if (event.target.closest?.("a")) return;
      event.preventDefault();
      go(index + (event.key === "ArrowRight" ? 1 : -1));
      if (event.target.matches?.("[data-kp-dot]")) dots[index]?.focus();
      return;
    }
    if (event.key !== "Tab") return;
    const items = focusable();
    if (!items.length) return;
    const first = items[0];
    const lastItem = items.at(-1);
    if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
      event.preventDefault();
      lastItem.focus();
    } else if (!event.shiftKey && (document.activeElement === lastItem || !dialog.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  };
  const onVisibility = () => {
    if (document.hidden && playing) pause();
  };

  strip.addEventListener("click", onStripClick);
  dialog.addEventListener("cancel", onCancel);
  dialog.addEventListener("click", onDialogClick);
  dialog.addEventListener("keydown", onKeydown);
  document.addEventListener("visibilitychange", onVisibility);
  updateToggle();

  return () => {
    pause();
    window.clearTimeout(closeTimer);
    preview.cleanup();
    strip.removeEventListener("click", onStripClick);
    dialog.removeEventListener("cancel", onCancel);
    dialog.removeEventListener("click", onDialogClick);
    dialog.removeEventListener("keydown", onKeydown);
    document.removeEventListener("visibilitychange", onVisibility);
    if (dialog.open) {
      if (supportsModal) dialog.close();
      else dialog.removeAttribute("open");
    }
    document.documentElement.classList.remove("ke-process-open");
  };
}
