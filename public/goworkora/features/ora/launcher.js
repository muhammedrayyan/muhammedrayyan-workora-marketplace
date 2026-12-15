// Ask Ora launcher: the global ⌘K / Ctrl K shortcut, the "Ask Ora" button in
// the client's top bar and a compact floating button on phones. It is tiny on
// purpose; the panel (experience.js) is only downloaded the first time Ora is
// opened. main.js calls syncOraLauncher() on every route render and sign-in
// change. Ora is live for signed-in, onboarded clients and freelancers, and for
// administrators inside the admin console (behind their authenticator code);
// never signed out, never in an admin "view as" session.
import { loadClientFeatureFlags } from '../../shared/payment-mode.js';
import { isMacPlatform, isOraShortcut, oraContextFromPath, shortcutLabel, shortcutSpoken } from './workflow.js?v=fl-pages-20261129';

export const ORA_FLAG = 'ask_ora';
const PANEL_MODULE = './experience.js?v=fl-pages-20261129';
const MARK = '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 2.5l1.9 5.6 5.6 1.9-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9L12 2.5z"/><path d="M18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z" opacity=".7"/></svg>';

const launcher = {
  enabled: false,
  userId: '',
  supabase: null,
  onNavigate: null,
  getPath: () => globalThis.location?.pathname || '/',
  isMac: isMacPlatform(),
  panel: null,
  loading: null,
  listening: false,
  // The ask_ora feature flag: null until read, then true or false.
  flag: null,
  flagLoading: false,
  lastSync: null,
};

const context = () => oraContextFromPath(launcher.getPath());

function headerButtonMarkup() {
  const label = shortcutLabel(launcher.isMac);
  return `<button type="button" class="ora-launch" data-ora-launch aria-haspopup="dialog" aria-expanded="false" aria-controls="ora-panel" aria-keyshortcuts="${launcher.isMac ? 'Meta+K' : 'Control+K'}" title="Ask Ora (${shortcutSpoken(launcher.isMac)})">${MARK}<span class="ora-launch-label">Ask Ora</span><kbd>${label}</kbd></button>`;
}

/** Puts the header button in the client top bar (it is rebuilt when the member changes). */
function syncHeaderButton() {
  const actions = document.querySelector('#workspace-topbar .workspace-topbar-actions');
  const existing = document.querySelectorAll('[data-ora-launch]');
  if (!launcher.enabled) { existing.forEach((button) => button.remove()); return; }
  if (!actions || actions.querySelector('[data-ora-launch]')) return;
  actions.insertAdjacentHTML('afterbegin', headerButtonMarkup());
  actions.querySelector('[data-ora-launch]').addEventListener('click', (event) => toggleOra({ opener: event.currentTarget }));
}

function syncFloatingButton() {
  let fab = document.querySelector('#ora-fab');
  if (!launcher.enabled) { fab?.remove(); return; }
  if (fab) return;
  fab = document.createElement('button');
  fab.type = 'button';
  fab.id = 'ora-fab';
  fab.className = 'ora-fab';
  fab.dataset.oraFab = '';
  fab.setAttribute('aria-haspopup', 'dialog');
  fab.setAttribute('aria-expanded', 'false');
  fab.setAttribute('aria-controls', 'ora-panel');
  fab.setAttribute('aria-label', 'Ask Ora');
  fab.innerHTML = `${MARK}<span>Ora</span>`;
  fab.addEventListener('click', () => toggleOra({ opener: fab }));
  document.body.append(fab);
}

function setExpanded(open) {
  document.querySelectorAll('[data-ora-launch],[data-ora-fab]').forEach((button) => button.setAttribute('aria-expanded', open ? 'true' : 'false'));
  document.documentElement.toggleAttribute('data-ora-open', open);
}

function onKeydown(event) {
  if (!isOraShortcut(event, launcher.isMac)) return;
  if (!launcher.enabled) return;
  // Keep the browser's own Ctrl+K (search bar) from firing, even inside fields.
  event.preventDefault();
  if (event.repeat) return;
  void toggleOra({ opener: document.activeElement });
}

async function loadPanel() {
  if (launcher.panel) return launcher.panel;
  if (!launcher.loading) {
    launcher.loading = import(PANEL_MODULE).then(({ createOraPanel }) => {
      if (!launcher.enabled) return null;
      launcher.panel = createOraPanel({
        supabase: launcher.supabase,
        userId: launcher.userId,
        isMac: launcher.isMac,
        getContext: context,
        onNavigate: (path) => launcher.onNavigate?.(path),
        onOpenChange: setExpanded,
      });
      return launcher.panel;
    }).finally(() => { launcher.loading = null; });
  }
  return launcher.loading;
}

/** Opens Ora, or closes it when it is already open. */
export async function toggleOra({ opener = null } = {}) {
  if (!launcher.enabled) return;
  if (launcher.panel?.isOpen()) { launcher.panel.close(); return; }
  const panel = await loadPanel();
  if (panel && launcher.enabled) panel.open({ opener });
}

export async function openOra({ opener = null, message = '' } = {}) {
  if (!launcher.enabled) return;
  const panel = await loadPanel();
  if (!panel || !launcher.enabled) return;
  panel.open({ opener });
  if (message) panel.send(message);
}

function teardownPanel() {
  launcher.panel?.destroy();
  launcher.panel = null;
  setExpanded(false);
}

/**
 * Called by main.js after each route render and auth change.
 * `enabled` must already exclude signed-out visitors, members still onboarding and
 * view-as sessions.
 */
export function syncOraLauncher(options = {}) {
  const { enabled, userId = '', supabase, onNavigate, getPath } = options;
  launcher.lastSync = options;
  const eligible = Boolean(enabled && userId && supabase);
  // Administrators can switch Ora off with the ask_ora flag; the panel then stays hidden.
  if (eligible && launcher.flag === null && !launcher.flagLoading) {
    launcher.flagLoading = true;
    loadClientFeatureFlags(supabase).then((flags) => {
      launcher.flag = flags?.[ORA_FLAG] === true;
    }).catch(() => { launcher.flag = false; }).finally(() => {
      launcher.flagLoading = false;
      if (launcher.lastSync) syncOraLauncher(launcher.lastSync);
    });
  }
  const nextEnabled = eligible && launcher.flag === true;
  // A different account (or none) never sees the previous conversation.
  if (launcher.panel && (!nextEnabled || launcher.userId !== userId)) teardownPanel();
  launcher.enabled = nextEnabled;
  launcher.userId = nextEnabled ? userId : '';
  if (supabase) launcher.supabase = supabase;
  if (onNavigate) launcher.onNavigate = onNavigate;
  if (getPath) launcher.getPath = getPath;
  if (!launcher.listening) {
    // Capture phase on window: fires before field and page handlers, so the
    // shortcut works while typing in any input or textarea.
    globalThis.addEventListener('keydown', onKeydown, true);
    // Other pages open Ora with an event instead of importing this module: main.js
    // imports it under a build-specific cache key, so a second import would be a
    // separate, never-enabled copy.
    globalThis.addEventListener('gw:open-ora', (event) => void openOra({ opener: event.detail?.opener || null }));
    launcher.listening = true;
  }
  document.documentElement.toggleAttribute('data-ora', nextEnabled);
  syncHeaderButton();
  syncFloatingButton();
  launcher.panel?.routeChanged(context());
}

/** For tests and the Hire-with-AI hint. */
export function oraShortcutLabel() {
  return shortcutLabel(launcher.isMac);
}
