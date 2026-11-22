// Browser side of the administrator's read-only "view as user" mode.
//
// start: the admin-view-as Edge Function returns a session for the target.
//   The administrator's own tokens are put aside, the target session is
//   installed and the app reloads as that user.
// bar: a fixed gold bar shows who is being viewed and a countdown.
// exit/expiry: the view is ended server-side (its auth session and refresh
//   token are deleted), the administrator session is restored and the admin
//   returns to the View as user list.
//
// The browser never decides what is allowed: the database refuses every write
// from a view session. This module only explains those refusals politely.
import {
  VIEW_AS_RETURN_PATH,
  VIEW_ONLY_MESSAGE,
  clearViewAsState,
  formatCountdown,
  isPassiveViewAsWrite,
  readViewAsState,
  viewAsBarMarkup,
  viewAsDestination,
  viewAsRemaining,
  viewOnlyErrorKind,
  writeViewAsState,
} from './workflow.js';

const BLOCKED_EVENT = 'goworkora:view-only-blocked';
let barTimer = null;
let exiting = null;

const esc = (value) => {
  const node = document.createElement('span');
  node.textContent = value ?? '';
  return node.innerHTML;
};

// Wraps fetch for the Supabase client. Responses are never changed; refusals
// from the read-only guard only raise an event so the bar can explain them.
export function createViewAsAwareFetch(baseFetch = globalThis.fetch.bind(globalThis)) {
  return async (input, init) => {
    const response = await baseFetch(input, init);
    if (response.status >= 400 && readViewAsState()) {
      try {
        const kind = viewOnlyErrorKind(await response.clone().text());
        const url = typeof input === 'string' ? input : input?.url;
        if (kind === 'blocked' && isPassiveViewAsWrite(url)) return response;
        if (kind) globalThis.dispatchEvent?.(new CustomEvent(BLOCKED_EVENT, { detail: { kind } }));
      } catch { /* body unreadable */ }
    }
    return response;
  };
}

async function invokeViewAs(supabaseUrl, publishableKey, token, body) {
  const response = await fetch(`${supabaseUrl.replace(/\/$/, '')}/functions/v1/admin-view-as`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, apikey: publishableKey },
    body: JSON.stringify(body),
  });
  let payload = {};
  try { payload = await response.json(); } catch { payload = {}; }
  if (!response.ok) {
    const error = new Error(payload.message || 'The account view service could not complete this request.');
    // Refusals (bad reason, admin target, missing permission) carry a message
    // written for administrators; P0001 lets the Control Centre show it as is.
    error.code = response.status >= 400 && response.status < 500 && payload.message ? 'P0001' : (payload.error || String(response.status));
    error.reason = payload.error || '';
    error.status = response.status;
    throw error;
  }
  return payload;
}

export async function startAdminViewAs({ supabase, supabaseUrl, publishableKey, targetUserId, reason }) {
  const current = await supabase.auth.getSession();
  const adminSession = current.data?.session;
  if (!adminSession) throw new Error('Your administrator session has expired. Sign in again.');
  if (readViewAsState()) throw new Error('Exit the current account view before starting another.');
  const result = await invokeViewAs(supabaseUrl, publishableKey, adminSession.access_token, {
    action: 'start', targetUserId, reason,
  });
  writeViewAsState({
    viewId: result.viewId,
    expiresAt: result.expiresAt,
    target: result.target,
    adminUserId: adminSession.user?.id,
    adminSession: { access_token: adminSession.access_token, refresh_token: adminSession.refresh_token },
  });
  const switched = await supabase.auth.setSession(result.session);
  if (switched.error) {
    // Put the administrator back and close the half-started view.
    const state = readViewAsState();
    clearViewAsState();
    await supabase.auth.setSession(state.adminSession);
    await invokeViewAs(supabaseUrl, publishableKey, state.adminSession.access_token, { action: 'end', viewId: result.viewId }).catch(() => {});
    throw new Error('The account view could not be opened. Try again.');
  }
  globalThis.location.assign(viewAsDestination(result.target?.role));
}

