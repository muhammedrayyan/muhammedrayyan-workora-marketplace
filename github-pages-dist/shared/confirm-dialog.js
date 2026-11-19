// Accessible in-app confirmation dialog used instead of window.confirm().
// Every string is written with textContent, so callers may pass user or
// database values without escaping them first.

let activeDialog = null;

/**
 * @param {{ title: string, message?: string, confirmLabel?: string, cancelLabel?: string, tone?: "default" | "danger" }} options
 * @returns {Promise<boolean>} true when the person confirms.
 */
export function confirmDialog({
  title,
  message = "",
  confirmLabel = "Continue",
  cancelLabel = "Cancel",
  tone = "default",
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
        const first = cancel;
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
    confirm.addEventListener("click", () => finish(true));
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) finish(false);
    });
    activeDialog = finish;
    inertRegions.forEach((region) => region.setAttribute("inert", ""));
    document.body.append(backdrop);
    document.addEventListener("keydown", onKeydown, true);
    confirm.focus();
  });
}
