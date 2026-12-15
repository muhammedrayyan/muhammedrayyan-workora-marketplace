// Ora's Monday Briefing (/app/briefing, #briefing): last week in numbers and
// what needs the client now, each with a button to act. Briefings are written
// by the client-briefing Edge Function from client_briefing_facts(); this
// page only reads them (RLS: a client's own rows).
// Pro, Team and trial clients see everything plus Ora's summary. Free clients
// see the numbers and what's waiting on them; the summary, the at-risk radar
// and the week ahead are shown as part of Pro.
import { moneyWithCurrency } from "../payments/workflow.js?v=fl-pages-20261129";
import { BILLING_PATH, functionError } from "../../shared/plans.js?v=fl-pages-20261129";
import { swapView } from '../../shared/view-swap.js?v=calm-20261209';

export const BRIEFING_PATH = "/app/briefing";
const COLUMNS = "id, week_start, period_from, period_to, facts, summary, ai, plan, full_access, read_at, created_at, updated_at";

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character]);
}

const usd = (minor) => moneyWithCurrency(Number(minor) || 0, "USD");
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Only in-app paths the database built (contracts, tasks, payments, messages). */
export function safeBriefingHref(value) {
  return typeof value === "string" && /^\/app\/[A-Za-z0-9/_-]{1,160}$/.test(value) ? value : "";
}

/** "23 Nov – 29 Nov 2026" (the period's end is exclusive). */
export function briefingWeekLabel(row) {
  if (!row?.period_from || !row?.period_to) return "";
  const start = new Date(row.period_from);
  const end = new Date(new Date(row.period_to).getTime() - 1);
  const day = (date) => date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${day(start)} – ${day(end)} ${end.getFullYear()}`;
}

function dueText(item, now = Date.now()) {
  if (item.days_late) return `${plural(item.days_late, "day")} late`;
  if (!item.due_at) return "";
  const days = Math.round((new Date(item.due_at).getTime() - now) / 86400000);
  if (days <= 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due ${new Date(item.due_at).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}`;
}

/** The headline numbers and lists, shaped for markup. */
export function briefingView(row) {
  const facts = row?.facts && typeof row.facts === "object" ? row.facts : {};
  const spend = facts.spend || {};
  const done = facts.done || {};
  const waiting = facts.waiting || { total: 0, items: [] };
  return {
    full: row?.full_access === true,
    adminOff: facts.access === "admin_off",
    quiet: facts.quiet === true,
    week: briefingWeekLabel(row),
    summary: typeof row?.summary === "string" ? row.summary : "",
    ai: row?.ai === true,
    stats: [
      { key: "done", label: "Milestones done", value: String(Number(done.milestones) || 0), note: done.todos ? `${plural(Number(done.todos), "to-do")} ticked off` : "" },
      { key: "paid", label: "Paid in", value: usd(spend.net_minor), note: spend.refunded_minor ? `after ${usd(spend.refunded_minor)} refunded` : "" },
      { key: "escrow", label: "Held in escrow", value: usd(spend.escrow_minor), note: "until you approve the work" },
      { key: "released", label: "Released", value: usd(spend.released_minor), note: "to freelancers" },
    ],
    overdue: Array.isArray(facts.overdue) ? facts.overdue : [],
    atRisk: Array.isArray(facts.at_risk) ? facts.at_risk : [],
    comingUp: Array.isArray(facts.coming_up) ? facts.coming_up : [],
    doneItems: Array.isArray(done.items) ? done.items : [],
    waitingTotal: Number(waiting.total) || 0,
    waiting: Array.isArray(waiting.items) ? waiting.items : [],
    activity: facts.activity || {},
  };
}

function link(href, label, className = "") {
  const safe = safeBriefingHref(href);
  if (!safe) return "";
  return `<a${className ? ` class="${className}"` : ""} href="${escapeHtml(safe)}" data-account-route="${escapeHtml(safe)}">${label}</a>`;
}

function workList(items, kind) {
  return `<ul class="gw-briefing-list" data-kind="${kind}">${items.map((item) => `<li><div><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml([item.contract || item.detail, item.freelancer, dueText(item), item.percent != null && kind === "risk" ? `${item.percent}% of to-dos done` : "", item.amount_minor ? usd(item.amount_minor) : ""].filter(Boolean).join(" · "))}</small></div>${link(item.href, item.label ? escapeHtml(item.label) : "Open", "gw-briefing-act")}</li>`).join("")}</ul>`;
}

