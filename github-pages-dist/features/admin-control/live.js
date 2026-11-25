// Live Control Centre: one realtime subscription to admin_live_events
// (signal-only rows, readable only by administrators with the matching read
// permission). Signals are debounced into a single refresh. When realtime is
// unavailable the page falls back to polling while it is visible.

export const LIVE_DEBOUNCE_MS = 1200;
export const LIVE_POLL_MS = 45000;
export const LIVE_CONNECT_TIMEOUT_MS = 10000;

export function createDebouncer(callback, wait = LIVE_DEBOUNCE_MS, timers = globalThis) {
  let handle = null;
  const areas = new Set();
  const trigger = (area) => {
    if (area) areas.add(area);
    if (handle) timers.clearTimeout(handle);
    handle = timers.setTimeout(() => {
      handle = null;
      const batch = [...areas];
      areas.clear();
      callback(batch);
    }, wait);
  };
  trigger.cancel = () => { if (handle) timers.clearTimeout(handle); handle = null; areas.clear(); };
  return trigger;
}

// True when refreshing would throw away something the administrator is
// doing: an open dialog, focus in a form field, or a form edited since the
// last render (marked with data-live-dirty).
export function hasInProgressInput(doc = globalThis.document) {
  if (!doc) return false;
  if (doc.querySelector('dialog[open]')) return true;
  const active = doc.activeElement;
  if (active && active.closest?.('.admin-main') && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) && active.type !== 'checkbox' && active.type !== 'radio') return true;
  return Boolean(doc.querySelector('.admin-main form[data-live-dirty="true"], .admin-main [data-live-dirty="true"]'));
}

// Marks forms the administrator has typed into, so a live refresh waits.
export function trackDirtyForms(root) {
  if (!root) return;
  const mark = (event) => {
    const form = event.target?.closest?.('form');
    if (!form || form.id === 'admin-global-search' || form.id === 'admin-user-finder') return;
    form.dataset.liveDirty = 'true';
  };
  root.addEventListener('input', mark);
  root.addEventListener('change', mark);
}

// Remembers scroll position and which <details> were open, so a refreshed
// page looks the way the administrator left it.
export function captureViewState(doc = globalThis.document, win = globalThis) {
  const main = doc.querySelector('.admin-main');
  return {
    windowY: win.scrollY || 0,
    mainY: main?.scrollTop || 0,
    details: [...doc.querySelectorAll('.admin-page-content details')].map((element) => element.open),
  };
}

export function restoreViewState(view, doc = globalThis.document, win = globalThis) {
  if (!view) return;
  const details = [...doc.querySelectorAll('.admin-page-content details')];
  if (details.length === view.details.length) details.forEach((element, index) => { if (view.details[index] && !element.open) element.open = true; });
  const main = doc.querySelector('.admin-main');
  if (main) main.scrollTop = view.mainY;
  win.scrollTo?.(0, view.windowY);
}

export function liveIndicatorText(status, updatedAt, pending = false) {
  const time = updatedAt ? new Date(updatedAt).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' }) : '';
  if (pending) return 'New updates';
  if (status === 'live') return `Live${time ? ` · updated ${time}` : ''}`;
  if (status === 'polling') return `Auto-refresh${time ? ` · updated ${time}` : ''}`;
  return time ? `Updated ${time}` : 'Connecting…';
}

export function startAdminLive({ supabase, userId, onSignal, onStatus, doc = globalThis.document, timers = globalThis }) {
  let channel = null;
  let pollHandle = null;
  let status = 'connecting';
  let stopped = false;
  const setStatus = (next) => { if (stopped || status === next) return; status = next; onStatus?.(next); };
  const startPolling = () => {
    if (pollHandle || stopped) return;
    pollHandle = timers.setInterval(() => {
      if (!doc || doc.visibilityState === 'visible') onSignal('poll');
    }, LIVE_POLL_MS);
    setStatus('polling');
  };
  const stopPolling = () => { if (pollHandle) timers.clearInterval(pollHandle); pollHandle = null; };
  try {
    channel = supabase.channel(`goworkora-admin-live-${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'admin_live_events' }, (payload) => onSignal(payload?.new?.area || 'unknown'))
      .subscribe((state) => {
        if (state === 'SUBSCRIBED') { stopPolling(); setStatus('live'); }
        else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT' || state === 'CLOSED') startPolling();
      });
  } catch {
    startPolling();
  }
  const fallback = timers.setTimeout(() => { if (status !== 'live') startPolling(); }, LIVE_CONNECT_TIMEOUT_MS);
  // Catch up when the tab becomes visible again.
  const onVisible = () => { if (doc.visibilityState === 'visible') onSignal('visible'); };
  doc?.addEventListener?.('visibilitychange', onVisible);
  return {
    userId,
    get status() { return status; },
    stop() {
      stopped = true;
      timers.clearTimeout(fallback);
      stopPolling();
      doc?.removeEventListener?.('visibilitychange', onVisible);
      if (channel) { try { void supabase.removeChannel(channel); } catch { /* already closed */ } }
    },
  };
}
