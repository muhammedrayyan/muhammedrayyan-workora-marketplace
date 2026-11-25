// Decline-a-proposal dialog with an optional, polite reason for the freelancer.
// Same look and keyboard behaviour as shared/confirm-dialog.js; all text is
// written with textContent.

/** @returns {Promise<{ reason: string } | null>} null when the client keeps reviewing. */
export function rejectProposalDialog({ freelancerName = "the freelancer" } = {}) {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement;
    const backdrop = document.createElement("div");
    backdrop.className = "gw-confirm-backdrop";
    const dialog = document.createElement("section");
    dialog.className = "gw-confirm gw-confirm-danger wj-reject-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    const titleId = `wj-reject-title-${Date.now()}`;
    dialog.setAttribute("aria-labelledby", titleId);

    const heading = document.createElement("h2");
    heading.id = titleId;
    heading.textContent = "Decline this proposal?";
    const body = document.createElement("p");
    body.textContent = `${freelancerName} is notified and the proposal closes. This cannot be undone.`;
    const label = document.createElement("label");
    label.className = "wj-reject-reason";
    const labelText = document.createElement("span");
    labelText.textContent = "Reason for the freelancer (optional)";
    const input = document.createElement("textarea");
    input.rows = 3;
    input.maxLength = 1000;
    input.placeholder = "For example: we chose someone with more experience in this area. Thank you for applying.";
    const hint = document.createElement("small");
    hint.textContent = "Shown to the freelancer with the decision. Keep it short and kind.";
    label.append(labelText, input, hint);

    const actions = document.createElement("div");
    actions.className = "gw-confirm-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "gw-confirm-cancel";
    cancel.textContent = "Keep reviewing";
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "gw-confirm-accept";
    confirm.textContent = "Decline proposal";
    actions.append(cancel, confirm);
    dialog.append(heading, body, label, actions);
    backdrop.append(dialog);

    const inertRegions = [...document.body.children].filter((region) => region.tagName !== "SCRIPT" && !region.hasAttribute("inert"));
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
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
        finish(null);
      } else if (event.key === "Tab") {
        const focusables = [input, cancel, confirm];
        const index = focusables.indexOf(document.activeElement);
        if (event.shiftKey && index <= 0) {
          event.preventDefault();
          confirm.focus();
        } else if (!event.shiftKey && index === focusables.length - 1) {
          event.preventDefault();
          input.focus();
        }
      }
    };
    cancel.addEventListener("click", () => finish(null));
    confirm.addEventListener("click", () => finish({ reason: input.value.trim().slice(0, 1000) }));
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) finish(null);
    });
    inertRegions.forEach((region) => region.setAttribute("inert", ""));
    document.body.append(backdrop);
    document.addEventListener("keydown", onKeydown, true);
    input.focus();
  });
}
