// "Report" dialog for safety concerns about a freelancer profile, a job, or the
// client behind a job. Writes through the submit_user_report RPC; the safety
// team works the report from the admin queue and the reporter is notified of
// the outcome. All text is written with textContent.

export const REPORT_CATEGORIES = Object.freeze([
  ["scam_fraud", "Scam or fraud"],
  ["harassment", "Harassment or abuse"],
  ["off_platform_payment", "Asked to pay or be paid outside GoWorkora"],
  ["fake_profile_or_job", "Fake profile or task"],
  ["inappropriate_content", "Inappropriate content"],
  ["other", "Something else"],
]);

export const REPORT_DETAILS_MIN = 20;
export const REPORT_DETAILS_MAX = 2000;

/** Friendly message for a submit_user_report error. */
export function reportErrorMessage(error) {
  const message = String(error?.message ?? error ?? "");
  const hint = String(error?.hint ?? "");
  if (/report_duplicate|already reported/i.test(`${hint} ${message}`)) return "You already reported this. Our safety team is reviewing it.";
  if (/report_rate_limited|maximum number of reports/i.test(`${hint} ${message}`)) return "You have sent the maximum number of reports for today. Contact support if this is urgent.";
  if (/report_self|cannot report yourself/i.test(`${hint} ${message}`)) return "You cannot report yourself.";
  if (/evidence link/i.test(message)) return "The evidence link must be a web address starting with https://.";
  if (/20 to 2000/i.test(message)) return `Describe what happened in ${REPORT_DETAILS_MIN} to ${REPORT_DETAILS_MAX} characters.`;
  if (/could not be found/i.test(message)) return "This item is no longer available to report.";
  if (/active client or freelancer|42501|permission|not authorized/i.test(message)) return "Sign in with an active client or freelancer account to report a safety concern.";
  if (/network|fetch/i.test(message)) return "The connection was interrupted. Check your internet connection and try again.";
  return "Your report could not be sent. Please try again.";
}

/** Client-side check that mirrors the database rules. Returns an error message or "". */
export function validateReport({ category, details, evidenceUrl }) {
  if (!REPORT_CATEGORIES.some(([key]) => key === category)) return "Choose what kind of problem you are reporting.";
  const length = String(details || "").trim().length;
  if (length < REPORT_DETAILS_MIN || length > REPORT_DETAILS_MAX) return `Describe what happened in ${REPORT_DETAILS_MIN} to ${REPORT_DETAILS_MAX} characters.`;
  const url = String(evidenceUrl || "").trim();
  if (url && (url.length > 500 || !/^https?:\/\/\S+$/i.test(url))) return "The evidence link must be a web address starting with https://.";
  return "";
}

const element = (tag, props = {}, children = []) => {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (key === "text") node.textContent = value;
    else if (key === "className") node.className = value;
    else node.setAttribute(key, value);
  });
  children.forEach((child) => node.append(child));
  return node;
};

/**
 * @param {{ supabase: any, subjectType: "freelancer"|"job"|"job_client", subjectId: string, subjectLabel: string }} options
 * @returns {Promise<boolean>} true when a report was sent.
 */
