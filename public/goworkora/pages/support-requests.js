// Member view of support requests as conversations (F-3).

export const SUPPORT_STATUS_LABELS = Object.freeze({
  submitted: "Received",
  in_progress: "In progress",
  waiting_for_user: "Waiting for your reply",
  resolved: "Resolved",
  closed: "Closed",
});

/** Plain-language status; unknown values are made readable instead of shown raw. */
export function supportStatusLabel(status) {
  const value = String(status || "");
  return SUPPORT_STATUS_LABELS[value] || (value ? value.replace(/_/g, " ").replace(/^\w/, (letter) => letter.toUpperCase()) : "Received");
}

export function supportStatusHint(status) {
  if (status === "waiting_for_user") return "GoWorkora support needs more information from you. Reply below.";
  if (status === "resolved") return "Marked as resolved. Reply below if you still need help and it will be reopened.";
  if (status === "closed") return "This request is closed. Start a new request if you still need help.";
  return "GoWorkora support will reply here and by notification.";
}

export function canReplyToSupportRequest(request) {
  return Boolean(request) && request.status !== "closed";
}

const time = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
};

/**
 * Markup for the member's requests. `links` maps attachment paths to signed
 * URLs; `openIds` keeps requests the member had open expanded after a refresh.
 */
export function supportRequestsMarkup(requests, { escapeHtml, links = new Map(), openIds = new Set() }) {
  const rows = Array.isArray(requests) ? requests : [];
  if (!rows.length) return '<h2>Your requests</h2><p>No support requests have been submitted from this account.</p>';
  return `<h2>Your requests</h2><div class="pages-support-list">${rows.map((request, index) => {
    const open = openIds.has(request.id) || request.status === "waiting_for_user" || (!openIds.size && index === 0);
    const messages = Array.isArray(request.messages) ? request.messages : [];
    const link = request.attachment_path ? links.get(request.attachment_path) : null;
    const attachment = request.attachment_path
      ? `<p class="pages-support-attachment">Attachment: ${link ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener">${escapeHtml(request.attachment_path.split("/").pop())}</a>` : "could not be loaded right now"}</p>`
      : "";
    const reply = canReplyToSupportRequest(request)
      ? `<form class="pages-support-reply pages-account-form" data-support-reply="${escapeHtml(request.id)}"><label>Your reply<textarea name="message" rows="3" minlength="2" maxlength="4000" required></textarea></label><button class="pages-account-button" type="submit">Send reply</button></form>`
      : "";
    return `<details class="pages-support-request" data-request-id="${escapeHtml(request.id)}"${open ? " open" : ""}>
      <summary><strong>${escapeHtml(request.reference_code)}</strong><span>${escapeHtml(request.subject)}</span><em class="pages-support-status" data-status="${escapeHtml(request.status)}">${escapeHtml(supportStatusLabel(request.status))}</em><small>Updated ${escapeHtml(time(request.updated_at || request.created_at))}</small></summary>
      <p class="pages-support-hint">${escapeHtml(supportStatusHint(request.status))}</p>
      <ol class="pages-support-thread">${messages.map((message) => `<li class="${message.kind === "team" ? "from-team" : "from-member"}"><header><b>${escapeHtml(message.author || (message.kind === "team" ? "GoWorkora support" : "You"))}</b><time datetime="${escapeHtml(message.created_at)}">${escapeHtml(time(message.created_at))}</time></header><p>${escapeHtml(message.body)}</p></li>`).join("")}</ol>
      ${attachment}${reply}
    </details>`;
  }).join("")}</div>`;
}
