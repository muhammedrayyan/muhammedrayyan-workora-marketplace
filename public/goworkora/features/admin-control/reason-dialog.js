// Asks for the audit reason right where the action happens: a small modal
// opened by the button that was pressed, instead of a shared field at the top
// of the page. Resolves to the trimmed reason, or null when cancelled.
// With withMemberMessage the dialog also asks for a message to the member
// (sent to them; the reason is not) and resolves to { reason, memberMessage }.

export const MIN_REASON_LENGTH = 10;
export const MAX_REASON_LENGTH = 1000;

export function validateActionReason(value) {
  const text = String(value ?? '').trim();
  if (text.length < MIN_REASON_LENGTH) return `Enter a reason of at least ${MIN_REASON_LENGTH} characters.`;
  if (text.length > MAX_REASON_LENGTH) return `Keep the reason under ${MAX_REASON_LENGTH.toLocaleString('en')} characters.`;
  return '';
}

const escapeText = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function reasonDialogMarkup({ title, detail = '', confirm = 'Confirm', danger = false, withMemberMessage = false, memberMessageLabel = 'Message to the member (optional)', memberMessageRequired = false, checkbox = null } = {}) {
  return `<form method="dialog" class="admin-reason-dialog-form" novalidate>
      <h2 id="admin-reason-dialog-title">${escapeText(title || 'Confirm this action')}</h2>
      ${detail ? `<p id="admin-reason-dialog-detail">${escapeText(detail)}</p>` : ''}
      <label for="admin-reason-dialog-input">Reason (recorded in the audit history)</label>
      <textarea id="admin-reason-dialog-input" name="reason" rows="3" minlength="${MIN_REASON_LENGTH}" maxlength="${MAX_REASON_LENGTH}" required aria-describedby="admin-reason-dialog-error" placeholder="Why is this needed? Other administrators will read this."></textarea>
      ${withMemberMessage ? `<label for="admin-reason-dialog-message">${escapeText(memberMessageLabel)}</label>
      <textarea id="admin-reason-dialog-message" name="member_message" rows="3" maxlength="1000" ${memberMessageRequired ? 'required' : ''} placeholder="The member receives this. Keep it neutral and clear."></textarea>` : ''}
      ${checkbox ? `<label class="admin-reason-dialog-check"><input type="checkbox" id="admin-reason-dialog-check" ${checkbox.checked === false ? '' : 'checked'}> ${escapeText(checkbox.label)}</label>` : ''}
      <p class="admin-reason-dialog-error" id="admin-reason-dialog-error" role="alert"></p>
      <div class="admin-reason-dialog-actions">
        <button type="button" value="cancel" data-reason-cancel>Cancel</button>
        <button type="submit" value="confirm" class="${danger ? 'admin-danger-button' : ''}">${escapeText(confirm)}</button>
      </div>
    </form>`;
}

export function requestActionReason(options = {}) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'admin-reason-dialog';
    dialog.setAttribute('aria-labelledby', 'admin-reason-dialog-title');
    if (options.detail) dialog.setAttribute('aria-describedby', 'admin-reason-dialog-detail');
    dialog.innerHTML = reasonDialogMarkup(options);
    // The Control Centre stylesheet only applies inside .admin-control.
    (document.querySelector('.admin-control') || document.body).append(dialog);
    const input = dialog.querySelector('#admin-reason-dialog-input');
    const messageInput = dialog.querySelector('#admin-reason-dialog-message');
    const checkInput = dialog.querySelector('#admin-reason-dialog-check');
    const error = dialog.querySelector('.admin-reason-dialog-error');
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      if (opener && typeof opener.focus === 'function' && opener.isConnected) opener.focus();
      resolve(value);
    };
    dialog.querySelector('[data-reason-cancel]').addEventListener('click', () => finish(null));
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(null); });
    dialog.querySelector('form').addEventListener('submit', (event) => {
      event.preventDefault();
      const problem = validateActionReason(input.value);
      if (problem) {
        error.textContent = problem;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      if (messageInput) {
        const memberMessage = messageInput.value.trim();
        if (options.memberMessageRequired && memberMessage.length < 5) {
          error.textContent = 'Write the message to the member.';
          messageInput.setAttribute('aria-invalid', 'true');
          messageInput.focus();
          return;
        }
        finish({ reason: input.value.trim(), memberMessage });
        return;
      }
      if (checkInput) {
        finish({ reason: input.value.trim(), checked: checkInput.checked });
        return;
      }
      finish(input.value.trim());
    });
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    input.focus();
  });
}
