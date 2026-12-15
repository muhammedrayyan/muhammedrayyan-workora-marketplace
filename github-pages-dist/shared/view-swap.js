// Calm page redraws. Every workspace page draws itself by replacing its HTML,
// and redraws after each action (save, pause, approve, filter…). swapView()
// makes that redraw feel like nothing moved:
//   - the same page (same address and title) keeps its scroll, open sections, focus and
//     inner scroll boxes; a new page starts at the top
//   - a "Loading…" placeholder for the page already showing is skipped, so
//     the content doesn't blink away and the page doesn't shrink to the top
//   - entrance animations don't replay on a redraw
//   - a new success or error message drawn out of view shows as a toast
//     instead of the page jumping to it
//   - pages are cached for this visit: going back to one shows the last copy
//     at once (read-only for a moment) while the fresh copy loads
//   - after a browser refresh, or Back and Forward, each page returns to where
//     the person was: scroll, open sections, the chosen tab and unsaved typing.
//     That is kept in sessionStorage, so it ends with the tab and is cleared on
//     sign-out (forgetViews)
// The signed-in sky is kept by ambient.js, which re-attaches its canvas as
// soon as a redraw removes it.

const ENTRANCE = new Set(['nx-rise', 'gw-rise', 'ws-rise-in', 'ws-fade-in', 'ws-fill-in', 'gw-chrome-fade']);
const MESSAGE = '[role="status"], [role="alert"]';
const RESTORE_FOR_MS = 8000;
const LOADING_GRACE_MS = 8000;
const CACHE_SIZE = 24;
const STORE = 'gw.view.';
const TEXT_FIELD = /^(text|email|number|url|search|tel|date|time|month|week|datetime-local)$/;

// The last page drawn and where the person was on it. Kept outside the root
// because some routes rebuild their root element on a redraw.
const last = { key: '', heading: '', top: 0, want: null, root: null };
let listening = false;
// Pages drawn this visit, newest last; cleared on sign-out or a change of account.
const cache = new Map();
let scope = '';
// The page to put back as it was (after a refresh, or Back/Forward), and what
// is still to restore once its real content (not a placeholder) is drawn.
let restoreKey = '';
let pending = null;
let persistTimer = 0;

function viewKey() {
  const { pathname = '/', search = '', hash = '' } = globalThis.location || {};
  return `${pathname}${search}${hash}`;
}

/** The element that scrolls this page: a full-screen layer, or the window. */
function scrollerOf(root) {
  const style = getComputedStyle(root);
  return style.position === 'fixed' && /(auto|scroll)/.test(style.overflowY) ? root : null;
}
const readTop = (box) => (box ? box.scrollTop : globalThis.scrollY || 0);
function writeTop(box, top) {
  if (box) box.scrollTop = top;
  else globalThis.scrollTo(0, top);
}

function listen() {
  if (listening) return;
  listening = true;
  // Remember the position as the person scrolls; a redraw may arrive after the
  // old root is already gone.
  document.addEventListener('scroll', (event) => {
    const target = event.target === document ? null : event.target;
    if (target && !target.isConnected) return;
    if (target && !target.matches?.('[data-view]')) return;
    if (viewKey() === last.key) { last.top = readTop(target); schedulePersist(); }
  }, { capture: true, passive: true });
  // Once the person scrolls themselves, stop putting them back.
  const cancel = () => { last.want = null; };
  for (const type of ['wheel', 'touchmove', 'keydown']) document.addEventListener(type, cancel, { capture: true, passive: true });
  // Open sections, tabs and typing are saved as they change, and once more as the page goes away.
  for (const type of ['input', 'toggle', 'click']) document.addEventListener(type, schedulePersist, { capture: true, passive: true });
  globalThis.addEventListener('pagehide', persist);
  // Back and Forward return to where the person was on that page.
  globalThis.addEventListener('popstate', () => { restoreKey = viewKey(); });
}

/* Remembering a page across a refresh ------------------------------------- */
const storage = () => { try { return globalThis.sessionStorage || null; } catch { return null; } };
function readSaved(key) {
  try { return JSON.parse(storage()?.getItem(STORE + key) || 'null'); } catch { return null; }
}

function snapshot(root) {
  const tab = root.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim().replace(/\s+\d+$/, '') || '';
  const open = [...root.querySelectorAll('details[open]')].map((details) => details.id || details.querySelector('summary')?.textContent.trim() || '').filter(Boolean);
  // Only what was typed and not yet saved: fields that differ from what the page drew.
  const drafts = [...root.querySelectorAll('input, textarea')]
    .filter((field) => (field.tagName === 'TEXTAREA' || TEXT_FIELD.test(field.type)) && !field.closest('[data-memory-ignore]') && field.value !== field.defaultValue)
    .map((field) => [describe(field, root), field.value.slice(0, 20_000)]).filter(([selector]) => selector);
  return { top: readTop(scrollerOf(root)), open, tab, drafts };
}

