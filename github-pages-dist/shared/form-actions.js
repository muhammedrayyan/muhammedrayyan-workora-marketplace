// Every data-entry form gets a way out as well as a way to save. Forms that
// already have Cancel, Discard, Clear, Reset, Undo, Back or Close keep their
// own controls; every other edit form gains "Discard changes" next to its
// save button. It stays disabled until something changes, and it reloads the
// current page so the fields show what is saved, which is also correct after
// a form has saved and stayed on screen.
//
// Skipped: search and filter forms, sign-in and verification forms, dialogs
// (they have their own Cancel), forms with fewer than two fields, and any form
// marked data-no-discard.

const EXIT_LABEL = /\b(cancel|discard|undo|clear|reset|back|close|keep editing)\b/i;
const FIELD_SELECTOR = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=file]), select, textarea';
const enhanced = new WeakSet();

function submitButtonOf(form) {
  return form.querySelector('button[type=submit], button:not([type]), input[type=submit]');
}

function qualifies(form) {
  if (form.closest('[data-no-discard], [role=dialog], dialog, .gw-confirm-backdrop')) return false;
  // Sign-in and verification forms sit in the login dialog (role=dialog) and are skipped above.
  if (form.matches('[role=search]') || form.querySelector('input[type=search]')) return false;
  // A visible code box means a verification step; a hidden one (change password) does not.
  if ([...form.querySelectorAll('[autocomplete=one-time-code]')].some((input) => !input.closest('[hidden]'))) return false;
  if (!submitButtonOf(form)) return false;
  if (form.querySelectorAll(FIELD_SELECTOR).length < 2) return false;
  return ![...form.querySelectorAll('button, a')].some((control) => EXIT_LABEL.test(control.textContent || ''));
}

function enhance(form) {
  enhanced.add(form);
  if (!qualifies(form)) return;
  const submit = submitButtonOf(form);
  const discard = document.createElement('button');
  discard.type = 'button';
  discard.className = 'form-discard';
  discard.textContent = 'Discard changes';
  discard.disabled = true;
  discard.title = 'Nothing to discard yet';
  // Keep both buttons on one row: wrap them when the save button sits directly in the form.
  if (submit.parentElement === form) {
    const row = document.createElement('div');
    row.className = 'form-actions-row';
    submit.before(row);
    row.append(discard, submit);
  } else {
    submit.before(discard);
    submit.parentElement.classList.add('form-actions-row');
  }
  const markChanged = (event) => {
    if (event.target === discard || !event.isTrusted) return;
    discard.disabled = false;
    discard.removeAttribute('title');
  };
  form.addEventListener('input', markChanged);
  form.addEventListener('change', markChanged);
  discard.addEventListener('click', () => {
    discard.disabled = true;
    window.dispatchEvent(new CustomEvent('gw:refresh-route'));
  });
}

function scan(root) {
  if (!(root instanceof Element) && root !== document) return;
  if (root instanceof HTMLFormElement && !enhanced.has(root)) enhance(root);
  root.querySelectorAll?.('form').forEach((form) => { if (!enhanced.has(form)) enhance(form); });
}

/** Watch the page and add Discard changes to edit forms as they render. */
export function startFormActions() {
  scan(document);
  new MutationObserver((records) => {
    for (const record of records) record.addedNodes.forEach(scan);
  }).observe(document.body, { childList: true, subtree: true });
}
