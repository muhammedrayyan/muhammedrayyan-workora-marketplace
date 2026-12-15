// Accessible in-app confirmation dialog used instead of window.confirm().
// Every string is written with textContent, so callers may pass user or
// database values without escaping them first.

let activeDialog = null;

/**
 * @param {{ title: string, message?: string, confirmLabel?: string, cancelLabel?: string, tone?: "default" | "danger", reason?: { label: string, minLength?: number, placeholder?: string } }} options
 * @returns {Promise<boolean|string>} true when the person confirms; with `reason`, the trimmed reason (false when cancelled).
 */
export function confirmDialog({
  title,
  message = "",
  confirmLabel = "Continue",
  cancelLabel = "Cancel",
  tone = "default",
  reason = null,
} = {}) {
  activeDialog?.(false);
  return new Promise((resolve) => {
    const previousFocus = document.activeElement;
    const backdrop = document.createElement("div");
    backdrop.className = "gw-confirm-backdrop";
    const dialog = document.createElement("section");
    dialog.className = `gw-confirm${tone === "danger" ? " gw-confirm-danger" : ""}`;
    dialog.setAttribute("role", "alertdialog");
    dialog.setAttribute("aria-modal", "true");
    const titleId = `gw-confirm-title-${Date.now()}`;
    const messageId = `${titleId}-message`;
    dialog.setAttribute("aria-labelledby", titleId);
    if (message) dialog.setAttribute("aria-describedby", messageId);

    const heading = document.createElement("h2");
    heading.id = titleId;
    heading.textContent = title;
    dialog.append(heading);
    if (message) {
      const body = document.createElement("p");
      body.id = messageId;
      body.textContent = message;
      dialog.append(body);
    }
    let reasonInput = null;
    let reasonError = null;
    if (reason) {
      const label = document.createElement("label");
      label.className = "gw-confirm-reason";
      const caption = document.createElement("span");
      caption.textContent = reason.label;
      reasonInput = document.createElement("textarea");
      reasonInput.rows = 3;
      reasonInput.maxLength = 1000;
      reasonInput.placeholder = reason.placeholder || "";
      reasonError = document.createElement("small");
      reasonError.setAttribute("role", "alert");
      label.append(caption, reasonInput, reasonError);
      dialog.append(label);
    }
    const actions = document.createElement("div");
    actions.className = "gw-confirm-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "gw-confirm-cancel";
    cancel.textContent = cancelLabel;
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "gw-confirm-accept";
    confirm.textContent = confirmLabel;
    actions.append(cancel, confirm);
    dialog.append(actions);
    backdrop.append(dialog);

    const inertRegions = [...document.body.children].filter((region) =>
      region.tagName !== "SCRIPT" && !region.hasAttribute("inert"));
    const finish = (result) => {
      if (activeDialog !== finish) return;
      activeDialog = null;
      document.removeEventListener("keydown", onKeydown, true);
      inertRegions.forEach((region) => region.removeAttribute("inert"));
      backdrop.remove();
      if (previousFocus && document.contains(previousFocus)) previousFocus.focus?.();
      resolve(result);
    };
    const onKeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      } else if (event.key === "Tab") {
        const first = reasonInput || cancel;
        const last = confirm;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    cancel.addEventListener("click", () => finish(false));
    confirm.addEventListener("click", () => {
      if (!reasonInput) return finish(true);
      const text = reasonInput.value.trim();
      const minimum = reason.minLength ?? 5;
      if (text.length < minimum) {
        reasonError.textContent = `Write at least ${minimum} characters.`;
        reasonInput.setAttribute("aria-invalid", "true");
        reasonInput.focus();
        return;
      }
      finish(text);
    });
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) finish(false);
    });
    activeDialog = finish;
    inertRegions.forEach((region) => region.setAttribute("inert", ""));
    document.body.append(backdrop);
    document.addEventListener("keydown", onKeydown, true);
    (reasonInput || confirm).focus();
  });
}