export function openReportDialog({ supabase, subjectType, subjectId, subjectLabel }) {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement;
    const id = `gw-report-${Date.now()}`;
    const backdrop = element("div", { className: "gw-confirm-backdrop gw-report-backdrop" });
    const dialog = element("section", { className: "gw-confirm gw-report", role: "dialog", "aria-modal": "true", "aria-labelledby": `${id}-title` });
    const heading = element("h2", { id: `${id}-title`, text: `Report ${subjectLabel}` });
    const intro = element("p", { text: "Tell our safety team what happened. The person you report is not told who reported them." });
    const form = element("form", { className: "gw-report-form", novalidate: "" });
    const categoryLabel = element("label", {}, [element("span", { text: "What is the problem?" })]);
    const category = element("select", { name: "category", required: "" });
    category.append(element("option", { value: "", text: "Choose a reason" }));
    REPORT_CATEGORIES.forEach(([value, label]) => category.append(element("option", { value, text: label })));
    categoryLabel.append(category);
    const detailsLabel = element("label", {}, [element("span", { text: "What happened?" })]);
    const details = element("textarea", { name: "details", rows: "5", maxlength: String(REPORT_DETAILS_MAX), required: "", placeholder: "Include dates, what was said or asked, and any reference numbers." });
    const counter = element("small", { className: "gw-report-count", "aria-live": "polite", text: `0 / ${REPORT_DETAILS_MAX}` });
    detailsLabel.append(details, counter);
    const evidenceLabel = element("label", {}, [element("span", { text: "Evidence link (optional)" })]);
    const evidence = element("input", { name: "evidence", type: "url", maxlength: "500", placeholder: "https://…", inputmode: "url" });
    evidenceLabel.append(evidence);
    const status = element("p", { className: "gw-report-status", role: "alert" });
    status.hidden = true;
    const actions = element("div", { className: "gw-confirm-actions" });
    const cancel = element("button", { type: "button", className: "gw-confirm-cancel", text: "Cancel" });
    const submit = element("button", { type: "submit", className: "gw-confirm-accept", text: "Send report" });
    actions.append(cancel, submit);
    form.append(categoryLabel, detailsLabel, evidenceLabel, status, actions);
    dialog.append(heading, intro, form);
    backdrop.append(dialog);

    const inertRegions = [...document.body.children].filter((region) => region.tagName !== "SCRIPT" && !region.hasAttribute("inert"));
    let done = false;
    let sent = false;
    const finish = () => {
      if (done) return;
      done = true;
      document.removeEventListener("keydown", onKeydown, true);
      inertRegions.forEach((region) => region.removeAttribute("inert"));
      backdrop.remove();
      if (previousFocus && document.contains(previousFocus)) previousFocus.focus?.();
      resolve(sent);
    };
    const focusables = () => [...dialog.querySelectorAll("select,textarea,input,button")].filter((node) => !node.disabled && node.offsetParent !== null);
    const onKeydown = (event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(); return; }
      if (event.key !== "Tab") return;
      const items = focusables();
      const index = items.indexOf(document.activeElement);
      if (event.shiftKey && index <= 0) { event.preventDefault(); items[items.length - 1]?.focus(); }
      else if (!event.shiftKey && index === items.length - 1) { event.preventDefault(); items[0]?.focus(); }
    };
    const showStatus = (message, ok = false) => { status.hidden = false; status.textContent = message; status.classList.toggle("ok", ok); };
    details.addEventListener("input", () => { counter.textContent = `${details.value.trim().length} / ${REPORT_DETAILS_MAX}`; });
    cancel.addEventListener("click", finish);
    backdrop.addEventListener("click", (event) => { if (event.target === backdrop) finish(); });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const values = { category: category.value, details: details.value, evidenceUrl: evidence.value };
      const problem = validateReport(values);
      if (problem) { showStatus(problem); return; }
      submit.disabled = true;
      showStatus("Sending securely…", true);
      const { error } = await supabase.rpc("submit_user_report", {
        p_subject_type: subjectType,
        p_subject_id: subjectId,
        p_category: values.category,
        p_details: values.details.trim(),
        p_evidence_url: values.evidenceUrl.trim() || null,
      });
      if (error) { submit.disabled = false; showStatus(reportErrorMessage(error)); return; }
      sent = true;
      form.replaceChildren(
        element("p", { className: "gw-report-done", role: "status", text: "Thanks — our safety team will review this. We’ll let you know the outcome in your notifications." }),
        element("div", { className: "gw-confirm-actions" }, [element("button", { type: "button", className: "gw-confirm-accept", text: "Close" })]),
      );
      const close = form.querySelector("button");
      close.addEventListener("click", finish);
      close.focus();
    });
    inertRegions.forEach((region) => region.setAttribute("inert", ""));
    document.body.append(backdrop);
    document.addEventListener("keydown", onKeydown, true);
    category.focus();
  });
}

/** Markup for a small "Report" text button; callers bind it with openReportDialog. */
export function reportButtonMarkup(id, label = "Report") {
  return `<button type="button" class="gw-report-link" id="${id}"><span aria-hidden="true">⚑</span> ${label}</button>`;
}
