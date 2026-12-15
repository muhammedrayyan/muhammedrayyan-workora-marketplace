// "Report" rules for safety concerns, ported from
// public/goworkora/shared/report-dialog.js (parity-tested).

export const REPORT_CATEGORIES: readonly (readonly [string, string])[] = Object.freeze([
  ["scam_fraud", "Scam or fraud"],
  ["harassment", "Harassment or abuse"],
  ["off_platform_payment", "Asked to pay or be paid outside GoWorkora"],
  ["fake_profile_or_job", "Fake profile or task"],
  ["inappropriate_content", "Inappropriate content"],
  ["other", "Something else"],
] as const);

export const REPORT_DETAILS_MIN = 20;
export const REPORT_DETAILS_MAX = 2000;

export function reportErrorMessage(error: unknown): string {
  const message = String((error as { message?: unknown })?.message ?? error ?? "");
  const hint = String((error as { hint?: unknown })?.hint ?? "");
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

export function validateReport({ category, details, evidenceUrl }: { category: string; details: string; evidenceUrl: string }): string {
  if (!REPORT_CATEGORIES.some(([key]) => key === category)) return "Choose what kind of problem you are reporting.";
  const length = String(details || "").trim().length;
  if (length < REPORT_DETAILS_MIN || length > REPORT_DETAILS_MAX) return `Describe what happened in ${REPORT_DETAILS_MIN} to ${REPORT_DETAILS_MAX} characters.`;
  const url = String(evidenceUrl || "").trim();
  if (url && (url.length > 500 || !/^https?:\/\/\S+$/i.test(url))) return "The evidence link must be a web address starting with https://.";
  return "";
}

export const REPORT_COPY = {
  title: (label: string) => `Report ${label}`,
  intro: "Tell our safety team what happened. The person you report is not told who reported them.",
  categoryLabel: "What is the problem?",
  categoryPlaceholder: "Choose a reason",
  detailsLabel: "What happened?",
  detailsPlaceholder: "Include dates, what was said or asked, and any reference numbers.",
  evidenceLabel: "Evidence link (optional)",
  submit: "Send report",
  sending: "Sending securely…",
  done: "Thanks — our safety team will review this. We’ll let you know the outcome in your notifications.",
};