function persist() {
  clearTimeout(persistTimer);
  persistTimer = 0;
  const root = last.root;
  if (!root?.isConnected || root.dataset.view !== viewKey() || root.hasAttribute('data-cached')) return;
  try { storage()?.setItem(STORE + root.dataset.view, JSON.stringify(snapshot(root))); } catch { /* storage full or blocked */ }
}
function schedulePersist() {
  if (!persistTimer) persistTimer = setTimeout(persist, 300);
}

/**
 * Puts back open sections, the chosen tab and unsaved typing from a snapshot.
 * Returns false while the page has not drawn its tabs yet, to try again on the next draw.
 */
function applySaved(root, saved) {
  if (saved.tab && !root.querySelector('[role="tab"]')) return false;
  const open = new Set(saved.open || []);
  root.querySelectorAll('details').forEach((details) => { if (open.has(details.id || details.querySelector('summary')?.textContent.trim() || '')) details.open = true; });
  for (const [selector, value] of saved.drafts || []) {
    let field = null;
    try { field = root.querySelector(selector); } catch { /* selector from an older version */ }
    if (!field || field.value !== field.defaultValue || field.value === value) continue;
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (saved.tab) {
    const tab = [...root.querySelectorAll('[role="tab"]')].find((element) => element.textContent.trim().replace(/\s+\d+$/, '') === saved.tab);
    // Clicking it lets the page draw that tab the usual way; the scroll is kept.
    if (tab && tab.getAttribute('aria-selected') !== 'true') setTimeout(() => tab.click(), 0);
  }
  return true;
}

/** The page the person is on before a refresh is put back as it was. */
function reloadedKey() {
  try { return performance.getEntriesByType('navigation')[0]?.type === 'reload' ? viewKey() : ''; } catch { return ''; }
}

/** Call when the signed-in account (or a view-as session) changes; drops cached pages. */
export function setViewScope(next) {
  if (String(next) === scope) return;
  scope = String(next);
  cache.clear();
}

/** Forget every cached page and saved position, e.g. on sign-out. */
export function forgetViews() {
  cache.clear();
  const store = storage();
  if (!store) return;
  try { Object.keys(store).filter((name) => name.startsWith(STORE)).forEach((name) => store.removeItem(name)); } catch { /* blocked */ }
}

/* What to carry across a redraw ------------------------------------------ */
function describe(element, root) {
  if (!element || element === root || !root.contains(element)) return '';
  if (element.id) return `#${CSS.escape(element.id)}`;
  const tag = element.tagName.toLowerCase();
  const name = element.getAttribute('name');
  if (name) {
    const value = element.type === 'radio' || element.type === 'checkbox' ? `[value="${CSS.escape(element.value)}"]` : '';
    return `${tag}[name="${CSS.escape(name)}"]${value}`;
  }
  const data = [...element.attributes].filter((attribute) => attribute.name.startsWith('data-') && attribute.value).slice(0, 2);
  return data.length ? tag + data.map((attribute) => `[${attribute.name}="${CSS.escape(attribute.value)}"]`).join('') : '';
}

function capture(root) {
  const focused = document.activeElement;
  const focus = describe(focused, root);
  const selection = focus && typeof focused.selectionStart === 'number' ? [focused.selectionStart, focused.selectionEnd] : null;
  const open = [...root.querySelectorAll('details')].map((details) => [details.id || details.querySelector('summary')?.textContent.trim() || '', details.open]).filter(([key]) => key);
  const boxes = [...root.querySelectorAll('[id]')].filter((element) => element.scrollTop > 0 || element.scrollLeft > 0).map((element) => [element.id, element.scrollTop, element.scrollLeft]);
  const messages = new Set([...root.querySelectorAll(MESSAGE)].map((element) => element.textContent.trim()));
  return { focus, selection, open, boxes, messages };
}

function restore(root, saved) {
  const byKey = new Map(saved.open);
  root.querySelectorAll('details').forEach((details) => {
    const key = details.id || details.querySelector('summary')?.textContent.trim() || '';
    if (byKey.has(key)) details.open = byKey.get(key);
  });
  for (const [id, top, left] of saved.boxes) {
    const element = root.querySelector(`#${CSS.escape(id)}`);
    if (element) { element.scrollTop = top; element.scrollLeft = left; }
  }
  if (saved.focus && (!document.activeElement || document.activeElement === document.body)) {
    const element = root.querySelector(saved.focus);
    if (element && !element.disabled) {
      element.focus({ preventScroll: true });
      if (saved.selection) try { element.setSelectionRange(...saved.selection); } catch { /* not a text field */ }
    }
  }
}

/** Ends the entrance animations of a redraw at their final frame. */
function settle(root) {
  if (typeof root.getAnimations !== 'function') return;
  for (const animation of root.getAnimations({ subtree: true })) {
    if (ENTRANCE.has(animation.animationName)) animation.finish();
  }
}

function inView(element) {
  const box = element.getBoundingClientRect();
  return box.bottom > 0 && box.top < (globalThis.innerHeight || 0) && box.width > 0;
}

// Words the pages use for a title or status while their data loads.
const LOADING = /^(Loading|Opening|Checking|Preparing|Retrieving)\b/;

/** True when the HTML is only a "Loading…" / "Opening contracts" placeholder for a page. */
function isPlaceholder(template) {
  const content = template.content;
  const heading = content.querySelector('h1');
  if (heading && LOADING.test(heading.textContent.trim())) return true;
  const statuses = content.querySelectorAll('.pages-account-status');
  return statuses.length === 1 && LOADING.test(statuses[0].textContent.trim()) && !content.querySelector('form, section');
}

/* Toast ------------------------------------------------------------------- */
let toastTimer = 0;
/** A short message at the bottom of the screen. kind: 'success' | 'error' | 'info'. */
export function showToast(message, kind = 'success') {
  const text = String(message || '').trim();
  if (!text) return;
  let toast = document.querySelector('.gw-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'gw-toast';
    document.body.append(toast);
  }
  toast.dataset.kind = kind;
  toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  toast.textContent = text;
  toast.classList.remove('is-shown');
  void toast.offsetWidth;
  toast.classList.add('is-shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('is-shown'), kind === 'error' ? 7000 : 4000);
}

function kindOf(element) {
  const label = String(element.className || '');
  if (/success|\bok\b|done/.test(label) || /^✓/.test(element.textContent.trim())) return 'success';
  if (/error|danger|warn/.test(label) || element.getAttribute('role') === 'alert') return 'error';
  return 'info';
}

/**
 * Replaces root's content with html. Returns false when a placeholder was
 * skipped because the page is already showing.
 */
export function swapView(root, html) {
  if (!listening) { listen(); restoreKey = reloadedKey(); }
  const key = viewKey();
  const same = last.key === key && root.dataset.view === key && root.childElementCount > 0 && !root.hasAttribute('data-cached');
  let template = document.createElement('template');
  template.innerHTML = html;
  let placeholder = isPlaceholder(template);
  const box = scrollerOf(root);

  if (same && placeholder) {
    // Keep what's on screen while the fresh copy loads.
    root.setAttribute('aria-busy', 'true');
    clearTimeout(root.__gwBusy);
    root.__gwBusy = setTimeout(() => root.removeAttribute('aria-busy'), LOADING_GRACE_MS);
    return false;
  }
  // Coming back to a page seen this visit: show the last copy instead of "Loading…".
  let cached = false;
  if (placeholder && cache.has(key)) {
    template = document.createElement('template');
    template.innerHTML = cache.get(key);
    placeholder = false;
    cached = true;
  }
  const heading = (template.content.querySelector('h1') || template.content.querySelector('h2'))?.textContent.trim() || '';
  // A different title at the same address is the next step of a flow, not a redraw.
  const sameAddress = last.key === key && (placeholder || last.heading === heading);

  if (last.key && last.key !== key) persist();
  const top = same ? readTop(box) : last.top;
  const saved = same && sameAddress ? capture(root) : null;
  root.replaceChildren(template.content);
  root.dataset.view = key;
  clearTimeout(root.__gwBusy);
  if (cached) {
    // Read-only until the fresh copy replaces it, so nothing acts on old data.
    root.setAttribute('data-cached', '');
    root.setAttribute('aria-busy', 'true');
    root.__gwBusy = setTimeout(() => { root.removeAttribute('data-cached'); root.removeAttribute('aria-busy'); }, LOADING_GRACE_MS);
  } else {
    root.removeAttribute('data-cached');
    root.removeAttribute('aria-busy');
    if (!placeholder) {
      cache.delete(key);
      cache.set(key, html);
      if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
    }
  }

  // After a refresh or Back/Forward: bring back where the person was.
  if (restoreKey === key) {
    restoreKey = '';
    const back = readSaved(key);
    if (back) {
      last.want = { key, top: back.top || 0, until: Date.now() + RESTORE_FOR_MS };
      pending = { key, saved: back, until: Date.now() + RESTORE_FOR_MS };
    }
  }
  if (pending && (pending.key !== key || Date.now() > pending.until)) pending = null;
  if (pending && !placeholder && !cached && applySaved(root, pending.saved)) pending = null;

  const wanted = last.want && last.want.key === key && Date.now() < last.want.until ? last.want.top : null;
  if (sameAddress) {
    // A redraw of the page the person is on: keep their place.
    if (saved) restore(root, saved);
    settle(root);
    const want = wanted === null ? top : Math.max(top, wanted);
    writeTop(box, want);
    const reached = readTop(box);
    last.want = reached + 4 < want ? { key, top: want, until: last.want?.until || Date.now() + RESTORE_FOR_MS } : null;
    last.top = reached;
    // A new message drawn out of view (e.g. "Task paused." at the top).
    const fresh = [...root.querySelectorAll(MESSAGE)].find((element) => {
      const text = element.textContent.trim();
      return text && !LOADING.test(text) && !saved?.messages.has(text) && !inView(element);
    });
    if (fresh && saved) showToast(fresh.textContent.trim(), kindOf(fresh));
  } else {
    // A new page starts at the top, unless it is being put back as it was.
    writeTop(box, wanted || 0);
    const reached = readTop(box);
    if (!wanted || reached + 4 >= wanted) last.want = null;
    last.top = reached;
  }
  last.key = key;
  last.root = root;
  if (!placeholder) last.heading = heading;
  return true;
}
