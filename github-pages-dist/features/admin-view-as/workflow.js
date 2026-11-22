// Pure helpers for the administrator's read-only "view as user" mode. The
// browser state lives in localStorage so every open tab shows the bar; the
// database is what actually keeps the view read-only.

export const VIEW_AS_STORAGE_KEY = 'goworkora.adminViewAs';
export const VIEW_AS_RETURN_PATH = '/app/admin/view-as';
export const VIEW_AS_MIN_REASON = 10;

export const VIEW_AS_INACTIVE_REASONS = Object.freeze({
  suspended: 'Suspended',
  restricted: 'Restricted',
  email_not_verified: 'Email not verified',
  not_onboarded: 'Onboarding not finished',
  no_recent_activity: 'No activity in 30+ days',
});

export const VIEW_ONLY_MESSAGE = 'Read-only view: changes are switched off while you are viewing this account.';

export function viewAsInactiveReasonLabel(reason) {
  return VIEW_AS_INACTIVE_REASONS[reason] || String(reason || '').replaceAll('_', ' ');
}

export function validateViewAsReason(value) {
  const reason = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (reason.length < VIEW_AS_MIN_REASON) return { ok: false, reason, message: `Explain why you need to view this account (at least ${VIEW_AS_MIN_REASON} characters).` };
  if (reason.length > 1000) return { ok: false, reason, message: 'Keep the reason under 1,000 characters.' };
  return { ok: true, reason, message: '' };
}

export function formatCountdown(milliseconds) {
  const total = Math.max(0, Math.ceil(Number(milliseconds || 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

const isUuid = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));

// Only a well-formed state is trusted; anything else is treated as absent.
export function normalizeViewAsState(value) {
  if (!value || typeof value !== 'object') return null;
  const expiresAt = Date.parse(value.expiresAt);
  if (!isUuid(value.viewId) || !Number.isFinite(expiresAt)) return null;
  const admin = value.adminSession;
  if (!admin || typeof admin.access_token !== 'string' || typeof admin.refresh_token !== 'string') return null;
  return {
    viewId: value.viewId,
    expiresAt: new Date(expiresAt).toISOString(),
    target: {
      id: isUuid(value.target?.id) ? value.target.id : '',
      name: String(value.target?.name || 'this account').slice(0, 120),
      role: value.target?.role === 'client' ? 'client' : 'freelancer',
    },
    adminSession: { access_token: admin.access_token, refresh_token: admin.refresh_token },
    adminUserId: isUuid(value.adminUserId) ? value.adminUserId : '',
  };
}

export function readViewAsState(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(VIEW_AS_STORAGE_KEY);
    return raw ? normalizeViewAsState(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeViewAsState(state, storage = globalThis.localStorage) {
  const normalized = normalizeViewAsState(state);
  if (!normalized) throw new Error('The account view could not be prepared.');
  storage.setItem(VIEW_AS_STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}

export function clearViewAsState(storage = globalThis.localStorage) {
  try { storage?.removeItem(VIEW_AS_STORAGE_KEY); } catch { /* storage unavailable */ }
}

export function viewAsRemaining(state, now = Date.now()) {
  return state ? Date.parse(state.expiresAt) - now : 0;
}

// Error bodies from PostgREST, Storage and the Edge Functions all carry one of
// these markers when the read-only guard refused a request.
export function viewOnlyErrorKind(text) {
  const value = String(text || '');
  if (/workora_view_ended|account view has ended/i.test(value)) return 'ended';
  if (/workora_view_only|view_only_session|read-only view of the account/i.test(value)) return 'blocked';
  return '';
}

// Background bookkeeping writes (read receipts, recently viewed, analytics)
// are refused like any other write, but the member did not ask for them, so
// they are refused quietly instead of flashing the read-only notice.
const PASSIVE_WRITE_PATHS = [
  /\/rest\/v1\/recently_viewed_jobs(?:\?|$)/,
  /\/rest\/v1\/notifications(?:\?|$)/,
  /\/rest\/v1\/rpc\/(?:mark_conversation_read|mark_notification_read|mark_all_notifications_read|record_analytics_event|record_admin_access_attempt)(?:\?|$)/,
];

export function isPassiveViewAsWrite(url) {
  const value = String(url || '');
  return PASSIVE_WRITE_PATHS.some((pattern) => pattern.test(value));
}

export function viewAsDestination(role) {
  return role === 'client' ? '/app/client' : '/app/freelancer';
}

export function viewAsBarMarkup(state, remainingMs, esc) {
  return `<div class="view-as-bar" role="status" aria-live="polite" data-view-as-bar>
    <span class="view-as-bar-dot" aria-hidden="true"></span>
    <p><strong>Viewing as ${esc(state.target.name)}</strong> <span>(read-only)</span> · <span>ends in <time data-view-as-countdown>${esc(formatCountdown(remainingMs))}</time></span></p>
    <span class="view-as-bar-flash" data-view-as-flash hidden></span>
    <button type="button" data-view-as-exit>Exit</button>
  </div>`;
}
