// Warns before leaving a form with unsaved changes: browser refresh/close
// (beforeunload), in-app links and buttons, and the Back button (popstate).
// A form whose values are kept in memory while the person moves around the
// app (shared/form-memory.js) passes keepsDraft, so only refresh/close warns.
// Only one guard is active at a time; creating a new one replaces the old.
import { confirmDialog } from '../../shared/confirm-dialog.js?v=fl-pages-20261129';

let active = null;

// Registered once, when the module loads. main.js imports this module before
// it adds its own popstate router, so this listener runs first and can keep
// the form on screen when Back is pressed with unsaved changes.
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (event) => { active?.handlePopState(event); });
}

export function disposeUnsavedGuard() {
  active?.dispose();
  active = null;
}

/**
 * @param {{ form: HTMLElement, title?: string, message?: string, extraTriggers?: string }} options
 * extraTriggers: CSS selector for non-link controls that navigate away (for example a home button).
 * keepsDraft: the form remembers its values in-app, so in-app navigation does not ask.
 */
export function createUnsavedGuard({ form, title = 'Leave without saving?', message = 'You have unsaved changes. If you leave now they will be lost.', extraTriggers = '', keepsDraft = false } = {}) {
  disposeUnsavedGuard();
  let dirty = false;
  let bypass = false;
  let guardedUrl = location.href;
  const ask = () => confirmDialog({ title, message, confirmLabel: 'Leave without saving', cancelLabel: 'Keep editing', tone: 'danger' });
  const markDirty = () => { dirty = true; guardedUrl = location.href; };
  const onInput = (event) => { if (event.target?.closest?.('[data-guard-ignore]')) return; markDirty(); };
  const onBeforeUnload = (event) => { if (!dirty) return; event.preventDefault(); event.returnValue = ''; };
  const onClick = async (event) => {
    if (keepsDraft || !dirty || bypass || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target?.closest?.(`a[href]${extraTriggers ? `,${extraTriggers}` : ''}`);
    if (!target || form.contains(target)) return;
    if (target.matches('a[href]')) {
      if (target.target === '_blank' || target.hasAttribute('download')) return;
      const href = target.getAttribute('href') || '';
      if (href === '#' || href.startsWith('javascript:')) return;
    }
    if (target.closest('.gw-confirm-backdrop')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!(await ask())) return;
    dirty = false;
    bypass = true;
    try { target.click(); } finally { bypass = false; }
  };
  const onPopState = async (event) => {
    if (keepsDraft || !dirty) return;
    // Runs before the router: keep the form on screen, restore its URL, then ask.
    event.stopImmediatePropagation();
    history.pushState(history.state, '', guardedUrl);
    if (!(await ask())) return;
    dirty = false;
    history.back();
  };
  form.addEventListener('input', onInput);
  form.addEventListener('change', onInput);
  window.addEventListener('beforeunload', onBeforeUnload);
  document.addEventListener('click', onClick, true);
  const guard = {
    handlePopState: onPopState,
    markDirty,
    markClean() { dirty = false; },
    get dirty() { return dirty; },
    dispose() {
      form.removeEventListener('input', onInput);
      form.removeEventListener('change', onInput);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
      dirty = false;
    },
  };
  active = guard;
  return guard;
}