function lockedPanel(title, body, adminOff = false) {
  if (adminOff) return `<section class="gw-briefing-panel is-locked" aria-label="${escapeHtml(title)} (off)"><header><span>AI off</span><h2>${escapeHtml(title)}</h2></header><p>GoWorkora has turned off AI features for your account. Contact support if you think this is a mistake.</p></section>`;
  return `<section class="gw-briefing-panel is-locked" aria-label="${escapeHtml(title)} (Pro)"><header><span>Pro</span><h2>${escapeHtml(title)}</h2></header><p>${escapeHtml(body)}</p><a class="gw-briefing-act is-primary" href="${BILLING_PATH}" data-account-route="${BILLING_PATH}">See Pro</a></section>`;
}

/** The whole briefing. `history` is the client's earlier briefings (newest first). */
export function briefingPageMarkup(row, { history = [], refreshing = false, message = "" } = {}) {
  const view = briefingView(row);
  const status = message ? `<p class="gw-briefing-message" role="status">${escapeHtml(message)}</p>` : "";
  const refresh = `<button type="button" class="gw-briefing-refresh" data-briefing-refresh ${refreshing ? "disabled aria-busy=\"true\"" : ""}>${refreshing ? "Updating…" : "Update now"}</button>`;
  const summary = view.full
    ? `<section class="gw-briefing-summary" aria-label="Ora's summary"><span aria-hidden="true">✦</span><div><small>${view.ai ? "Ora's take" : "This week"}</small><p>${escapeHtml(view.summary || "Nothing is running late.")}</p></div></section>`
    : view.adminOff
      ? ""
      : `<section class="gw-briefing-summary is-locked" aria-label="Ora's summary (Pro)"><span aria-hidden="true">✦</span><div><small>Ora's take · Pro</small><p>With Pro, Ora reads your week and tells you what matters most and what to do first.</p></div><a class="gw-briefing-act is-primary" href="${BILLING_PATH}" data-account-route="${BILLING_PATH}">Upgrade</a></section>`;
  const stats = `<dl class="gw-briefing-stats">${view.stats.map((stat) => `<div data-key="${stat.key}"><dt>${escapeHtml(stat.label)}</dt><dd>${escapeHtml(stat.value)}</dd>${stat.note ? `<small>${escapeHtml(stat.note)}</small>` : ""}</div>`).join("")}</dl>`;
  const waiting = view.waiting.length
    ? `<section class="gw-briefing-panel is-primary"><header><span>Waiting on you</span><h2>${view.waitingTotal === 1 ? "One thing needs you" : `${view.waitingTotal} things need you`}</h2></header>${workList(view.waiting, "waiting")}${view.waitingTotal > view.waiting.length ? `<p class="gw-briefing-more">${link("/app/client", `See all ${view.waitingTotal} on your dashboard →`)}</p>` : ""}</section>`
    : `<section class="gw-briefing-panel is-clear"><header><span>Waiting on you</span><h2>Nothing needs you right now</h2></header><p>No deliveries to review, payments to make or proposals waiting.</p></section>`;
  const overdue = view.overdue.length
    ? `<section class="gw-briefing-panel is-danger"><header><span>Overdue</span><h2>${plural(view.overdue.length, "milestone is", "milestones are")} late</h2></header>${workList(view.overdue, "overdue")}<p class="gw-briefing-tip">Message the freelancer, agree a new date, or ask Ora: “what's late?”</p></section>`
    : "";
  const risk = view.full
    ? (view.atRisk.length
      ? `<section class="gw-briefing-panel is-warning"><header><span>At risk</span><h2>${plural(view.atRisk.length, "milestone", "milestones")} may slip</h2></header><p class="gw-briefing-tip">Due within three days with less than 70% of its to-dos done.</p>${workList(view.atRisk, "risk")}</section>`
      : `<section class="gw-briefing-panel is-clear"><header><span>At risk</span><h2>Nothing looks like slipping</h2></header><p>Ora checks every milestone due in the next three days against its to-dos.</p></section>`)
    : lockedPanel("At-risk radar", "Pro flags milestones that are due soon but behind on their to-dos, before they're late.", view.adminOff);
  const coming = view.full
    ? (view.comingUp.length ? `<section class="gw-briefing-panel"><header><span>This week</span><h2>Due in the next 7 days</h2></header>${workList(view.comingUp, "coming")}</section>` : "")
    : view.adminOff ? "" : lockedPanel("The week ahead", "Pro lists every milestone due in the next seven days, with what each one costs.");
  const done = view.doneItems.length
    ? `<section class="gw-briefing-panel"><header><span>Done last week</span><h2>${plural(Number(view.stats[0].value), "milestone")} finished</h2></header>${workList(view.doneItems.map((item) => ({ ...item, label: "Open" })), "done")}</section>`
    : "";
  const activity = view.activity && (view.activity.proposals || view.activity.hires || view.activity.tasks_posted)
    ? `<p class="gw-briefing-activity">Last week you also ${[view.activity.tasks_posted ? `posted ${plural(view.activity.tasks_posted, "task")}` : "", view.activity.proposals ? `received ${plural(view.activity.proposals, "proposal")}` : "", view.activity.hires ? `made ${plural(view.activity.hires, "hire")}` : ""].filter(Boolean).join(", ")}.</p>`
    : "";
  const quiet = view.quiet
    ? `<section class="gw-briefing-panel is-clear"><header><span>A quiet week</span><h2>Nothing is live yet</h2></header><p>When you post a task or hire someone, this briefing fills in every Monday: work done, money moved, and what needs you.</p>${link("/app/jobs/new", "Post a task", "gw-briefing-act is-primary")}</section>`
    : "";
  const past = history.length
    ? `<nav class="gw-briefing-history" aria-label="Earlier briefings"><h2>Earlier briefings</h2><ul>${history.map((item) => `<li>${link(`${BRIEFING_PATH}?week=${encodeURIComponent(item.week_start)}`, escapeHtml(briefingWeekLabel(item)))}</li>`).join("")}</ul></nav>`
    : "";
  return `<article class="gw-briefing" aria-labelledby="gw-briefing-title">
    <header class="gw-briefing-head"><div><span>Last week</span><h2 id="gw-briefing-title">${escapeHtml(view.week || "This week")}</h2></div>${refresh}</header>
    ${status}
    ${summary}
    ${view.quiet ? quiet : `${stats}${activity}
    <div class="gw-briefing-grid"><div>${waiting}${overdue}${risk}</div><div>${coming}${done}</div></div>`}
    <footer class="gw-briefing-foot"><p>A new briefing arrives every Monday morning, in the app and by email. ${link("/app/settings/notifications", "Email settings")}</p>${past}</footer>
  </article>`;
}

