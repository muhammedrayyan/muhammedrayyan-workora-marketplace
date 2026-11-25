// Verifies a fresh authenticator code in place, inside a small dialog, so an
// action interrupted by the step-up window finishes on the same page with the
// administrator's form input intact (no trip to the security page).
// `verify(code)` returns '' on success or a message to show; the promise
// resolves true once verified, false when cancelled. The code is never stored.

export function normalizeAuthenticatorCode(value) {
  const code = String(value ?? '').replace(/\D/g, '');
  return /^\d{6}$/.test(code) ? code : '';
}

const escapeText = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function stepUpDialogMarkup({ windowMinutes = 10 } = {}) {
  return `<form class="admin-reason-dialog-form" novalidate>
      <h2 id="admin-step-up-title">Confirm it's you</h2>
      <p id="admin-step-up-detail">Enter the 6-digit code from your authenticator app to finish this action. Your work on this page is kept. The code unlocks similar actions for ${escapeText(String(windowMinutes))} minutes.</p>
      <label for="admin-step-up-code">Authenticator code</label>
      <input id="admin-step-up-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" pattern="[0-9 ]*" required aria-describedby="admin-step-up-error">
      <p class="admin-reason-dialog-error" id="admin-step-up-error" role="alert"></p>
      <div class="admin-reason-dialog-actions">
        <button type="button" data-step-up-cancel>Cancel</button>
        <button type="submit">Verify and continue</button>
      </div>
    </form>`;
}

export function requestStepUpCode({ verify, windowMinutes = 10 } = {}) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'admin-reason-dialog admin-step-up-dialog';
    dialog.setAttribute('aria-labelledby', 'admin-step-up-title');
    dialog.setAttribute('aria-describedby', 'admin-step-up-detail');
    dialog.innerHTML = stepUpDialogMarkup({ windowMinutes });
    (document.querySelector('.admin-control') || document.body).append(dialog);
    const input = dialog.querySelector('input');
    const error = dialog.querySelector('.admin-reason-dialog-error');
    const submit = dialog.querySelector('button[type="submit"]');
    let settled = false;
    let busy = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      if (opener && typeof opener.focus === 'function' && opener.isConnected) opener.focus();
      resolve(value);
    };
    dialog.querySelector('[data-step-up-cancel]').addEventListener('click', () => finish(false));
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); if (!busy) finish(false); });
    dialog.querySelector('form').addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      const code = normalizeAuthenticatorCode(input.value);
      if (!code) {
        error.textContent = 'Enter the six-digit code from your authenticator app.';
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      busy = true;
      submit.disabled = true;
      submit.textContent = 'Checking…';
      let problem = '';
      try {
        problem = await verify(code);
      } catch {
        problem = 'The code could not be checked. Try again.';
      }
      busy = false;
      submit.disabled = false;
      submit.textContent = 'Verify and continue';
      if (problem) {
        error.textContent = problem;
        input.value = '';
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      finish(true);
    });
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    input.focus();
  });
}