export function exitAdminViewAs({ supabase, supabaseUrl, publishableKey, reason = 'exit' }) {
  if (exiting) return exiting;
  exiting = (async () => {
    const state = readViewAsState();
    if (!state) return;
    stopBar();
    const viewToken = (await supabase.auth.getSession().catch(() => null))?.data?.session?.access_token || '';
    let ended = false;
    if (viewToken && viewToken !== state.adminSession.access_token) {
      ended = await invokeViewAs(supabaseUrl, publishableKey, viewToken, { action: 'end', viewId: state.viewId, endReason: reason })
        .then(() => true).catch(() => false);
    }
    clearViewAsState();
    const restored = await supabase.auth.setSession(state.adminSession);
    if (!restored.error && !ended) {
      const token = restored.data?.session?.access_token;
      if (token) await invokeViewAs(supabaseUrl, publishableKey, token, { action: 'end', viewId: state.viewId, endReason: reason }).catch(() => {});
    }
    if (restored.error) await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    globalThis.location.assign(restored.error ? '/' : VIEW_AS_RETURN_PATH);
  })().finally(() => { exiting = null; });
  return exiting;
}

function stopBar() {
  clearInterval(barTimer);
  barTimer = null;
  document.querySelector('[data-view-as-bar]')?.remove();
  document.documentElement.classList.remove('is-viewing-as');
}

function flash(message) {
  const element = document.querySelector('[data-view-as-flash]');
  if (!element) return;
  element.textContent = message;
  element.hidden = false;
  clearTimeout(flash.timer);
  flash.timer = setTimeout(() => { element.hidden = true; }, 6000);
}

function renderBar(context) {
  const state = readViewAsState();
  if (!state) { stopBar(); return; }
  const remaining = viewAsRemaining(state);
  if (remaining <= 0) { void exitAdminViewAs({ ...context, reason: 'expired' }); return; }
  let bar = document.querySelector('[data-view-as-bar]');
  if (!bar) {
    document.body.insertAdjacentHTML('afterbegin', viewAsBarMarkup(state, remaining, esc));
    bar = document.querySelector('[data-view-as-bar]');
    bar.querySelector('[data-view-as-exit]').addEventListener('click', (event) => {
      event.currentTarget.disabled = true;
      event.currentTarget.textContent = 'Exiting…';
      void exitAdminViewAs(context);
    });
  }
  document.documentElement.classList.add('is-viewing-as');
  clearInterval(barTimer);
  barTimer = setInterval(() => {
    const current = readViewAsState();
    if (!current) { stopBar(); return; }
    const left = viewAsRemaining(current);
    const clock = document.querySelector('[data-view-as-countdown]');
    if (clock) clock.textContent = formatCountdown(left);
    if (left <= 0) void exitAdminViewAs({ ...context, reason: 'expired' });
  }, 1000);
}

// Called once at boot, before the app restores the signed-in user.
export async function initAdminViewAs({ supabase, supabaseUrl, publishableKey }) {
  const context = { supabase, supabaseUrl, publishableKey };
  globalThis.addEventListener?.(BLOCKED_EVENT, (event) => {
    if (event.detail?.kind === 'ended') void exitAdminViewAs({ ...context, reason: 'expired' });
    else flash(VIEW_ONLY_MESSAGE);
  });
  globalThis.addEventListener?.('storage', (event) => {
    if (event.key !== 'goworkora.adminViewAs') return;
    if (event.newValue) renderBar(context); else stopBar();
  });
  supabase.auth.onAuthStateChange((event) => {
    // The view session was signed out (expired or ended elsewhere): go back
    // to the administrator instead of a signed-out page.
    if (event === 'SIGNED_OUT' && readViewAsState()) setTimeout(() => void exitAdminViewAs(context), 0);
  });
  const state = readViewAsState();
  if (!state) return false;
  if (viewAsRemaining(state) <= 0) { await exitAdminViewAs({ ...context, reason: 'expired' }); return true; }
  renderBar(context);
  return true;
}

export function isViewingAs() {
  return Boolean(readViewAsState());
}