/** The empty page before a client's first briefing. */
export function briefingEmptyMarkup({ refreshing = false, message = "" } = {}) {
  return `<section class="gw-briefing gw-briefing-empty" aria-labelledby="gw-briefing-title">
    <header class="gw-briefing-head"><div><span>Ora · Monday briefing</span><h2 id="gw-briefing-title">Your week, every Monday</h2></div></header>
    <p>Every Monday morning Ora sums up last week: work finished, money paid in and held in escrow, anything late or at risk, and the decisions waiting on you, each with a button to act.</p>
    ${message ? `<p class="gw-briefing-message" role="status">${escapeHtml(message)}</p>` : ""}
    <button type="button" class="gw-briefing-act is-primary" data-briefing-refresh ${refreshing ? "disabled aria-busy=\"true\"" : ""}>${refreshing ? "Preparing your briefing…" : "Get this week's briefing now"}</button>
  </section>`;
}

/** The dashboard rail card: the latest briefing at a glance. */
export function briefingCardMarkup(row) {
  if (!row) {
    return `<section class="gw-briefing-card"><span>Monday briefing</span><h2>Your week, every Monday</h2><p>Ora sums up work done, money moved and what needs you. Your first one arrives Monday morning.</p><a href="${BRIEFING_PATH}" data-account-route="${BRIEFING_PATH}">Get it now</a></section>`;
  }
  const view = briefingView(row);
  const unread = !row.read_at;
  const line = view.full && view.summary ? view.summary : `${view.stats[0].value} done · ${view.stats[1].value} paid in · ${view.stats[2].value} in escrow`;
  const flags = [view.overdue.length ? `${view.overdue.length} overdue` : "", view.full && view.atRisk.length ? `${view.atRisk.length} at risk` : "", view.waitingTotal ? `${view.waitingTotal} waiting on you` : ""].filter(Boolean);
  return `<section class="gw-briefing-card${unread ? " is-new" : ""}"><span>Monday briefing${unread ? ' <b>New</b>' : ""}</span><h2>${escapeHtml(view.week)}</h2><p>${escapeHtml(line)}</p>${flags.length ? `<ul>${flags.map((flag) => `<li>${escapeHtml(flag)}</li>`).join("")}</ul>` : ""}<a href="${BRIEFING_PATH}" data-account-route="${BRIEFING_PATH}">Read briefing</a></section>`;
}

