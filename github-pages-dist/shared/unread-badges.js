// Unread badges for the workspace sidebar, top bar and mobile tab bar.
//
// One get_unread_counts() call returns the Messages and Notifications totals
// (unread messages from people in conversations that are not muted; unread
// notifications). Every other unread counter listens for UNREAD_COUNTS_EVENT.
// Counts refresh on realtime inserts/updates (messages, notifications), when
// the tab becomes visible, when another module announces a read
// ("goworkora:unread-changed"), and on a light 60 s poll as a fallback.

const BADGE_KINDS = Object.freeze({
  "/app/messages": "messages",
  "/app/notifications": "notifications",
});
const KIND_NOUN = Object.freeze({ messages: "unread message", notifications: "unread notification" });
const POLL_MS = 60_000;
const DEBOUNCE_MS = 350;
export const UNREAD_CHANGED_EVENT = "goworkora:unread-changed";
// Broadcast after every refresh so in-page counters (the Messages panel bell,
// the inbox Unread tab) show exactly the badge numbers.
export const UNREAD_COUNTS_EVENT = "goworkora:unread-counts";
// Re-broadcast of each new notification row, so pages can refresh the state
// an admin decision changed (see shared/member-live.js).
export const NOTIFICATION_RECEIVED_EVENT = "goworkora:notification-received";

const state = {
  supabase: null,
  userId: null,
  counts: { messages: 0, notifications: 0 },
  roots: [],
  channel: null,
  pollTimer: null,
  debounceTimer: null,
  requestVersion: 0,
  listeners: null,
};

/** "99+" keeps the badge narrow. */
export function badgeText(count) {
  const value = Math.max(0, Math.trunc(Number(count) || 0));
  return value > 99 ? "99+" : String(value);
}

export function badgeDescription(kind, count) {
  const value = Math.max(0, Math.trunc(Number(count) || 0));
  return `${value} ${KIND_NOUN[kind]}${value === 1 ? "" : "s"}`;
}

function setBadge(element, kind, count, baseLabel) {
  let badge = element.querySelector(":scope > .workspace-unread-badge");
  if (!element.dataset.badgeBaseLabel) {
    element.dataset.badgeBaseLabel = baseLabel;
    element.dataset.badgeHadLabel = element.hasAttribute("aria-label") ? "true" : "false";
  }
  if (!count) {
    badge?.remove();
    if (element.dataset.badgeHadLabel === "true") element.setAttribute("aria-label", element.dataset.badgeBaseLabel);
    else element.removeAttribute("aria-label");
    return;
  }
  if (!badge) {
    badge = document.createElement("b");
    badge.className = "workspace-unread-badge";
    badge.setAttribute("aria-hidden", "true");
    element.append(badge);
  }
  badge.dataset.kind = kind;
  // Pulse once when the count goes up so new activity is noticed.
  const previous = Number(badge.dataset.count || 0);
  badge.dataset.count = String(count);
  if (previous && count > previous) {
    badge.classList.remove("is-new");
    void badge.offsetWidth;
    badge.classList.add("is-new");
    badge.addEventListener("animationend", () => badge.classList.remove("is-new"), { once: true });
  }
  badge.textContent = badgeText(count);
  element.setAttribute("aria-label", `${element.dataset.badgeBaseLabel}, ${badgeDescription(kind, count)}`);
}

/** Paints the current counts onto every Messages / Notifications link in root. */
export function applyUnreadBadges(root, counts = state.counts) {
  if (!root?.querySelectorAll) return;
  root.querySelectorAll('a[data-route="/app/messages"], a[data-route="/app/notifications"]').forEach((link) => {
    const kind = BADGE_KINDS[link.dataset.route];
    const base = link.dataset.badgeBaseLabel || link.getAttribute("aria-label") || link.textContent.trim();
    setBadge(link, kind, counts[kind] || 0, base);
  });
  // Notifications have no mobile tab; the workspace top bar's bell carries
  // that count on every screen size.
}

function paint() {
  state.roots.forEach((root) => applyUnreadBadges(root));
}

async function refreshNow() {
  if (!state.supabase || !state.userId) return;
  const version = ++state.requestVersion;
  const userId = state.userId;
  try {
    const { data, error } = await state.supabase.rpc("get_unread_counts");
    if (error || version !== state.requestVersion || userId !== state.userId) return;
    const row = Array.isArray(data) ? data[0] : data;
    state.counts = {
      messages: Number(row?.unread_messages || 0),
      notifications: Number(row?.unread_notifications || 0),
    };
    paint();
    window.dispatchEvent(new CustomEvent(UNREAD_COUNTS_EVENT, { detail: { ...state.counts } }));
  } catch {
    // Badges are a convenience; a failed refresh keeps the last known counts.
  }
}

/** Debounced refresh; bursts of realtime events cost one RPC. */
export function refreshUnreadBadges() {
  if (!state.userId) return;
  clearTimeout(state.debounceTimer);
  state.debounceTimer = setTimeout(() => void refreshNow(), DEBOUNCE_MS);
}

function teardown() {
  clearTimeout(state.debounceTimer);
  clearInterval(state.pollTimer);
  state.pollTimer = null;
  if (state.channel && state.supabase) {
    try { void state.supabase.removeChannel(state.channel); } catch { /* channel already closed */ }
  }
  state.channel = null;
  if (state.listeners) {
    window.removeEventListener(UNREAD_CHANGED_EVENT, state.listeners.onChanged);
    document.removeEventListener("visibilitychange", state.listeners.onVisible);
    window.removeEventListener("focus", state.listeners.onVisible);
    state.listeners = null;
  }
  state.requestVersion += 1;
  state.counts = { messages: 0, notifications: 0 };
}

function start() {
  const { supabase, userId } = state;
  try {
    state.channel = supabase.channel(`goworkora-unread-${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, refreshUnreadBadges)
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, (payload) => {
        refreshUnreadBadges();
        if (payload?.eventType === "INSERT" && payload.new) window.dispatchEvent(new CustomEvent(NOTIFICATION_RECEIVED_EVENT, { detail: payload.new }));
      })
      .subscribe();
  } catch {
    state.channel = null;
  }
  const onChanged = () => refreshUnreadBadges();
  const onVisible = () => {
    if (document.visibilityState === "visible") refreshUnreadBadges();
  };
  window.addEventListener(UNREAD_CHANGED_EVENT, onChanged);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onVisible);
  state.listeners = { onChanged, onVisible };
  state.pollTimer = setInterval(() => {
    if (document.visibilityState === "visible") void refreshNow();
  }, POLL_MS);
  void refreshNow();
}

/**
 * Call after the workspace chrome renders. Pass userId only for signed-in,
 * onboarded clients and freelancers; null stops realtime and clears badges.
 * @param {{ supabase: any, userId: string | null, roots: Array<Element | null> }} options
 */
export function syncUnreadBadges({ supabase, userId, roots }) {
  state.roots = (roots || []).filter(Boolean);
  const nextUser = userId || null;
  if (nextUser !== state.userId || supabase !== state.supabase) {
    teardown();
    state.supabase = supabase;
    state.userId = nextUser;
    if (nextUser) start();
  } else if (nextUser) {
    refreshUnreadBadges();
  }
  paint();
}

/** Other modules call this after marking messages or notifications read. */
export function announceUnreadChange() {
  window.dispatchEvent(new Event(UNREAD_CHANGED_EVENT));
}