/** The latest briefing (or null). Never throws: the dashboard works without it. */
export async function loadLatestBriefing(supabase, userId) {
  try {
    const { data } = await supabase.from("client_briefings").select(COLUMNS).eq("user_id", userId).order("week_start", { ascending: false }).limit(1).maybeSingle();
    return data || null;
  } catch {
    return null;
  }
}

async function requestRefresh(supabase) {
  const { data, error } = await supabase.functions.invoke("client-briefing", { body: { action: "refresh" } });
  if (error) {
    const failure = await functionError(error, "Your briefing couldn't be updated. Try again in a minute.");
    return { ok: false, message: failure.message };
  }
  return { ok: true, refreshed: data?.refreshed !== false };
}

export async function renderBriefingPage(context, { shell, bindRoutes }) {
  const { root, supabase, user, role, path, onNavigate } = context;
  const title = "Monday briefing";
  const eyebrow = "Ora · your week";
  if (role !== "client") {
    swapView(root, shell(title, eyebrow, '<section class="pages-account-panel"><h2>Briefings are for clients</h2><p>The Monday briefing sums up a client\'s tasks, contracts and payments.</p></section>', { role, path }));
    bindRoutes(root, onNavigate);
    return;
  }
  const week = new URLSearchParams(context.search || globalThis.location?.search || "").get("week");
  const state = { refreshing: false, message: "" };

  async function load() {
    const recent = await supabase.from("client_briefings").select(COLUMNS).eq("user_id", user.id).order("week_start", { ascending: false }).limit(9);
    if (recent.error) throw recent.error;
    const rows = recent.data || [];
    const current = (week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? rows.find((row) => row.week_start === week) : null) || rows[0] || null;
    return { current, history: rows.filter((row) => row !== current).slice(0, 8) };
  }

  async function draw() {
    let data;
    try {
      data = await load();
    } catch {
      swapView(root, shell(title, eyebrow, `<section class="pages-account-panel"><h2>We couldn't load your briefing</h2><p>Check your connection and try again.</p><div class="pages-account-button-row"><a href="/app/client" data-account-route="/app/client">Back to dashboard</a></div></section>`, { role, path }));
      bindRoutes(root, onNavigate);
      return;
    }
    const body = data.current
      ? briefingPageMarkup(data.current, { history: data.history, refreshing: state.refreshing, message: state.message })
      : briefingEmptyMarkup(state);
    swapView(root, shell(title, eyebrow, body, { role, path }));
    bindRoutes(root, onNavigate);
    root.querySelector("[data-briefing-refresh]")?.addEventListener("click", () => void refresh());
    // The query only runs once something awaits it.
    if (data.current && !data.current.read_at) supabase.rpc("mark_client_briefing_read", { p_briefing_id: data.current.id }).then(() => {}, () => {});
  }

  async function refresh() {
    state.refreshing = true;
    state.message = "";
    const button = root.querySelector("[data-briefing-refresh]");
    if (button) { button.disabled = true; button.setAttribute("aria-busy", "true"); button.textContent = "Updating…"; }
    const result = await requestRefresh(supabase);
    state.refreshing = false;
    state.message = result.ok ? (result.refreshed ? "Updated with your latest numbers." : "Already up to date: it was updated in the last few minutes.") : result.message;
    await draw();
  }

  swapView(root, shell(title, eyebrow, '<div class="pages-account-status">Loading your briefing…</div>', { role, path }));
  bindRoutes(root, onNavigate);
  await draw();
}
